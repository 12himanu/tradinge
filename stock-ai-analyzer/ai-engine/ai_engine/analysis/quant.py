"""A Jim Simons-style quantitative model, built and tested on NEPSE (Phase 7.8).

What Renaissance Technologies is known to do, as opposed to what it trades, which is secret:

- Look for many small, persistent statistical edges in price and volume, not one big idea.
- Rank the whole market at once instead of judging one chart at a time.
- Combine the edges, weighting each by how well it has worked so far, and drop any that stop.
- Trade often, with costs counted in full, and believe nothing that has not held up on data the
  model was not fitted on.

This module does that with ten published, well-known signals. Every weight is learned only from
returns that were already known on the day the weight is used (walk-forward), so the backtest is
out of sample from its first trade. NEPSE does not allow short selling, so the portfolio is the top
of the ranking only; the bottom is reported as a measure of the signal, never as a trade.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import date

import numpy as np
import numpy.typing as npt

from ai_engine.backtest.simulate import Costs
from ai_engine.schemas.quant import (
    Backtest,
    EquityPoint,
    FactorContribution,
    FactorReport,
    GridRow,
    QuantPick,
    QuantRequest,
    QuantResult,
    QuantStock,
    StrategiesResult,
    VariantStats,
    YearRow,
)

Matrix = npt.NDArray[np.float64]
Mask = npt.NDArray[np.bool_]

HORIZON = 10
"""Sessions between rebalances, and the forward return every signal is judged on."""
TOP_N = 20
"""Shares held: enough to spread single-stock risk, few enough to follow by hand."""
MIN_HISTORY = 130
"""Sessions a share must have traded before it is ranked (about six months)."""
MIN_TURNOVER = 2_000_000.0
"""NPR traded per day, averaged over 60 sessions: thinner shares cannot be bought and sold at the
price the model sees."""
MIN_TRADED_OF_20 = 15
IC_WINDOW = 500
"""Trailing sessions (about two years) each weight is learned from."""
IC_MIN_DAYS = 120
MIN_CROSS_SECTION = 30
T_ON = 1.0
"""A signal whose trailing record has a t-stat below this gets no weight."""
FILTER_SESSIONS = 100
GRID_HORIZONS = (5, 10, 20)
GRID_SIZES = (10, 20, 40)
COSTS = Costs()


@dataclass(frozen=True, slots=True)
class Factor:
    key: str
    title: str
    idea: str


FACTORS: tuple[Factor, ...] = (
    Factor(
        "reversal_5",
        "Short-term reversal",
        "Shares that fell hardest in the last week tend to bounce back as the selling pressure fades.",
    ),
    Factor(
        "momentum_60",
        "3-month momentum",
        "Shares that rose over the last three months (skipping the latest week) tend to keep rising.",
    ),
    Factor(
        "momentum_120",
        "6-month momentum",
        "The slower version: six months of strength, skipping the latest week.",
    ),
    Factor(
        "near_high",
        "Close to the 52-week high",
        "Investors anchor on the old high and are slow to price in good news, so shares near it drift up.",
    ),
    Factor(
        "trend_200",
        "Above the 200-day average",
        "How far the price sits above its long-term average: the trend followers' signal.",
    ),
    Factor(
        "sector_trend",
        "Sector momentum",
        "NEPSE sectors move together; a share in a rising sector is carried by the money flowing in.",
    ),
    Factor(
        "low_vol",
        "Low volatility",
        "Calm shares have often paid as well as wild ones with less risk: the low-volatility anomaly.",
    ),
    Factor(
        "lottery",
        "No lottery spike",
        "Shares with one huge recent up-day are bought like lottery tickets and tend to lag afterwards.",
    ),
    Factor(
        "volume_surge",
        "Volume surge",
        "A jump in trading against the usual level shows new interest, before the price fully moves.",
    ),
    Factor(
        "liquidity",
        "Size and liquidity",
        "Heavily traded shares against thin ones: small, thin shares carry a premium in many markets.",
    ),
)

METHOD = (
    "Every share that trades at least NPR 2 million a day is ranked each session on ten signals. "
    "Each signal's edge is its daily rank correlation (IC) with the return from the next open to "
    f"the close {HORIZON} sessions later. The combined score weights each signal by its average IC "
    "over the previous two years, using only returns already known on that day, and gives no "
    f"weight to a signal whose record is not significant (t below {T_ON:g}). Every {HORIZON} "
    f"sessions the portfolio holds the {TOP_N} highest-ranked shares, bought and sold at the next "
    "open with 0.4% commission each way and the capital gains tax in force on each sale (7.5% for "
    "most of the history, 5% since 22 Sep 2026). The benchmark holds every eligible "
    "share equally with no costs."
)

CAVEATS = [
    "Medallion's real models are secret and trade futures, currencies and thousands of global "
    "shares many times a day. This is the published method applied to NEPSE, not their system.",
    "Positions are fractional and fills are at the open: board lots, the ±10% daily limit and a "
    "thin order book make real fills worse, most of all for the smaller shares.",
    "Five years is about 120 rebalances. A t-stat near 2 is evidence, not proof; the edge can fade "
    "as more traders use it.",
    "No short selling on NEPSE: the model can only avoid the bottom of the ranking, not profit from it.",
]


@dataclass(frozen=True, slots=True)
class Panel:
    dates: list[date]
    symbols: list[str]
    names: list[str | None]
    sectors: list[str | None]
    open: Matrix
    """NaN on a day the share did not trade."""
    close: Matrix
    """Carried forward over days without a trade; NaN before the first."""
    volume: Matrix
    traded: Mask


def panel(stocks: list[QuantStock]) -> Panel:
    """Every share on one session calendar (the union of their trading days)."""
    calendar = sorted({d for s in stocks for d in s.dates})
    index = {d: i for i, d in enumerate(calendar)}
    rows, cols = len(calendar), len(stocks)
    open_ = np.full((rows, cols), np.nan)
    close = np.full((rows, cols), np.nan)
    volume = np.zeros((rows, cols))
    for j, stock in enumerate(stocks):
        at = np.array([index[d] for d in stock.dates], dtype=np.int64)
        open_[at, j] = stock.open
        close[at, j] = stock.close
        volume[at, j] = stock.volume
    traded = np.isfinite(close) & (close > 0)
    open_[~traded] = np.nan
    return Panel(
        dates=calendar,
        symbols=[s.symbol for s in stocks],
        names=[s.name for s in stocks],
        sectors=[s.sector for s in stocks],
        open=open_,
        close=_ffill(np.where(traded, close, np.nan)),
        volume=np.where(traded, volume, 0.0),
        traded=traded,
    )


def _ffill(x: Matrix) -> Matrix:
    rows = np.arange(x.shape[0])[:, None]
    last = np.where(np.isfinite(x), rows, 0)
    np.maximum.accumulate(last, axis=0, out=last)
    filled = x[last, np.arange(x.shape[1])]
    seen = np.maximum.accumulate(np.isfinite(x), axis=0)
    return np.where(seen, filled, np.nan)


def _lag(x: Matrix, k: int) -> Matrix:
    out = np.full_like(x, np.nan)
    if k < x.shape[0]:
        out[k:] = x[:-k] if k > 0 else x
    return out


def _rolling_mean(x: Matrix, window: int, min_frac: float = 0.8) -> Matrix:
    ok = np.isfinite(x)
    total = np.vstack([np.zeros((1, x.shape[1])), np.cumsum(np.where(ok, x, 0.0), axis=0)])
    count = np.vstack([np.zeros((1, x.shape[1])), np.cumsum(ok, axis=0)])
    out = np.full_like(x, np.nan)
    if x.shape[0] >= window:
        s = total[window:] - total[:-window]
        n = count[window:] - count[:-window]
        with np.errstate(invalid="ignore", divide="ignore"):
            out[window - 1 :] = np.where(n >= window * min_frac, s / n, np.nan)
    return out


def _rolling_max(x: Matrix, window: int, min_count: int) -> Matrix:
    out = np.full_like(x, np.nan)
    count = np.cumsum(np.isfinite(x), axis=0)
    for t in range(x.shape[0]):
        out[t] = np.fmax.reduce(x[max(0, t - window + 1) : t + 1], axis=0)
    have = count - np.vstack([np.zeros((window, x.shape[1])), count[:-window]])[: x.shape[0]]
    return np.where(have >= min_count, out, np.nan)


def factors(p: Panel) -> dict[str, Matrix]:
    """Raw signal values, oriented so that higher is the textbook-bullish side."""
    c = p.close
    with np.errstate(invalid="ignore", divide="ignore"):
        ret = c / _lag(c, 1) - 1.0
        momentum_60 = _lag(c, 5) / _lag(c, 65) - 1.0
        sector_trend = np.full_like(c, np.nan)
        for sector in {s for s in p.sectors if s}:
            cols = [j for j, s in enumerate(p.sectors) if s == sector]
            if len(cols) >= 3:
                block = momentum_60[:, cols]
                count = np.isfinite(block).sum(axis=1)
                mean = np.where(count > 0, np.nansum(block, axis=1) / np.maximum(count, 1), np.nan)
                sector_trend[:, cols] = mean[:, None]
        out = {
            "reversal_5": -(c / _lag(c, 5) - 1.0),
            "momentum_60": momentum_60,
            "momentum_120": _lag(c, 5) / _lag(c, 125) - 1.0,
            "near_high": c / _rolling_max(c, 250, MIN_HISTORY),
            "trend_200": c / _rolling_mean(c, 200) - 1.0,
            "sector_trend": sector_trend,
            "low_vol": -np.sqrt(np.maximum(_rolling_mean(ret**2, 60) - _rolling_mean(ret, 60) ** 2, 0.0)),
            "lottery": -_rolling_max(ret, 20, 15),
            "volume_surge": np.log((_rolling_mean(p.volume, 5) + 1.0) / (_rolling_mean(p.volume, 60) + 1.0)),
            "liquidity": np.log(_rolling_mean(c * p.volume, 60) + 1.0),
        }
    return out


def eligible(p: Panel) -> Mask:
    history = np.cumsum(p.traded, axis=0)
    traded_20 = history - _lag(history.astype(np.float64), 20)
    traded_20 = np.where(np.isfinite(traded_20), traded_20, history)
    turnover = _rolling_mean(p.close * p.volume, 60)
    with np.errstate(invalid="ignore"):
        return (
            p.traded
            & (history >= MIN_HISTORY)
            & (traded_20 >= MIN_TRADED_OF_20)
            & (np.nan_to_num(turnover) >= MIN_TURNOVER)
        )


def forward(p: Panel, horizon: int | None = None) -> Matrix:
    """Next open to the close `horizon` sessions later, before costs; NaN past the data's end."""
    horizon = HORIZON if horizon is None else horizon
    entry = np.vstack([p.open[1:], np.full((1, p.open.shape[1]), np.nan)])
    exit_ = np.vstack([p.close[horizon:], np.full((horizon, p.close.shape[1]), np.nan)])
    with np.errstate(invalid="ignore", divide="ignore"):
        out: Matrix = exit_ / entry - 1.0
    return out


