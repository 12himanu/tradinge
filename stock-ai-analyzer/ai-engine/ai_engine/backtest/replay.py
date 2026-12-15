"""Replay the decision policy day by day over every stock's history, and score each BUY.

For each trading day `t` from `--from` on, the engine is run on the bars up to and including `t`
only — exactly what the live scan would have seen that evening — and its decision is recorded.
A BUY with a triggered, viable plan is filled at the next open and followed by `simulate`. While
a position is open no new signal is taken on that stock, as a trader holding it would not.

Two rule sets are replayed over the same days so they can be compared:

- **baseline** — the policy as it was before Phase 7: no stop floor, no expert vetoes;
- **expert** — the configuration in `config/` as it stands.

The expert run also records each BUY that rule 10 (don't chase), 11 (don't fight the trend) or
12 (too thin to trade) vetoed, and what it *would* have returned. That counterfactual is the
direct test of a veto: if the vetoed trades did better than the ones it let through, the veto is
costing money.

With `ablations=True` (P7-13b) two more rule sets isolate where the expert gain comes from:
`floor_only` (baseline plus the stop floor) and `rule10_only` (baseline plus "don't chase").
The expert run also follows entry *filters* over the same daily analyses: no "market" entries,
setup score >= 80, and both. Each filter keeps its own one-position-per-stock book, so a signal
it skips leaves the stock free for the next one it would take, as it would be live.

With an index and a sector map (P7-09, P7-10) each day's request also carries the market context
the live scan sends: index closes up to that day and the stock's sector standing that day.
"""

from __future__ import annotations

import csv
import json
import statistics
from collections import defaultdict
from collections.abc import Iterable
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict, dataclass, replace
from datetime import UTC, datetime
from pathlib import Path

from ai_engine.backtest.market import ContextSource, sector_table
from ai_engine.backtest.simulate import Costs, simulate
from ai_engine.pipeline.config import EngineConfig
from ai_engine.pipeline.orchestrator import analyse
from ai_engine.schemas.analysis import (
    AccountSettings,
    AnalysisRequest,
    AnalysisResult,
    Bar,
    FeeSchedule,
    IndexClose,
    MarketContext,
    TradePlan,
)

WINDOW_BARS = 400
"""Bars handed to the engine per day. The decision reads the last 250 (the swing lookback)."""

VETO_RULES = (10, 11, 12)

HIGH_SCORE = 80
"""Cut-off of the `score80` filter. P7-13c picked it after seeing the buckets: test it, don't trust it."""


@dataclass(frozen=True, slots=True)
class EntryFilter:
    name: str
    allow_market: bool = True
    min_score: int | None = None

    def admits(self, plan: TradePlan, score: int | None) -> bool:
        if not self.allow_market and plan.entry_type == "market":
            return False
        return self.min_score is None or (score is not None and score >= self.min_score)


ALL_ENTRIES = EntryFilter("all")
EXPERT_FILTERS = (
    EntryFilter("no_market", allow_market=False),
    EntryFilter("score80", min_score=HIGH_SCORE),
    EntryFilter("score80_no_market", allow_market=False, min_score=HIGH_SCORE),
)


@dataclass(frozen=True, slots=True)
class Trade:
    rule_set: str
    symbol: str
    signal_date: str
    entry_date: str
    exit_date: str
    entry_type: str
    rule_id: int
    vetoed: bool
    setup_score: int | None
    entry: float
    stop: float
    target: float
    exit: float
    reason: str
    r_net: float
    return_pct: float
    # What the engine saw at the signal, so the trades double as a labelled dataset (refit_weights).
    turnover: float | None = None
    participation: float | None = None
    slippage_pct: float = 0.0
    rs_20: float | None = None
    rs_60: float | None = None
    sector_band: str | None = None
    factors: str = "{}"
    """JSON object: factor key -> value in [-1, 1], for the factors the score could compute."""


