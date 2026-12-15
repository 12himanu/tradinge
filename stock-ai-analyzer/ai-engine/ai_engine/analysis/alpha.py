"""The alpha portfolio: ten shares held about three months, reviewed every week (Phase 7.9).

The ranking is the Phase 7.8 quant model, refitted on 20-session forward returns, which suits a
three-month hold better than the 10-session fit. What this module adds is the discipline around it:
which shares get in, when one is let go, and how few trades it takes to do that, because on NEPSE
the 0.4% commission each way and the tax on every winning sale (5% since 2026-09-22, 7.5% before
the 2026 budget) eat any rule that trades often.

One pure function, `decide`, makes every weekly decision. The live review calls it once on the
latest session with the holdings Laravel sends; the backtest calls it on every week of the history.
So the record shown on the page is the record of exactly the rules the live portfolio follows.
"""

from __future__ import annotations

import bisect
import math
from collections import Counter
from dataclasses import dataclass, field, replace
from datetime import date, timedelta

import numpy as np
import numpy.typing as npt

from ai_engine.analysis import quant as q
from ai_engine.backtest.simulate import Costs
from ai_engine.schemas.alpha import (
    AlphaBacktest,
    AlphaCandidate,
    AlphaEntry,
    AlphaEquityPoint,
    AlphaExit,
    AlphaGridRow,
    AlphaPosition,
    AlphaRequest,
    AlphaResult,
    AlphaWeek,
    AlphaYear,
)
from ai_engine.schemas.quant import FactorContribution

MODEL_HORIZON = 20
"""Forward sessions the signal weights are learned on."""
STEP = 5
"""Sessions between reviews: one NEPSE trading week."""
GRACE = 10
"""Sessions a held share may miss the ranked universe (a quiet day, a thin week) before it counts
as no longer liquid."""
WATCHLIST = 5
MOVE_CAP = 0.5
"""A one-day move this large is a bonus or rights adjustment, not a return."""


@dataclass(frozen=True, slots=True)
class Rules:
    slots: int = 10
    term_weeks: int = 13
    renew_pct: float = 80.0
    """At the end of a term a share still in the top 20% is kept for another term."""
    drop_pct: float = 30.0
    """After `min_weeks`, a share that sinks into the bottom 30% of the ranking is let go."""
    min_weeks: int = 4
    stop: float | None = 0.15
    trail: float | None = 0.20
    max_swaps: int = 3
    sector_cap: int = 3
    entry_pct: float = 90.0
    limit_up: float = 0.09


RULES = Rules()

EXIT_WHY = {
    "stop": "Fell 15% below the entry price: the stop-loss closes it.",
    "trail": "Gave back 20% from its high since entry: the trailing stop locks in what is left.",
    "illiquid": "Dropped out of the tradeable universe (under NPR 2M a day, or stopped trading).",
    "decay": "The model no longer rates it: it has sunk into the bottom 30% of the ranking.",
    "term": "Its 3-month term is over and it is no longer a top-20% pick.",
    "delisted": "No price data for it any more, so it cannot be valued or held.",
}

RULE_TEXT = [
    "Ten different shares, equal money in each, at most three from one sector.",
    "Every week, after Friday's close, the whole market is ranked by the quant model: ten "
    "price-and-volume signals weighted by how well each has predicted the next 20 sessions.",
    "A share joins only from the top 10% of the ranking, best first. A share that closed limit-up "
    "that day is not chased.",
    "Each position runs for a 3-month term (13 weeks). At the end of the term it stays for another "
    "term if it is still in the top 20%; otherwise it is sold.",
    "Before the term ends a share is sold only if it falls 15% below its entry, gives back 20% from "
    "its high, stops being liquid, or (after four weeks) sinks into the bottom 30% of the ranking.",
    "At most three swaps a week once the portfolio is full, so costs stay small. Stops are never deferred.",
]

CAVEATS = [
    "Prices are the review close. You would buy and sell at the next session's open, which can be "
    "better or worse; the backtest uses those opens.",
    "Equal weights and fractional shares. Board lots, the ±10% daily limit and thin order books make "
    "real fills worse, most of all for the smaller shares.",
    "The edge is modest and uneven: most of it came in the bull years (2021, 2024). It is a "
    "long-only portfolio and falls with the market; the worst fall in the backtest was close to 40%.",
    "The rules were chosen on the same history the backtest shows. Every term and stop setting is in "
    "the robustness table so you can see the choice was not a lucky one, but the live record is the "
    "real test.",
]