def _rank(values: npt.NDArray[np.float64], mask: Mask) -> npt.NDArray[np.float64]:
    """Centred ranks in [-0.5, 0.5] over `mask`; a masked-in NaN gets the neutral 0."""
    out = np.full(values.shape, np.nan)
    pick = mask & np.isfinite(values)
    n = int(pick.sum())
    out[mask] = 0.0
    if n >= 2:
        order = np.argsort(np.argsort(values[pick], kind="stable"), kind="stable")
        out[pick] = order / (n - 1) - 0.5
    return out


def _corr(a: npt.NDArray[np.float64], b: npt.NDArray[np.float64]) -> float:
    a = a - a.mean()
    b = b - b.mean()
    denom = math.sqrt(float((a * a).sum() * (b * b).sum()))
    return float((a * b).sum() / denom) if denom > 0 else math.nan


def _t_stat(samples: npt.NDArray[np.float64]) -> float:
    samples = samples[np.isfinite(samples)]
    if samples.size < 3 or float(samples.std(ddof=1)) == 0.0:
        return 0.0
    return float(samples.mean() / samples.std(ddof=1) * math.sqrt(samples.size))


@dataclass(frozen=True, slots=True)
class Model:
    p: Panel
    eligible: Mask
    ranks: dict[str, Matrix]
    horizon: int
    fwd: Matrix
    ic: Matrix
    """(sessions, factors) daily IC; NaN where the cross-section was too small or unrealised."""
    first: int
    """The first session with a realised forward return and enough shares; -1 if none."""