@dataclass(frozen=True, slots=True)
class Job:
    rule_set: str
    symbol: str
    bars: list[Bar]
    start: datetime
    config: EngineConfig
    costs: Costs
    filters: tuple[EntryFilter, ...] = ()
    """Entry filters followed alongside the unfiltered run; their trades are `<rule_set>:<filter>`."""
    context: ContextSource | None = None
    """Index and sector backdrop; None replays the stock's own chart only."""


def baseline_config(config: EngineConfig) -> EngineConfig:
    """The policy before Phase 7: every expert veto and the stop floor switched off."""
    styles = {
        name: profile.model_copy(update={"min_stop_atr": 0.0})
        for name, profile in config.styles.styles.items()
    }
    decision = config.scoring.decision.model_copy(
        update={
            "overbought_rsi": 100.0,
            "max_extension_atr": 1e9,
            "block_buy_in_downtrend": False,
            "liquidity_gate": False,
        }
    )
    return replace(
        config,
        styles=config.styles.model_copy(update={"styles": styles}),
        scoring=config.scoring.model_copy(update={"decision": decision}),
    )


def floor_only_config(config: EngineConfig) -> EngineConfig:
    """Baseline with only the stop floor (`min_stop_atr`) restored."""
    return replace(baseline_config(config), styles=config.styles)


def rule10_only_config(config: EngineConfig) -> EngineConfig:
    """Baseline with only rule 10 (don't chase: RSI and extension above EMA 21) restored."""
    base = baseline_config(config)
    decision = base.scoring.decision.model_copy(
        update={
            "overbought_rsi": config.scoring.decision.overbought_rsi,
            "max_extension_atr": config.scoring.decision.max_extension_atr,
        }
    )
    return replace(base, scoring=base.scoring.model_copy(update={"decision": decision}))


def rule_sets(config: EngineConfig, *, ablations: bool) -> list[tuple[str, EngineConfig]]:
    sets = [("baseline", baseline_config(config))]
    if ablations:
        sets += [("floor_only", floor_only_config(config)), ("rule10_only", rule10_only_config(config))]
    return [*sets, ("expert", config)]