@dataclass(slots=True)
class Held:
    j: int
    t0: int
    entry: float
    peak: float
    last_pct: float | None = None


@dataclass(frozen=True, slots=True)
class Ranking:
    order: list[int]
    pct: dict[int, float]
    weights: npt.NDArray[np.float64]


@dataclass(frozen=True, slots=True)
class Decision:
    exits: list[tuple[Held, str, float | None]]
    """(position, exit code, its percentile today)."""
    entries: list[int]
    skipped: dict[int, str]
    """Top-ranked shares passed over today, with the reason."""
    percentiles: dict[int, float | None]
    """Every held share's percentile as the rules read it (carried over a missed session)."""


def ranking(m: q.Model, t: int) -> Ranking | None:
    w = q.weights_at(m, t)
    if w is None:
        return None
    score = q.score_at(m, t, w)
    ok = np.isfinite(score)
    n = int(ok.sum())
    order = [int(j) for j in np.argsort(-np.where(ok, score, -np.inf)) if ok[j]]
    pct = {j: (1 - i / max(n - 1, 1)) * 100 for i, j in enumerate(order)}
    return Ranking(order=order, pct=pct, weights=w)


def weeks_held(t0: int, t: int) -> float:
    return (t - t0) / STEP


def decide(
    m: q.Model,
    t: int,
    held: list[Held],
    rk: Ranking,
    rules: Rules = RULES,
    can_buy: npt.NDArray[np.bool_] | None = None,
) -> Decision:
    """This week's exits and entries. Updates each position's high and last-seen percentile."""
    p = m.p
    close = p.close[t]
    exits: list[tuple[Held, str, float | None]] = []
    percentiles: dict[int, float | None] = {}
    for h in held:
        h.peak = max(h.peak, float(np.nanmax(p.close[h.t0 : t + 1, h.j])))
        pj = rk.pct.get(h.j)
        if pj is None and m.eligible[max(0, t - GRACE) : t + 1, h.j].any():
            pj = h.last_pct if h.last_pct is not None else 50.0
        if h.j in rk.pct:
            h.last_pct = rk.pct[h.j]
        percentiles[h.j] = pj
        weeks = weeks_held(h.t0, t)
        price = float(close[h.j])
        code = None
        if rules.stop is not None and price <= h.entry * (1 - rules.stop):
            code = "stop"
        elif rules.trail is not None and h.peak > h.entry and price <= h.peak * (1 - rules.trail):
            code = "trail"
        elif pj is None:
            code = "illiquid"
        elif weeks >= rules.min_weeks and pj < rules.drop_pct:
            code = "decay"
        elif weeks >= rules.term_weeks and pj < rules.renew_pct:
            code = "term"
        if code is not None:
            exits.append((h, code, pj))

    risk = [x for x in exits if x[1] in ("stop", "trail", "illiquid")]
    soft = sorted((x for x in exits if x[1] in ("decay", "term")), key=lambda x: x[2] or 0.0)
    if held:
        soft = soft[: max(0, rules.max_swaps - len(risk))]
    exits = risk + soft

    leaving = {h.j for h, _, _ in exits}
    staying = [h for h in held if h.j not in leaving]
    sectors = Counter(p.sectors[h.j] for h in staying)
    room = rules.slots - len(staying)
    cap = rules.slots if not held else max(rules.max_swaps, len(exits))
    entries: list[int] = []
    skipped: dict[int, str] = {}
    current = {h.j for h in held}
    for j in rk.order:
        if rk.pct[j] < rules.entry_pct:
            break
        if j in current:
            continue
        if len(entries) >= min(room, cap):
            skipped[j] = (
                "The portfolio is full; next in line when a place opens."
                if len(entries) >= room
                else "The weekly limit of three swaps is reached; next in line."
            )
            if len(skipped) >= WATCHLIST:
                break
            continue
        sector = p.sectors[j]
        if rules.sector_cap and sector and sectors[sector] >= rules.sector_cap:
            skipped[j] = f"Already {rules.sector_cap} shares from {sector}."
            continue
        if t > 0 and np.isfinite(p.close[t - 1, j]) and close[j] / p.close[t - 1, j] - 1 >= rules.limit_up:
            skipped[j] = "Closed limit-up today; the rules do not chase it."
            continue
        if can_buy is not None and not can_buy[j]:
            skipped[j] = "Did not trade on the review day."
            continue
        entries.append(j)
        sectors[sector] += 1
    return Decision(exits=exits, entries=entries, skipped=skipped, percentiles=percentiles)