def rank_signals(p: Panel) -> tuple[Mask, dict[str, Matrix]]:
    """Each signal ranked across the eligible shares, every session."""
    raw = factors(p)
    elig = eligible(p)
    ranks = {f.key: np.full(p.close.shape, np.nan) for f in FACTORS}
    for t in range(p.close.shape[0]):
        if int(elig[t].sum()) >= MIN_CROSS_SECTION:
            for f in FACTORS:
                ranks[f.key][t] = _rank(raw[f.key][t], elig[t])
    return elig, ranks


def fit(p: Panel, horizon: int = HORIZON, ranked: tuple[Mask, dict[str, Matrix]] | None = None) -> Model:
    elig, ranks = ranked if ranked is not None else rank_signals(p)
    fwd = forward(p, horizon)
    ic = np.full((p.close.shape[0], len(FACTORS)), np.nan)
    first = -1
    for t in range(p.close.shape[0]):
        realised = elig[t] & np.isfinite(fwd[t])
        if int(realised.sum()) < MIN_CROSS_SECTION:
            continue
        if first < 0:
            first = t
        target = _rank(fwd[t], realised)[realised]
        for i, f in enumerate(FACTORS):
            ic[t, i] = _corr(ranks[f.key][t][realised], target)
    return Model(p=p, eligible=elig, ranks=ranks, horizon=horizon, fwd=fwd, ic=ic, first=first)