def load_bars(path: Path) -> dict[str, list[Bar]]:
    """One CSV for the whole market: symbol,date,open,high,low,close,volume. Bad rows are skipped."""
    series: dict[str, list[Bar]] = defaultdict(list)
    with path.open(encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            try:
                bar = Bar(
                    date=datetime.fromisoformat(row["date"]).replace(tzinfo=UTC),
                    open=float(row["open"]),
                    high=float(row["high"]),
                    low=float(row["low"]),
                    close=float(row["close"]),
                    volume=float(row["volume"]) if row.get("volume") else None,
                )
            except (ValueError, KeyError):
                continue
            series[row["symbol"]].append(bar)
    return {symbol: sorted(bars, key=lambda bar: bar.date) for symbol, bars in series.items()}


def replay_symbol(job: Job) -> list[Trade]:
    bars = job.bars
    style = job.config.style("swing")
    horizon = style.horizon_bars
    trades: list[Trade] = []
    index = next((i for i, bar in enumerate(bars) if bar.date >= job.start), len(bars))
    index = max(index, 250)
    books = (ALL_ENTRIES, *job.filters)
    busy_until = dict.fromkeys(books, -1)
    counterfactual_until = -1

    while index < len(bars) - 1:
        free = [book for book in books if index > busy_until[book]]
        if not free:  # every book holds the stock: skip to the first exit
            index = min(busy_until.values()) + 1
            continue
        window = bars[max(0, index + 1 - WINDOW_BARS) : index + 1]
        try:
            context = job.context.at(bars[index].date.date()) if job.context is not None else None
            result = analyse(_request(job.symbol, window, context), job.config)
        except Exception:  # one bad window must not end a whole stock's replay
            index += 1
            continue
        decision = result.decision
        score = result.setup_score

        for book in free:
            plan = _triggered_plan(result.trade_plans, book, score)
            if plan is None:
                continue
            if decision.action == "buy":
                label = job.rule_set if book is ALL_ENTRIES else f"{job.rule_set}:{book.name}"
                trade = _trade(
                    job,
                    label,
                    bars,
                    index,
                    plan,
                    decision.rule_id,
                    score,
                    horizon,
                    vetoed=False,
                    result=result,
                )
                if trade is not None:
                    trades.append(trade)
                    busy_until[book] = _index_of(bars, trade.exit_date)
            elif book is ALL_ENTRIES and decision.rule_id in VETO_RULES and index > counterfactual_until:
                trade = _trade(
                    job,
                    job.rule_set,
                    bars,
                    index,
                    plan,
                    decision.rule_id,
                    score,
                    horizon,
                    vetoed=True,
                    result=result,
                )
                if trade is not None:
                    trades.append(trade)
                    counterfactual_until = _index_of(bars, trade.exit_date)
        index += 1
    return trades


def run(
    market: dict[str, list[Bar]],
    config: EngineConfig,
    *,
    start: datetime,
    costs: Costs,
    workers: int,
    ablations: bool = False,
    index: list[IndexClose] | None = None,
    sectors: dict[str, str] | None = None,
) -> list[Trade]:
    filters = EXPERT_FILTERS if ablations else ()
    standings = sector_table(market, sectors) if sectors else {}
    contexts = {
        symbol: ContextSource(index or [], standings.get((sectors or {}).get(symbol, "")))
        for symbol in market
        if index or standings
    }
    jobs = [
        Job(
            rule_set,
            symbol,
            bars,
            start,
            rule_config,
            costs,
            filters if rule_set == "expert" else (),
            contexts.get(symbol),
        )
        for rule_set, rule_config in rule_sets(config, ablations=ablations)
        for symbol, bars in market.items()
        if len(bars) > 260
    ]
    # Longest histories first, so the pool does not end waiting on one straggler.
    jobs.sort(key=lambda job: len(job.bars), reverse=True)
    trades: list[Trade] = []
    with ProcessPoolExecutor(max_workers=workers) as pool:
        for chunk in pool.map(replay_symbol, jobs):
            trades.extend(chunk)
    return trades


def random_entry_benchmark(
    market: dict[str, list[Bar]], start: datetime, horizon: int, costs: Costs
) -> float:
    """Mean net % return of buying any stock on any day at the next open and selling `horizon` later."""
    returns: list[float] = []
    for bars in market.values():
        for index, bar in enumerate(bars[:-horizon]):
            if bar.date < start or index + horizon >= len(bars):
                continue
            entry, exit_price = bars[index + 1].open, bars[index + horizon].close
            profit = exit_price - entry - entry * costs.buy_pct / 100 - exit_price * costs.sell_pct / 100
            if profit > 0:
                profit -= profit * costs.tax_pct(bars[index + horizon].date) / 100
            returns.append(profit / entry * 100)
    return statistics.fmean(returns) if returns else 0.0


# --------------------------------------------------------------------------- reporting


@dataclass(frozen=True, slots=True)
class Stats:
    trades: int
    win_rate: float
    avg_r: float
    median_r: float
    total_r: float
    avg_return_pct: float
    profit_factor: float | None
    max_drawdown_r: float


def stats(trades: list[Trade]) -> Stats | None:
    if not trades:
        return None
    rs = [trade.r_net for trade in trades]
    gains = sum(r for r in rs if r > 0)
    losses = -sum(r for r in rs if r < 0)
    equity = peak = drawdown = 0.0
    for trade in sorted(trades, key=lambda trade: trade.exit_date):
        equity += trade.r_net
        peak = max(peak, equity)
        drawdown = max(drawdown, peak - equity)
    return Stats(
        trades=len(trades),
        win_rate=sum(r > 0 for r in rs) / len(rs) * 100,
        avg_r=statistics.fmean(rs),
        median_r=statistics.median(rs),
        total_r=sum(rs),
        avg_return_pct=statistics.fmean(trade.return_pct for trade in trades),
        profit_factor=gains / losses if losses else None,
        max_drawdown_r=drawdown,
    )


def report(trades: list[Trade], *, start: datetime, benchmark_pct: float, horizon: int) -> str:
    taken = defaultdict(list)
    for trade in trades:
        if not trade.vetoed:
            taken[trade.rule_set].append(trade)
    # Only the expert run's vetoes: the ablation rule sets record their own counterfactuals.
    vetoed = [trade for trade in trades if trade.vetoed and trade.rule_set == "expert"]

    lines = [
        "# Policy backtest",
        "",
        f"Signals from {start.date()} · swing style · fill at next open · T+2 settlement · "
        f"{horizon}-session time exit · costs and capital-gains tax included.",
        "",
        f"Benchmark: buying any share on any day and selling {horizon} sessions later returned "
        f"**{benchmark_pct:+.2f}%** on average after costs.",
        "",
        "## Rule sets",
        "",
        _table(
            [
                ("baseline (before Phase 7)", stats(taken["baseline"])),
                ("expert (now)", stats(taken["expert"])),
            ]
        ),
        "",
        *_ablation_section(taken),
        "## By year (expert)",
        "",
        _table(_by_year(taken["expert"])),
        "",
        "## By year (baseline)",
        "",
        _table(_by_year(taken["baseline"])),
        "",
        "## What the vetoes turned down",
        "",
        "Each BUY the expert rules blocked, followed as if it had been taken. A veto earns its place "
        "when these trades did worse than the ones it let through.",
        "",
        _table(
            [
                (f"rule {rule} vetoed", stats([trade for trade in vetoed if trade.rule_id == rule]))
                for rule in VETO_RULES
            ]
        ),
        "",
        "## Exits (expert)",
        "",
    ]
    reasons: dict[str, int] = defaultdict(int)
    for trade in taken["expert"]:
        reasons[trade.reason] += 1
    lines.extend(f"- {reason}: {count}" for reason, count in sorted(reasons.items()))
    return "\n".join(lines) + "\n"


ABLATION_LABELS = (
    ("baseline", "baseline (no expert rules)"),
    ("floor_only", "baseline + stop floor only"),
    ("rule10_only", "baseline + rule 10 only"),
    ("expert", "expert (all rules)"),
    ("expert:no_market", 'expert, no "market" entries'),
    ("expert:score80", f"expert, score >= {HIGH_SCORE}"),
    ("expert:score80_no_market", f'expert, score >= {HIGH_SCORE}, no "market"'),
)


def _ablation_section(taken: dict[str, list[Trade]]) -> list[str]:
    if "floor_only" not in taken and "expert:no_market" not in taken:
        return []
    labels = [(key, label) for key, label in ABLATION_LABELS if key in taken]
    years = sorted({trade.signal_date[:4] for key, _ in labels for trade in taken[key]})
    lines = [
        "## Ablations (P7-13b)",
        "",
        "Each expert change switched on alone, and entry filters on the expert run. A filter keeps "
        "its own book, so a skipped signal leaves the stock free for the next one.",
        "",
        _table([(label, stats(taken[key])) for key, label in labels]),
        "",
        "Average R by year, with the share of positive years and of positive calendar months:",
        "",
        "| | " + " | ".join(years) + " | Positive years | Positive months |",
        "|---|" + "---:|" * (len(years) + 2),
    ]
    for key, label in labels:
        by_year = dict(_by_year(taken[key]))
        cells = [f"{row.avg_r:+.2f}" if (row := by_year.get(year)) else "" for year in years]
        positive = sum(1 for row in by_year.values() if row and row.total_r > 0)
        months: dict[str, float] = defaultdict(float)
        for trade in taken[key]:
            months[trade.signal_date[:7]] += trade.r_net
        up = sum(1 for total in months.values() if total > 0)
        lines.append(
            f"| {label} | " + " | ".join(cells) + f" | {positive}/{len(by_year)} | {up}/{len(months)} |"
        )
    lines.append("")
    return lines


def write_trades(trades: Iterable[Trade], path: Path) -> None:
    rows = [asdict(trade) for trade in trades]
    with path.open("w", encoding="utf-8", newline="") as handle:
        if not rows:
            return
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def _by_year(trades: list[Trade]) -> list[tuple[str, Stats | None]]:
    years: dict[str, list[Trade]] = defaultdict(list)
    for trade in trades:
        years[trade.signal_date[:4]].append(trade)
    return [(year, stats(group)) for year, group in sorted(years.items())]


def _table(rows: list[tuple[str, Stats | None]]) -> str:
    out = [
        "| | Trades | Win % | Avg R | Median R | Total R | Avg return | Profit factor | Max DD (R) |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for label, row in rows:
        if row is None:
            out.append(f"| {label} | 0 | | | | | | | |")
            continue
        factor = "—" if row.profit_factor is None else f"{row.profit_factor:.2f}"
        out.append(
            f"| {label} | {row.trades} | {row.win_rate:.0f}% | {row.avg_r:+.2f} | {row.median_r:+.2f} | "
            f"{row.total_r:+.1f} | {row.avg_return_pct:+.2f}% | {factor} | {row.max_drawdown_r:.1f} |"
        )
    return "\n".join(out)


# --------------------------------------------------------------------------- helpers


def _request(symbol: str, bars: list[Bar], context: MarketContext | None = None) -> AnalysisRequest:
    return AnalysisRequest(
        analysis_id="backtest",
        symbol=symbol,
        account=AccountSettings(equity=500_000, risk_pct=1.0, max_position_pct=25.0, lot_size=10),
        fees=FeeSchedule(buy_pct=0.4, sell_pct=0.4),
        bars=bars,
        narrative=False,
        market_context=context,
    )


def _triggered_plan(
    plans: list[TradePlan], entries: EntryFilter = ALL_ENTRIES, score: int | None = None
) -> TradePlan | None:
    return next(
        (
            plan
            for plan in plans
            if plan.viable
            and plan.trigger_met
            and plan.quantity > 0
            and plan.targets
            and entries.admits(plan, score)
        ),
        None,
    )


def _trade(
    job: Job,
    rule_set: str,
    bars: list[Bar],
    index: int,
    plan: TradePlan,
    rule_id: int,
    score: int | None,
    horizon: int,
    *,
    vetoed: bool,
    result: AnalysisResult | None = None,
) -> Trade | None:
    market = result.market_context if result is not None else None
    turnover = market.turnover_median if market is not None else None
    participation = plan.position_value / turnover if turnover else None
    slippage = job.costs.slippage_pct(participation)
    fill = simulate(
        bars,
        index,
        stop=plan.stop_price,
        target=plan.targets[0],
        horizon=horizon,
        costs=job.costs,
        slippage_pct=slippage,
    )
    if fill is None:
        return None
    factors = (
        {factor.key: factor.value for factor in result.score.factors if factor.available}
        if result is not None and result.score is not None
        else {}
    )
    return Trade(
        rule_set=rule_set,
        symbol=job.symbol,
        signal_date=bars[index].date.date().isoformat(),
        entry_date=bars[fill.entry_index].date.date().isoformat(),
        exit_date=bars[fill.exit_index].date.date().isoformat(),
        entry_type=plan.entry_type,
        rule_id=rule_id,
        vetoed=vetoed,
        setup_score=score,
        entry=fill.entry_price,
        stop=plan.stop_price,
        target=plan.targets[0],
        exit=fill.exit_price,
        reason=fill.reason,
        r_net=fill.r_net,
        return_pct=fill.return_pct,
        turnover=turnover,
        participation=None if participation is None else round(participation, 4),
        slippage_pct=round(slippage, 4),
        rs_20=market.rs_20_pct if market is not None else None,
        rs_60=market.rs_60_pct if market is not None else None,
        sector_band=market.sector_band if market is not None else None,
        factors=json.dumps(factors, sort_keys=True),
    )


def _index_of(bars: list[Bar], day: str) -> int:
    return next(i for i, bar in enumerate(bars) if bar.date.date().isoformat() == day)
