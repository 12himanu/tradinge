"""Backtest of the quick-trend setup (P7-20): the same `quick_trend.replay` the live pulse uses."""

from __future__ import annotations

import csv
import statistics
from collections import defaultdict
from dataclasses import asdict, dataclass
from datetime import date, datetime
from pathlib import Path

from ai_engine.analysis import quick_trend as qt
from ai_engine.backtest.replay import Stats, _table, stats
from ai_engine.schemas.analysis import Bar
from ai_engine.schemas.review import PeriodStats, ReviewSummary, ReviewTrade


@dataclass(frozen=True, slots=True)
class QuickTradeRow:
    symbol: str
    signal_date: str
    entry_date: str
    exit_date: str
    entry: float
    stop: float
    target: float
    exit: float
    reason: str
    breakeven: bool
    r_net: float
    return_pct: float
    # `stats` and `_table` read these two, shared with the policy backtest's Trade.
    rule_set: str = "quick"
    vetoed: bool = False


def run(market: dict[str, list[Bar]], *, start: datetime) -> list[QuickTradeRow]:
    rows: list[QuickTradeRow] = []
    for symbol, bars in sorted(market.items()):
        from_index = next((i for i, bar in enumerate(bars) if bar.date >= start), len(bars))
        for trade in qt.replay(bars, from_index=from_index):
            if trade.state != "closed" or trade.exit_index is None or trade.entry_index is None:
                continue
            rows.append(
                QuickTradeRow(
                    symbol=symbol,
                    signal_date=bars[trade.signal.index].date.date().isoformat(),
                    entry_date=bars[trade.entry_index].date.date().isoformat(),
                    exit_date=bars[trade.exit_index].date.date().isoformat(),
                    entry=trade.entry or 0.0,
                    stop=trade.initial_stop or 0.0,
                    target=trade.target or 0.0,
                    exit=trade.exit_price or 0.0,
                    reason=trade.reason or "time",
                    breakeven=trade.breakeven,
                    r_net=trade.r_net or 0.0,
                    return_pct=trade.return_pct or 0.0,
                )
            )
    return rows


def report(rows: list[QuickTradeRow], *, start: datetime) -> str:
    years: dict[str, list[QuickTradeRow]] = defaultdict(list)
    months: dict[str, float] = defaultdict(float)
    reasons: dict[str, int] = defaultdict(int)
    for row in rows:
        years[row.signal_date[:4]].append(row)
        months[row.signal_date[:7]] += row.r_net
        reasons[row.reason] += 1
    winners = [row.r_net for row in rows if row.r_net > 0]
    losers = [row.r_net for row in rows if row.r_net <= 0]
    positive = sum(value > 0 for value in months.values())
    lines = [
        "# Quick-trend backtest",
        "",
        f"Signals from {start.date()} · fill at next open · T+2 · close-based stop · 3R limit · "
        "stop to entry at +1R · 15-session time exit · costs and capital-gains tax included.",
        "",
        _table([("all", _stats(rows))]),
        "",
        "## By year",
        "",
        _table([(year, _stats(group)) for year, group in sorted(years.items())]),
        "",
        "## Shape",
        "",
        f"- average winner {sum(winners) / len(winners):+.2f}R, average loser "
        f"{sum(losers) / len(losers):+.2f}R"
        if winners and losers
        else "- no trades",
        f"- months with a profit: {positive} of {len(months)}",
        *(f"- exits by {reason}: {count}" for reason, count in sorted(reasons.items())),
    ]
    return "\n".join(lines) + "\n"


def write_trades(rows: list[QuickTradeRow], path: Path) -> None:
    with path.open("w", encoding="utf-8", newline="") as handle:
        if not rows:
            return
        records = [asdict(row) for row in rows]
        writer = csv.DictWriter(handle, fieldnames=list(records[0]))
        writer.writeheader()
        writer.writerows(records)


def _stats(rows: list[QuickTradeRow]) -> Stats | None:
    return stats(rows)  # type: ignore[arg-type]  # same fields stats() reads


# --------------------------------------------------------------------------- scheduled re-test (P7-23)