def weights_at(m: Model, t: int) -> npt.NDArray[np.float64] | None:
    """Signed weights from the ICs already realised by session `t`'s close, or None if too few."""
    end = t - m.horizon + 1  # IC rows before `end` have their forward return closed by t
    start = max(0, end - IC_WINDOW)
    if end <= start:
        return None
    window = m.ic[start:end]
    n = np.isfinite(window).sum(axis=0)
    if int(n.min()) < IC_MIN_DAYS:
        return None
    mean = np.nanmean(window, axis=0)
    std = np.nanstd(window, axis=0, ddof=1)
    with np.errstate(invalid="ignore", divide="ignore"):
        t_stat = np.where(std > 0, mean / std * np.sqrt(n / m.horizon), 0.0)
    w = np.where(np.abs(t_stat) >= T_ON, mean, 0.0)
    total = float(np.abs(w).sum())
    return w / total if total > 0 else w


def score_at(m: Model, t: int, w: npt.NDArray[np.float64]) -> npt.NDArray[np.float64]:
    out = np.zeros(m.p.close.shape[1])
    for i, f in enumerate(FACTORS):
        out += w[i] * np.nan_to_num(m.ranks[f.key][t])
    return np.where(m.eligible[t], out, np.nan)


def _decile_returns(
    rank_row: npt.NDArray[np.float64], fwd_row: npt.NDArray[np.float64]
) -> list[float] | None:
    ok = np.isfinite(rank_row) & np.isfinite(fwd_row)
    if int(ok.sum()) < MIN_CROSS_SECTION:
        return None
    order = np.argsort(rank_row[ok], kind="stable")
    buckets = np.array_split(fwd_row[ok][order], 10)
    return [float(b.mean()) for b in buckets]