def net_return(entry: float, price: float, costs: Costs = q.COSTS, *, sold_on: date | None = None) -> float:
    """Net of commission both ways and the tax on a gain, as a fraction of the money put in.

    The tax is the short-term rate in force on `sold_on`, or today's rate for a sale not yet made.
    """
    shares = 1.0 / (entry * (1 + costs.buy_pct / 100))
    proceeds = shares * price * (1 - costs.sell_pct / 100)
    gain = proceeds - 1.0
    return proceeds - max(gain, 0.0) * costs.tax_pct(sold_on) / 100 - 1.0


# --------------------------------------------------------------------------- replay


@dataclass(slots=True)
class _Replay:
    dates: list[date] = field(default_factory=list)
    values: list[float] = field(default_factory=list)
    bench: list[float] = field(default_factory=list)
    turnover: list[float] = field(default_factory=list)
    trades: list[tuple[float, float, str]] = field(default_factory=list)
    """(net return, weeks held, exit code)."""


@dataclass(slots=True)
class _Lot:
    held: Held
    shares: float
    basis: float


def replay(m: q.Model, rules: Rules = RULES, costs: Costs = q.COSTS) -> _Replay | None:
    """Every week of the history, trading at the next session's open with NEPSE's costs."""
    p = m.p
    sessions = p.close.shape[0]
    if m.first < 0:
        return None
    run = _Replay()
    cash = 100.0
    lots: dict[int, _Lot] = {}
    bench = 100.0
    previous: tuple[int, list[int]] | None = None
    for t in range(m.first, sessions - 1, STEP):
        rk = ranking(m, t)
        if rk is None:
            continue
        e = t + 1
        price = q._price(p, e)
        if previous is not None:
            start, members = previous
            moves = [
                price[j] / p.open[start, j] - 1
                for j in members
                if np.isfinite(p.open[start, j]) and np.isfinite(price[j])
            ]
            moves = [x for x in moves if abs(x) < MOVE_CAP * 2]
            bench *= 1 + (float(np.mean(moves)) if moves else 0.0)
        d = decide(m, t, [lot.held for lot in lots.values()], rk, rules, can_buy=p.traded[e])
        traded = 0.0
        for h, code, _ in d.exits:
            if not p.traded[e, h.j]:
                continue  # no trade that day: try again next week
            lot = lots.pop(h.j)
            proceeds = lot.shares * float(p.open[e, h.j]) * (1 - costs.sell_pct / 100)
            gain = proceeds - lot.basis
            held_days = (p.dates[e] - p.dates[h.t0]).days
            cash += proceeds - max(gain, 0.0) * costs.tax_pct(p.dates[e], held_days) / 100
            traded += proceeds
            run.trades.append((proceeds / lot.basis - 1, weeks_held(h.t0, e), code))
        value = cash + sum(lot.shares * float(price[j]) for j, lot in lots.items())
        slot = value / rules.slots
        for j in d.entries:
            if len(lots) >= rules.slots:
                break  # an exit that could not fill this week still holds its place
            amount = min(slot, cash)
            if amount < slot * 0.5:
                break
            fill = float(p.open[e, j])
            lots[j] = _Lot(
                held=Held(j=j, t0=e, entry=fill, peak=fill, last_pct=rk.pct[j]),
                shares=amount / (fill * (1 + costs.buy_pct / 100)),
                basis=amount,
            )
            cash -= amount
            traded += amount
        value = cash + sum(lot.shares * float(price[j]) for j, lot in lots.items())
        run.turnover.append(traded / (2 * value) if value > 0 else 0.0)
        run.values.append(value)
        run.bench.append(bench)
        run.dates.append(p.dates[e])
        previous = (e, [j for j in range(p.close.shape[1]) if m.eligible[t, j]])
    return run if len(run.dates) >= 6 else None


def _cagr(values: list[float], dates: list[date]) -> float:
    years = max((dates[-1] - dates[0]).days / 365.25, 1e-9)
    return float((values[-1] / values[0]) ** (1 / years) - 1) * 100


def _drawdown(values: list[float]) -> float:
    v = np.array(values)
    return float((v / np.maximum.accumulate(v) - 1).min()) * 100