def summarise(
    rows: list[QuickTradeRow],
    *,
    start: date,
    end: date,
    index: tuple[list[date], list[float]] | None = None,
) -> ReviewSummary:
    """The weekly and monthly health check: the same statistics as the backtest report.

    With `index` (dates and closes, oldest first), `by_market` splits the trades by the NEPSE
    backdrop on each signal day, so the re-test keeps measuring the market filter (P7-13c).
    """
    overall = stats(rows)  # type: ignore[arg-type]  # same fields stats() reads
    winners = [row.r_net for row in rows if row.r_net > 0]
    losers = [row.r_net for row in rows if row.r_net <= 0]
    months = _periods(rows, 7)
    reasons: dict[str, int] = defaultdict(int)
    for row in rows:
        reasons[row.reason] += 1
    return ReviewSummary(
        start=start,
        end=end,
        trades=len(rows),
        win_rate=round(overall.win_rate, 1) if overall else None,
        average_r=round(overall.avg_r, 3) if overall else None,
        median_r=round(overall.median_r, 3) if overall else None,
        total_r=round(overall.total_r, 2) if overall else 0.0,
        profit_factor=(
            round(overall.profit_factor, 2) if overall and overall.profit_factor is not None else None
        ),
        max_drawdown_r=round(overall.max_drawdown_r, 2) if overall else 0.0,
        average_win_r=round(statistics.fmean(winners), 2) if winners else None,
        average_loss_r=round(statistics.fmean(losers), 2) if losers else None,
        months=len(months),
        months_positive=sum(month.total_r > 0 for month in months),
        exits=dict(sorted(reasons.items())),
        by_year=_periods(rows, 4),
        by_month=months,
        by_market=_by_market(rows, index) if index is not None and index[0] else [],
    )


def market_status(
    day: date, index: tuple[list[date], list[float]], settings: qt.QuickTrendSettings | None = None
) -> str:
    """'strong', 'weak' or 'unknown': the index backdrop on the close of `day`."""
    s = settings or qt.QuickTrendSettings()
    found = qt.index_return(index[0], index[1], day, s.market_sessions, s.index_stale_days)
    if found is None:
        return "unknown"
    return "strong" if found[1] > 0 else "weak"


def _by_market(rows: list[QuickTradeRow], index: tuple[list[date], list[float]]) -> list[PeriodStats]:
    groups: dict[str, list[float]] = defaultdict(list)
    for row in rows:
        groups[market_status(date.fromisoformat(row.signal_date[:10]), index)].append(row.r_net)
    return [
        PeriodStats(
            period=key,
            trades=len(groups[key]),
            win_rate=round(sum(v > 0 for v in groups[key]) / len(groups[key]) * 100, 1),
            average_r=round(statistics.fmean(groups[key]), 3),
            total_r=round(sum(groups[key]), 2),
        )
        for key in ("strong", "weak", "unknown")
        if groups[key]
    ]


def row_from(trade: ReviewTrade) -> QuickTradeRow:
    return QuickTradeRow(
        symbol=trade.symbol,
        signal_date=trade.signal_date.isoformat(),
        entry_date=trade.entry_date.isoformat(),
        exit_date=trade.exit_date.isoformat(),
        entry=trade.entry,
        stop=trade.stop,
        target=trade.target,
        exit=trade.exit,
        reason=trade.reason,
        breakeven=trade.breakeven,
        r_net=trade.r_net,
        return_pct=trade.return_pct,
    )


def _periods(rows: list[QuickTradeRow], width: int) -> list[PeriodStats]:
    """Grouped by the signal date's first `width` characters: 4 = year, 7 = month."""
    groups: dict[str, list[float]] = defaultdict(list)
    for row in rows:
        groups[row.signal_date[:width]].append(row.r_net)
    return [
        PeriodStats(
            period=period,
            trades=len(values),
            win_rate=round(sum(v > 0 for v in values) / len(values) * 100, 1),
            average_r=round(statistics.fmean(values), 3),
            total_r=round(sum(values), 2),
        )
        for period, values in sorted(groups.items())
    ]