def _verdict(t_stat: float) -> str:
    return "Works on NEPSE" if t_stat >= 2 else "Works in reverse" if t_stat <= -2 else "No edge"


def factor_reports(m: Model, w_today: npt.NDArray[np.float64] | None) -> list[FactorReport]:
    reports = []
    sample_days = range(m.first, m.p.close.shape[0], m.horizon)
    for i, f in enumerate(FACTORS):
        samples = np.array([m.ic[t, i] for t in sample_days])
        deciles = [d for t in sample_days if (d := _decile_returns(m.ranks[f.key][t], m.fwd[t])) is not None]
        avg = np.mean(np.array(deciles), axis=0) * 100 if deciles else np.zeros(10)
        t_stat = _t_stat(samples)
        finite = samples[np.isfinite(samples)]
        daily = m.ic[:, i][np.isfinite(m.ic[:, i])]
        reports.append(
            FactorReport(
                key=f.key,
                title=f.title,
                idea=f.idea,
                mean_ic=round(float(daily.mean()) if daily.size else 0.0, 4),
                ic_t_stat=round(t_stat, 2),
                hit_rate_pct=round(float((finite > 0).mean() * 100) if finite.size else 0.0, 1),
                decile_returns_pct=[round(float(v), 2) for v in avg],
                spread_pct=round(float(avg[-1] - avg[0]), 2),
                weight=round(float(w_today[i]) if w_today is not None else 0.0, 3),
                verdict=_verdict(t_stat),
            )
        )
    return reports


def _market_ok(p: Panel) -> Mask:
    """The equal-weight market at or above its 100-session average."""
    with np.errstate(invalid="ignore", divide="ignore"):
        ret = np.where(p.traded, p.close / _lag(p.close, 1) - 1.0, np.nan)
    # A >50% one-day move is a bonus or right-share adjustment, not a return.
    ret = np.where(np.isfinite(ret) & (np.abs(ret) < 0.5), ret, np.nan)
    counts = np.isfinite(ret).sum(axis=1)
    daily = np.where(counts > 0, np.nansum(ret, axis=1) / np.maximum(counts, 1), 0.0)
    index = np.cumprod(1.0 + daily)
    average = _rolling_mean(index[:, None], FILTER_SESSIONS)[:, 0]
    return np.where(np.isfinite(average), index >= average, True)


NO_COSTS = Costs(buy_pct=0.0, sell_pct=0.0, gains_tax_pct=0.0)


@dataclass(slots=True)
class _Book:
    """A long-only account that trades at the open, with NEPSE's costs."""

    costs: Costs
    top_n: int
    cash: float = 100.0
    shares: dict[int, float] = field(default_factory=dict)
    basis: dict[int, float] = field(default_factory=dict)

    def value(self, prices: npt.NDArray[np.float64]) -> float:
        return self.cash + sum(sh * float(prices[j]) for j, sh in self.shares.items())

    def rebalance(self, p: Panel, t: int, target: list[int]) -> float:
        """Sell what left the target, buy what joined, at session t's open. Returns turnover."""
        price = _price(p, t)
        wanted = set(target)
        traded = 0.0
        for j in list(self.shares):
            if j in wanted or not p.traded[t, j]:
                continue  # a share that did not trade cannot be sold today
            proceeds = self.shares[j] * float(p.open[t, j]) * (1 - self.costs.sell_pct / 100)
            gain = proceeds - self.basis[j]
            # NEPSE withholds the tax on each profitable sale; a losing sale earns no credit.
            # Short-term rate on the sale date: the books rebalance weeks apart, far inside a year.
            self.cash += proceeds - max(gain, 0.0) * self.costs.tax_pct(p.dates[t]) / 100
            traded += proceeds
            del self.shares[j], self.basis[j]
        value = self.value(price)
        slot = value / self.top_n
        for j in target:
            if len(self.shares) >= self.top_n:
                break
            if j in self.shares or not p.traded[t, j]:
                continue
            amount = min(slot, self.cash)
            if amount < slot * 0.5:
                break
            self.shares[j] = amount / (float(p.open[t, j]) * (1 + self.costs.buy_pct / 100))
            self.basis[j] = amount
            self.cash -= amount
            traded += amount
        value = self.value(price)
        return traded / (2 * value) if value > 0 else 0.0