def backtest(m: q.Model, rules: Rules = RULES) -> AlphaBacktest | None:
    run = replay(m, rules)
    gross = replay(m, rules, q.NO_COSTS)
    if run is None or gross is None:
        return None
    v = np.array(run.values)
    rets = v[1:] / v[:-1] - 1
    years = max((run.dates[-1] - run.dates[0]).days / 365.25, 1e-9)
    spread = float(rets.std(ddof=1)) if rets.size > 2 else 0.0
    year_rows = _years(run, gross)
    trades = run.trades
    return AlphaBacktest(
        start=run.dates[0],
        end=run.dates[-1],
        weeks=len(run.dates) - 1,
        cagr_pct=round(_cagr(run.values, run.dates), 1),
        gross_cagr_pct=round(_cagr(gross.values, gross.dates), 1),
        benchmark_cagr_pct=round(_cagr(run.bench, run.dates), 1),
        max_drawdown_pct=round(_drawdown(run.values), 1),
        benchmark_max_drawdown_pct=round(_drawdown(run.bench), 1),
        sharpe=round(float(rets.mean()) / spread * math.sqrt(len(rets) / years), 2) if spread > 0 else 0.0,
        trades=len(trades),
        win_rate_pct=round(float(np.mean([x[0] > 0 for x in trades])) * 100, 1) if trades else 0.0,
        average_trade_pct=round(float(np.mean([x[0] for x in trades])) * 100, 2) if trades else 0.0,
        average_weeks_held=round(float(np.mean([x[1] for x in trades])), 1) if trades else 0.0,
        turnover_pct=round(float(np.mean(run.turnover)) * 100, 1),
        beat_benchmark_years=sum(1 for y in year_rows if y.portfolio_pct > y.benchmark_pct),
        years_count=len(year_rows),
        exits=dict(Counter(x[2] for x in trades)),
        equity=[
            AlphaEquityPoint(
                date=d,
                portfolio=round(run.values[i], 3),
                gross=round(gross.values[i], 3),
                benchmark=round(run.bench[i], 3),
            )
            for i, d in enumerate(run.dates)
        ],
        years=year_rows,
        robustness=[],
    )


def _years(run: _Replay, gross: _Replay) -> list[AlphaYear]:
    rows = []
    last = 0
    for year in sorted({d.year for d in run.dates}):
        end = max(i for i, d in enumerate(run.dates) if d.year == year)
        if end == last:
            continue

        def pct(series: list[float], end: int = end, last: int = last) -> float:
            return round((series[end] / series[last] - 1) * 100, 1)

        rows.append(
            AlphaYear(
                year=year,
                portfolio_pct=pct(run.values),
                gross_pct=pct(gross.values),
                benchmark_pct=pct(run.bench),
            )
        )
        last = end
    return rows


def robustness(m: q.Model) -> list[AlphaGridRow]:
    """Each term length with and without the stops, so the chosen setting can be seen in context."""
    rows = []
    for term in (8, 13, 26):
        for stops in (True, False):
            rules = replace(
                RULES,
                term_weeks=term,
                stop=RULES.stop if stops else None,
                trail=RULES.trail if stops else None,
            )
            run = replay(m, rules)
            if run is None:
                continue
            rows.append(
                AlphaGridRow(
                    term_weeks=term,
                    stops=stops,
                    cagr_pct=round(_cagr(run.values, run.dates), 1),
                    max_drawdown_pct=round(_drawdown(run.values), 1),
                    trades=len(run.trades),
                )
            )
    return rows


# --------------------------------------------------------------------------- live review


def _term_end(opened: date, as_of: date, term_weeks: int) -> date:
    """The end of the current term: the first term boundary after today."""
    length = timedelta(weeks=term_weeks)
    end = opened + length
    while end <= as_of:
        end += length
    return end


def _reasons(m: q.Model, t: int, j: int, w: npt.NDArray[np.float64]) -> list[FactorContribution]:
    contributions = sorted(
        (
            FactorContribution(
                key=f.key,
                title=f.title,
                contribution=round(float(w[i] * np.nan_to_num(m.ranks[f.key][t, j])), 4),
            )
            for i, f in enumerate(q.FACTORS)
            if w[i] != 0
        ),
        key=lambda c: -c.contribution,
    )
    return [c for c in contributions if c.contribution > 0][:3]