def _price(p: Panel, t: int) -> npt.NDArray[np.float64]:
    """Value of one share at session t's open: the open if it traded, else the last close."""
    prev = p.close[t - 1] if t > 0 else p.close[t]
    out: npt.NDArray[np.float64] = np.where(np.isfinite(p.open[t]), p.open[t], prev)
    return out


@dataclass(slots=True)
class _Run:
    dates: list[date]
    values: dict[str, list[float]]
    turnover: dict[str, list[float]]
    held: dict[str, list[float]]
    composite_ic: list[float]
    deciles: list[list[float]]


def _simulate(m: Model, top_n: int, books: dict[str, tuple[Costs, bool]]) -> _Run | None:
    """Walk the rebalance dates once, trading every book; `books` maps key -> (costs, filtered)."""
    p = m.p
    sessions = p.close.shape[0]
    days = [t for t in range(max(m.first, 0), sessions - 1, m.horizon) if weights_at(m, t) is not None]
    if m.first < 0 or len(days) < 6:
        return None
    ok = _market_ok(p)
    accounts = {k: _Book(costs=c, top_n=top_n) for k, (c, _) in books.items()}
    run = _Run(
        dates=[],
        values={k: [] for k in [*books, "benchmark"]},
        turnover={k: [] for k in books},
        held={k: [] for k in books},
        composite_ic=[],
        deciles=[],
    )
    bench = 100.0
    previous: tuple[int, list[int]] | None = None

    def bench_move(start: int, members: list[int], end_prices: npt.NDArray[np.float64]) -> float:
        moves = [end_prices[j] / p.open[start, j] - 1 for j in members if np.isfinite(p.open[start, j])]
        return float(np.mean(moves)) if moves else 0.0

    for t in days:
        w = weights_at(m, t)
        assert w is not None
        score = score_at(m, t, w)
        realised = m.eligible[t] & np.isfinite(m.fwd[t])
        if int(realised.sum()) >= MIN_CROSS_SECTION:
            ranked = _rank(score, realised)
            run.composite_ic.append(_corr(ranked[realised], _rank(m.fwd[t], realised)[realised]))
            if (d := _decile_returns(ranked, np.where(realised, m.fwd[t], np.nan))) is not None:
                run.deciles.append(d)
        order = [
            int(j) for j in np.argsort(-np.where(np.isfinite(score), score, -np.inf)) if np.isfinite(score[j])
        ]
        target = order[:top_n]
        e = t + 1
        if previous is not None:
            bench *= 1 + bench_move(previous[0], previous[1], _price(p, e))
        prices = _price(p, e)
        for key, (_, filtered) in books.items():
            book = accounts[key]
            run.turnover[key].append(book.rebalance(p, e, [] if filtered and not ok[t] else target))
            run.held[key].append(len(book.shares))
            run.values[key].append(book.value(prices))
        run.values["benchmark"].append(bench)
        run.dates.append(p.dates[e])
        previous = (e, [j for j in range(p.close.shape[1]) if m.eligible[t, j]])

    last = sessions - 1
    if previous is not None and run.dates[-1] != p.dates[last]:
        bench *= 1 + bench_move(previous[0], previous[1], p.close[last])
        for key in books:
            run.values[key].append(accounts[key].value(p.close[last]))
        run.values["benchmark"].append(bench)
        run.dates.append(p.dates[last])
    return run


def _stats(
    key: str, label: str, run: _Run, turnover: list[float] | None = None, held: list[float] | None = None
) -> VariantStats:
    values = np.array(run.values[key])
    bench = np.array(run.values["benchmark"])
    rets = values[1:] / values[:-1] - 1
    bench_rets = bench[1:] / bench[:-1] - 1
    years = max((run.dates[-1] - run.dates[0]).days / 365.25, 1e-9)
    per_year = len(rets) / years
    peak = np.maximum.accumulate(values)
    spread = float(rets.std(ddof=1)) if rets.size > 2 else 0.0
    exposed = [1.0 if h > 0 else 0.0 for h in held] if held else [1.0]
    return VariantStats(
        key=key,
        label=label,
        total_return_pct=round(float(values[-1] / values[0] - 1) * 100, 1),
        cagr_pct=round(float((values[-1] / values[0]) ** (1 / years) - 1) * 100, 1),
        sharpe=round(float(rets.mean()) / spread * math.sqrt(per_year), 2) if spread > 0 else 0.0,
        max_drawdown_pct=round(float((values / peak - 1).min()) * 100, 1),
        beat_benchmark_pct=0.0 if key == "benchmark" else round(float((rets > bench_rets).mean()) * 100, 1),
        average_holdings=round(float(np.mean(held)), 1) if held else 0.0,
        turnover_pct=round(float(np.mean(turnover)) * 100, 1) if turnover else 0.0,
        exposure_pct=round(float(np.mean(exposed)) * 100, 1),
    )


def backtest(m: Model, top_n: int = TOP_N) -> Backtest | None:
    run = _simulate(
        m,
        top_n,
        {"model": (COSTS, False), "gross": (NO_COSTS, False), "filtered": (COSTS, True)},
    )
    if run is None:
        return None
    points = [
        EquityPoint(
            date=d,
            strategy=round(run.values["model"][i], 3),
            gross=round(run.values["gross"][i], 3),
            filtered=round(run.values["filtered"][i], 3),
            benchmark=round(run.values["benchmark"][i], 3),
        )
        for i, d in enumerate(run.dates)
    ]
    ic = np.array(run.composite_ic)
    deciles = np.mean(np.array(run.deciles), axis=0) * 100 if run.deciles else np.zeros(10)
    return Backtest(
        start=run.dates[0],
        end=run.dates[-1],
        periods=len(run.dates) - 1,
        holding_sessions=m.horizon,
        top_n=top_n,
        variants=[
            _stats(
                "model",
                f"Top {top_n} by the model, after costs",
                run,
                run.turnover["model"],
                run.held["model"],
            ),
            _stats(
                "gross", "The same trades before costs and tax", run, run.turnover["gross"], run.held["gross"]
            ),
            _stats(
                "filtered",
                "Model, out of the market in downtrends",
                run,
                run.turnover["filtered"],
                run.held["filtered"],
            ),
            _stats("benchmark", "Every eligible share, equal weight, no costs", run),
        ],
        equity=points,
        years=_years(points),
        composite_ic=round(float(ic.mean()) if ic.size else 0.0, 4),
        composite_ic_t_stat=round(_t_stat(ic), 2),
        decile_returns_pct=[round(float(v), 2) for v in deciles],
        top_minus_bottom_pct=round(float(deciles[-1] - deciles[0]), 2),
        robustness=[],
    )


def robustness(p: Panel, ranked: tuple[Mask, dict[str, Matrix]]) -> list[GridRow]:
    """Every holding period and portfolio size tried, so the headline cannot be a lucky pick."""
    rows = []
    for horizon in GRID_HORIZONS:
        m = fit(p, horizon, ranked)
        for top_n in GRID_SIZES:
            run = _simulate(m, top_n, {"model": (COSTS, False), "gross": (NO_COSTS, False)})
            if run is None:
                continue
            model = _stats("model", "", run)
            ic = np.array(run.composite_ic)
            rows.append(
                GridRow(
                    holding_sessions=horizon,
                    top_n=top_n,
                    cagr_pct=model.cagr_pct,
                    gross_cagr_pct=_stats("gross", "", run).cagr_pct,
                    benchmark_cagr_pct=_stats("benchmark", "", run).cagr_pct,
                    max_drawdown_pct=model.max_drawdown_pct,
                    composite_ic_t_stat=round(_t_stat(ic), 2),
                )
            )
    return rows