def _round(x: float) -> float:
    return round(x, 2)


def review(request: AlphaRequest, rules: Rules = RULES) -> AlphaResult:
    p = q.panel(request.stocks)
    m = q.fit(p, MODEL_HORIZON, q.rank_signals(p))
    t = p.close.shape[0] - 1
    as_of = p.dates[t]
    universe = int(m.eligible[t].sum())
    column = {s: j for j, s in enumerate(p.symbols)}
    rk = ranking(m, t)

    # Last week's percentiles, so one missed session is not read as the share turning illiquid.
    last_week = ranking(m, t - STEP) if t >= STEP else None
    held: list[Held] = []
    opened: dict[int, date] = {}
    missing = []
    for x in request.holdings:
        j = column.get(x.symbol)
        if j is None or not np.isfinite(p.close[t, j]):
            missing.append(x)
            continue
        t0 = min(bisect.bisect_left(p.dates, x.opened_on), t)
        held.append(
            Held(
                j=j,
                t0=t0,
                entry=x.entry_price,
                peak=x.entry_price,
                last_pct=last_week.pct.get(j) if last_week is not None else None,
            )
        )
        opened[j] = x.opened_on

    exits: list[AlphaExit] = [
        AlphaExit(
            symbol=x.symbol,
            name=None,
            sector=None,
            opened_on=x.opened_on,
            entry_price=x.entry_price,
            price=x.entry_price,
            weeks_held=round((as_of - x.opened_on).days / 7, 1),
            return_pct=0.0,
            net_return_pct=round(net_return(x.entry_price, x.entry_price) * 100, 2),
            percentile=None,
            code="delisted",
            why=EXIT_WHY["delisted"],
        )
        for x in missing
    ]
    if rk is None:
        decision = Decision(exits=[], entries=[], skipped={}, percentiles={h.j: None for h in held})
    else:
        decision = decide(m, t, held, rk, rules, can_buy=p.traded[t])

    def price(j: int) -> float:
        return float(p.close[t, j])

    for h, code, pj in decision.exits:
        weeks = weeks_held(h.t0, t)
        exits.append(
            AlphaExit(
                symbol=p.symbols[h.j],
                name=p.names[h.j],
                sector=p.sectors[h.j],
                opened_on=opened[h.j],
                entry_price=_round(h.entry),
                price=_round(price(h.j)),
                weeks_held=round(weeks, 1),
                return_pct=_round((price(h.j) / h.entry - 1) * 100),
                net_return_pct=_round(net_return(h.entry, price(h.j)) * 100),
                percentile=None if pj is None else round(pj, 1),
                code=code,
                why=EXIT_WHY[code],
            )
        )

    leaving = {h.j for h, _, _ in decision.exits}
    positions: list[AlphaPosition] = []
    for h in held:
        if h.j in leaving:
            continue
        pj = decision.percentiles.get(h.j)
        px = price(h.j)
        weeks = weeks_held(h.t0, t)
        stop = h.entry * (1 - (rules.stop or 0.0)) if rules.stop else 0.0
        trail = h.peak * (1 - rules.trail) if rules.trail and h.peak > h.entry else None
        near_stop = px <= stop * 1.05 or (trail is not None and px <= trail * 1.05)
        if weeks >= rules.term_weeks:
            status, note = "renewed", "Term over but still a top-20% pick: kept for another 3 months."
        elif near_stop:
            status, note = "watch", "Within 5% of its stop: it is sold next week if it falls further."
        elif pj is not None and pj < 50:
            status, note = (
                "watch",
                "Rank slipping into the bottom half; it goes if it reaches the bottom 30%.",
            )
        else:
            status, note = "holding", "On track: no exit rule is close."
        positions.append(
            AlphaPosition(
                symbol=p.symbols[h.j],
                name=p.names[h.j],
                sector=p.sectors[h.j],
                opened_on=opened[h.j],
                entry_price=_round(h.entry),
                price=_round(px),
                weeks_held=round(weeks, 1),
                term_ends_on=_term_end(opened[h.j], as_of, rules.term_weeks),
                return_pct=_round((px / h.entry - 1) * 100),
                net_return_pct=_round(net_return(h.entry, px) * 100),
                high_since_entry=_round(h.peak),
                stop_price=_round(stop),
                trail_price=None if trail is None else _round(trail),
                percentile=None if pj is None else round(pj, 1),
                status=status,
                note=note,
            )
        )

    entries: list[AlphaEntry] = []
    if rk is not None:
        rank_of = {j: i + 1 for i, j in enumerate(rk.order)}
        for j in decision.entries:
            reasons = _reasons(m, t, j, rk.weights)
            entry = AlphaEntry(
                symbol=p.symbols[j],
                name=p.names[j],
                sector=p.sectors[j],
                price=_round(price(j)),
                rank=rank_of[j],
                percentile=round(rk.pct[j], 1),
                stop_price=_round(price(j) * (1 - (rules.stop or 0.0))),
                term_ends_on=as_of + timedelta(weeks=rules.term_weeks),
                reasons=reasons,
                why=f"Ranked {rank_of[j]} of {len(rk.order)} today"
                + (": " + ", ".join(r.title.lower() for r in reasons) + "." if reasons else "."),
            )
            entries.append(entry)
            positions.append(
                AlphaPosition(
                    symbol=entry.symbol,
                    name=entry.name,
                    sector=entry.sector,
                    opened_on=as_of,
                    entry_price=entry.price,
                    price=entry.price,
                    weeks_held=0.0,
                    term_ends_on=entry.term_ends_on,
                    return_pct=0.0,
                    net_return_pct=_round(net_return(entry.price, entry.price) * 100),
                    high_since_entry=entry.price,
                    stop_price=entry.stop_price,
                    trail_price=None,
                    percentile=entry.percentile,
                    status="new",
                    note="Bought at this review.",
                )
            )

    watchlist = []
    if rk is not None:
        rank_of = {j: i + 1 for i, j in enumerate(rk.order)}
        for j, why in decision.skipped.items():
            watchlist.append(
                AlphaCandidate(
                    symbol=p.symbols[j],
                    name=p.names[j],
                    sector=p.sectors[j],
                    price=_round(price(j)),
                    rank=rank_of[j],
                    percentile=round(rk.pct[j], 1),
                    why_not=why,
                )
            )
            if len(watchlist) >= WATCHLIST:
                break

    result_backtest = None
    if request.with_backtest:
        result_backtest = backtest(m, rules)
        if result_backtest is not None:
            result_backtest = result_backtest.model_copy(update={"robustness": robustness(m)})

    return AlphaResult(
        as_of=as_of,
        next_review_on=as_of + timedelta(days=7),
        universe=universe,
        slots=rules.slots,
        entries=entries,
        exits=exits,
        holdings=sorted(positions, key=lambda x: (x.status != "new", -x.net_return_pct)),
        watchlist=watchlist,
        week=_week(p, m, request, t, exits, entries, rules),
        backtest=result_backtest,
        rules=RULE_TEXT,
        caveats=CAVEATS,
    )


def _week(
    p: q.Panel,
    m: q.Model,
    request: AlphaRequest,
    t: int,
    exits: list[AlphaExit],
    entries: list[AlphaEntry],
    rules: Rules,
) -> AlphaWeek | None:
    """The week since the last review: equal money per slot, empty slots in cash, costs of today's
    trades taken off."""
    if request.previous_review is None:
        return None
    tp = bisect.bisect_right(p.dates, request.previous_review) - 1
    if tp < 0 or tp >= t:
        return None
    column = {s: j for j, s in enumerate(p.symbols)}
    total = 0.0
    for h in request.holdings:
        j = column.get(h.symbol)
        if j is None:
            continue
        before, now = p.close[tp, j], p.close[t, j]
        if np.isfinite(before) and np.isfinite(now) and before > 0:
            move = float(now / before - 1)
            total += move if abs(move) < MOVE_CAP else 0.0
    costs = q.COSTS
    for x in exits:
        gain = max(x.price / x.entry_price - 1, 0.0)
        total -= costs.sell_pct / 100 + gain / (1 + gain) * costs.tax_pct(p.dates[t]) / 100
    total -= len(entries) * costs.buy_pct / 100
    members = [j for j in range(p.close.shape[1]) if m.eligible[tp, j] and np.isfinite(p.close[t, j])]
    moves = [float(p.close[t, j] / p.close[tp, j] - 1) for j in members]
    moves = [x for x in moves if abs(x) < MOVE_CAP]
    return AlphaWeek(
        return_pct=_round(total / rules.slots * 100),
        benchmark_pct=_round(float(np.mean(moves)) * 100 if moves else 0.0),
    )