def _years(points: list[EquityPoint]) -> list[YearRow]:
    rows = []
    previous = points[0]
    for year in sorted({q.date.year for q in points}):
        end = [q for q in points if q.date.year == year][-1]
        if end is previous:
            continue

        def pct(now: float, before: float) -> float:
            return round((now / before - 1) * 100, 1)

        rows.append(
            YearRow(
                year=year,
                strategy_pct=pct(end.strategy, previous.strategy),
                gross_pct=pct(end.gross, previous.gross),
                filtered_pct=pct(end.filtered, previous.filtered),
                benchmark_pct=pct(end.benchmark, previous.benchmark),
            )
        )
        previous = end
    return rows


def picks_today(m: Model, w: npt.NDArray[np.float64] | None) -> tuple[list[QuantPick], dict[str, float], int]:
    p = m.p
    t = p.close.shape[0] - 1
    universe = int(m.eligible[t].sum())
    if w is None:
        return [], {}, universe
    score = score_at(m, t, w)
    ok = np.isfinite(score)
    n = int(ok.sum())
    if n == 0:
        return [], {}, universe
    order = [int(j) for j in np.argsort(-np.where(ok, score, -np.inf)) if ok[j]]
    percentile = {j: (1 - i / max(n - 1, 1)) * 100 for i, j in enumerate(order)}
    picks = []
    for rank, j in enumerate(order[:TOP_N], start=1):
        contributions = sorted(
            (
                FactorContribution(
                    key=f.key,
                    title=f.title,
                    contribution=round(float(w[i] * np.nan_to_num(m.ranks[f.key][t, j])), 4),
                )
                for i, f in enumerate(FACTORS)
                if w[i] != 0
            ),
            key=lambda c: -c.contribution,
        )
        picks.append(
            QuantPick(
                rank=rank,
                symbol=p.symbols[j],
                name=p.names[j],
                sector=p.sectors[j],
                close=round(float(p.close[t, j]), 2),
                score=round(float(score[j]), 4),
                percentile=round(percentile[j], 1),
                reasons=[c for c in contributions if c.contribution > 0][:3],
            )
        )
    return picks, {p.symbols[j]: round(v, 1) for j, v in percentile.items()}, universe


def build_quant(request: QuantRequest, with_robustness: bool = True) -> QuantResult:
    p = panel(request.stocks)
    ranked = rank_signals(p)
    m = fit(p, HORIZON, ranked)
    last = p.close.shape[0] - 1
    w_today = weights_at(m, last) if m.first >= 0 else None
    picks, scores, universe = picks_today(m, w_today)
    result = backtest(m) if m.first >= 0 else None
    if result is not None and with_robustness:
        result = result.model_copy(update={"robustness": robustness(p, ranked)})
    return QuantResult(
        as_of=p.dates[last],
        universe=universe,
        stocks=len(p.symbols),
        factors=factor_reports(m, w_today) if m.first >= 0 else [],
        backtest=result,
        picks=picks,
        scores=scores,
        method=METHOD,
        caveats=CAVEATS,
    )


def build_strategies(request: QuantRequest) -> StrategiesResult:
    """The quant model, then the investor styles that read its ranking and factor record."""
    from ai_engine.analysis.styles import build_styles

    result = build_quant(request)
    p = panel(request.stocks)
    styles = build_styles(p, [s.fundamentals for s in request.stocks], result.scores, result.factors)
    return StrategiesResult(quant=result, styles=styles)
