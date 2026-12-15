"""The market pulse: what is working today, this week and this month (Phase 7.5).

One pass over every ordinary share's recent bars answers four questions:

1. **How is the market moving?** Advancers, decliners and median return per window.
2. **Where is the money going?** Sectors ranked by median return, and the strongest and weakest
   liquid shares in each window.
3. **What is rising on every timeframe?** Shares up on the day, the week, the month and the
   quarter, the pool where short trends start.
4. **What does the quick-trend setup say?** New signals for the next open, every running trade
   with what to do at the next open, and how the setup has done lately.

Pure: the same bars always give the same pulse.
"""

from __future__ import annotations

import bisect
import statistics
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date

from ai_engine.analysis import quick_trend as qt
from ai_engine.backtest.simulate import Costs
from ai_engine.schemas.pulse import (
    AlignedStock,
    ClosedTrade,
    IndexClose,
    MarketFilterView,
    MarketMove,
    Mover,
    PulseRequest,
    PulseResult,
    PulseStock,
    PulseWindow,
    QuickTrade,
    Scorecard,
    SectorMove,
    SetupRules,
)

WINDOWS: tuple[tuple[str, str, int], ...] = (
    ("day", "Today", 1),
    ("week", "This week", 5),
    ("month", "This month", 20),
)
QUARTER_SESSIONS = 60
MOVERS = 8
ALIGNED = 20
CLOSED_SESSIONS = 20
TURNOVER_SESSIONS = 20


@dataclass(frozen=True, slots=True)
class StockSeries:
    source: PulseStock
    dates: list[date]
    closes: list[float]
    turnover: float
    trades: list[qt.Trade]

    def close_on(self, day: date) -> float | None:
        """The last close on or before `day`."""
        at = bisect.bisect_right(self.dates, day) - 1
        return self.closes[at] if at >= 0 else None

    def traded_after(self, day: date) -> bool:
        return self.dates[-1] > day

    def change_pct(self, since: date, until: date) -> float | None:
        start, end = self.close_on(since), self.close_on(until)
        if start is None or end is None or start <= 0:
            return None
        return (end / start - 1) * 100


def build_pulse(
    request: PulseRequest,
    settings: qt.QuickTrendSettings | None = None,
    costs: Costs | None = None,
) -> PulseResult:
    s = settings or qt.QuickTrendSettings()
    stocks = [prepare(stock, s, costs) for stock in request.stocks]
    sessions = sorted({day for stock in stocks for day in stock.dates})
    as_of = sessions[-1]

    def session_back(n: int) -> date:
        return sessions[max(0, len(sessions) - 1 - n)]

    windows = [_window(key, label, n, session_back(n), as_of, stocks, s) for key, label, n in WINDOWS]
    closed_since = session_back(CLOSED_SESSIONS)
    signals: list[QuickTrade] = []
    running: list[QuickTrade] = []
    closed: list[ClosedTrade] = []
    finished: list[qt.Trade] = []
    for stock in stocks:
        for trade in stock.trades:
            if trade.state == "enter_next_open" and stock.dates[-1] == as_of:
                signals.append(quick_trade(stock, trade, s))
            elif trade.state in ("open", "exit_next_open"):
                running.append(quick_trade(stock, trade, s))
            elif trade.state == "closed":
                finished.append(trade)
                if trade.exit_index is not None and stock.dates[trade.exit_index] > closed_since:
                    closed.append(closed_trade(stock, trade))

    signals.sort(key=lambda t: (-t.quarter_return_pct, t.symbol))
    running.sort(key=lambda t: (t.action != "sell_next_open", -(t.r_now or 0), t.symbol))
    closed.sort(key=lambda t: (t.exit_date, t.symbol), reverse=True)

    return PulseResult(
        as_of=as_of,
        stocks=len(stocks),
        windows=windows,
        aligned=_aligned(stocks, as_of, session_back, s),
        signals=signals,
        open_trades=running,
        closed_trades=closed,
        track_record=scorecard(finished),
        setup=setup_rules(s),
        market_filter=market_view(request.index, as_of, s),
    )


def market_view(index: list[IndexClose], as_of: date, settings: qt.QuickTrendSettings) -> MarketFilterView:
    """The NEPSE backdrop on `as_of`, as the pulse and the stock page show it (P7-13c)."""
    rows = sorted(index, key=lambda row: row.date)
    found = qt.market_filter([row.date for row in rows], [row.close for row in rows], as_of, settings)
    return MarketFilterView(
        status=found.status,
        index_as_of=found.index_as_of,
        index_close=found.index_close,
        index_return_pct=found.index_return_pct,
        sessions=found.sessions,
        size_factor=found.size_factor,
        reason=found.reason,
    )


# --------------------------------------------------------------------------- pieces


def prepare(stock: PulseStock, s: qt.QuickTrendSettings, costs: Costs | None) -> StockSeries:
    bars = sorted(stock.bars, key=lambda bar: bar.date)
    recent = bars[-TURNOVER_SESSIONS:]
    turnover = statistics.fmean(bar.close * (bar.volume or 0.0) for bar in recent)
    return StockSeries(
        source=stock,
        dates=[bar.date.date() for bar in bars],
        closes=[bar.close for bar in bars],
        turnover=turnover,
        trades=qt.replay(bars, s, costs),
    )


def _window(
    key: str,
    label: str,
    n: int,
    start: date,
    as_of: date,
    stocks: list[StockSeries],
    s: qt.QuickTrendSettings,
) -> PulseWindow:
    moves: list[tuple[StockSeries, float]] = []
    for stock in stocks:
        if not stock.traded_after(start):
            continue
        change = stock.change_pct(start, as_of)
        if change is not None:
            moves.append((stock, change))

    returns = [change for _, change in moves]
    up = sum(change > 0 for change in returns)
    down = sum(change < 0 for change in returns)
    market = MarketMove(
        stocks=len(returns),
        advancers=up,
        decliners=down,
        unchanged=len(returns) - up - down,
        breadth_pct=round(up / (up + down) * 100, 1) if up + down else 0.0,
        median_return_pct=round(statistics.median(returns), 2) if returns else 0.0,
        average_return_pct=round(statistics.fmean(returns), 2) if returns else 0.0,
    )

    by_sector: dict[str, list[float]] = {}
    for stock, change in moves:
        by_sector.setdefault(stock.source.sector or "Other", []).append(change)
    sectors = sorted(
        (
            SectorMove(
                sector=sector,
                stocks=len(values),
                advancers=sum(value > 0 for value in values),
                median_return_pct=round(statistics.median(values), 2),
            )
            for sector, values in by_sector.items()
        ),
        key=lambda move: (-move.median_return_pct, move.sector),
    )

    liquid = sorted(
        ((stock, change) for stock, change in moves if stock.turnover >= s.min_turnover),
        key=lambda pair: (-pair[1], pair[0].source.symbol),
    )
    gainers = [_mover(stock, change) for stock, change in liquid[:MOVERS] if change > 0]
    losers = [_mover(stock, change) for stock, change in reversed(liquid[-MOVERS:]) if change < 0]

    finished = [
        trade
        for stock in stocks
        for trade in stock.trades
        if trade.state == "closed" and trade.exit_index is not None and stock.dates[trade.exit_index] > start
    ]
    return PulseWindow(
        key=key,
        label=label,
        sessions=n,
        start=start,
        market=market,
        sectors=sectors,
        gainers=gainers,
        losers=losers,
        scorecard=scorecard(finished),
    )


def _aligned(
    stocks: list[StockSeries], as_of: date, back: Callable[[int], date], s: qt.QuickTrendSettings
) -> list[AlignedStock]:
    out: list[AlignedStock] = []
    for stock in stocks:
        if stock.dates[-1] != as_of or stock.turnover < s.min_turnover:
            continue
        changes = [stock.change_pct(back(n), as_of) for n in (1, 5, 20, QUARTER_SESSIONS)]
        if any(change is None or change <= 0 for change in changes):
            continue
        day, week, month, quarter = (round(change or 0.0, 2) for change in changes)
        out.append(
            AlignedStock(
                symbol=stock.source.symbol,
                name=stock.source.name,
                sector=stock.source.sector,
                close=stock.closes[-1],
                day_pct=day,
                week_pct=week,
                month_pct=month,
                quarter_pct=quarter,
                turnover=round(stock.turnover, 0),
            )
        )
    out.sort(key=lambda row: (-row.month_pct, row.symbol))
    return out[:ALIGNED]


def _mover(stock: StockSeries, change: float) -> Mover:
    return Mover(
        symbol=stock.source.symbol,
        name=stock.source.name,
        sector=stock.source.sector,
        close=stock.closes[-1],
        return_pct=round(change, 2),
        turnover=round(stock.turnover, 0),
    )


def scorecard(trades: list[qt.Trade]) -> Scorecard:
    rs = [trade.r_net for trade in trades if trade.r_net is not None]
    wins = sum(r > 0 for r in rs)
    return Scorecard(
        trades=len(rs),
        wins=wins,
        win_rate=round(wins / len(rs) * 100, 1) if rs else None,
        average_r=round(statistics.fmean(rs), 2) if rs else None,
        total_r=round(sum(rs), 2),
    )


def quick_trade(stock: StockSeries, trade: qt.Trade, s: qt.QuickTrendSettings) -> QuickTrade:
    signal = trade.signal
    new = trade.state == "enter_next_open"
    entry = trade.entry
    stop = trade.stop if trade.stop is not None else signal.stop
    initial = trade.initial_stop if trade.initial_stop is not None else signal.stop
    target = trade.target if trade.target is not None else signal.target
    base = entry if entry is not None else signal.close
    action = "buy_next_open" if new else "sell_next_open" if trade.state == "exit_next_open" else "hold"
    return QuickTrade(
        symbol=stock.source.symbol,
        name=stock.source.name,
        sector=stock.source.sector,
        action=action,
        advice=_advice(trade, s),
        signal_date=stock.dates[signal.index],
        entry_date=stock.dates[trade.entry_index] if trade.entry_index is not None else None,
        entry=entry,
        reference_close=signal.close,
        stop=stop,
        initial_stop=initial,
        target=round(target, 2),
        risk_pct=round((base - initial) / base * 100, 2),
        risk_per_share=round(base - initial, 2),
        last_close=stock.closes[-1],
        r_now=trade.r_now,
        sessions_held=trade.sessions_held,
        sessions_left=trade.sessions_left if not new else s.horizon,
        breakeven=trade.breakeven,
        volume_ratio=signal.volume_ratio,
        month_return_pct=signal.month_return_pct,
        quarter_return_pct=signal.quarter_return_pct,
    )


def _advice(trade: qt.Trade, s: qt.QuickTrendSettings) -> str:
    signal = trade.signal
    if trade.state == "enter_next_open":
        ceiling = signal.stop / (1 - s.max_stop_pct / 100)
        return (
            f"Buy at the next open. The trade is wrong on a daily close at or below "
            f"{signal.stop:,.2f}. Take profit at {s.target_r:g}× the risk (about {signal.target:,.2f} "
            f"if filled near {signal.close:,.2f}). Skip it if it opens above {ceiling:,.2f} or at "
            f"or below the stop."
        )
    if trade.state == "exit_next_open":
        if trade.reason == "time":
            return (
                f"Time is up after {s.horizon} sessions: sell at the next open. The move did not "
                "come, and the money is better used on a fresh signal."
            )
        when = "at the next open" if trade.sellable else "at the first open after your shares settle (T+2)"
        return (
            f"Sell {when}: it closed at {trade.last_close:,.2f}, at or below the stop "
            f"{trade.stop:,.2f}. Small loss taken, as planned."
        )
    stop, target, entry = trade.stop or 0.0, trade.target or 0.0, trade.entry or 0.0
    settle = (
        ""
        if trade.sellable
        else " Shares are still settling (T+2); the target order goes in once they arrive."
    )
    if trade.breakeven:
        return (
            f"Hold. The stop is now at your entry ({stop:,.2f}), so this trade can no longer lose "
            f"more than costs. Limit sell at {target:,.2f}; {trade.sessions_left} sessions left.{settle}"
        )
    return (
        f"Hold. Sell at the next open after a daily close at or below {stop:,.2f}. Limit sell at "
        f"{target:,.2f}. Once a close reaches {entry + s.breakeven_at_r * (entry - stop):,.2f}, "
        f"move the stop up to your entry. {trade.sessions_left} sessions left.{settle}"
    )


def closed_trade(stock: StockSeries, trade: qt.Trade) -> ClosedTrade:
    assert trade.entry_index is not None
    assert trade.exit_index is not None
    return ClosedTrade(
        symbol=stock.source.symbol,
        name=stock.source.name,
        signal_date=stock.dates[trade.signal.index],
        entry_date=stock.dates[trade.entry_index],
        exit_date=stock.dates[trade.exit_index],
        entry=trade.entry or 0.0,
        exit=trade.exit_price or 0.0,
        reason=trade.reason or "time",
        r_net=round(trade.r_net or 0.0, 2),
        return_pct=round(trade.return_pct or 0.0, 2),
    )


def setup_rules(s: qt.QuickTrendSettings) -> SetupRules:
    return SetupRules(
        name="Quick trend",
        summary=(
            "Join a new short-term up-move on its first day, only when the month and the quarter "
            "are already rising, with a small stop and a fast exit."
        ),
        rules=[
            f"Entry: the {s.fast_ema}-day average crosses above the {s.slow_ema}-day average and the "
            f"close is above the {s.fast_ema}-day. Buy at the next open.",
            f"Bigger trend: the close is above where it was {s.month_sessions} and "
            f"{s.quarter_sessions} sessions ago.",
            f"Volume: at least {s.min_volume_ratio:g}× the 20-session average.",
            f"Liquidity: average turnover of at least NPR {s.min_turnover / 1e6:g} million a day.",
            f"Stop: under the signal day's low or {s.stop_atr:g} ATR under the close, whichever is "
            f"lower. Skip if that is more than {s.max_stop_pct:g}% away.",
            f"Exit: limit sell at {s.target_r:g}× the risk. Move the stop to the entry once a close "
            f"is {s.breakeven_at_r:g}× the risk up. Sell whatever is left after {s.horizon} sessions.",
        ],
        tested=(
            "2021 to 2026, 281 shares, after 0.4% commission each way, 7.5% gains tax and T+2: 939 "
            "trades, 41% winners, +0.23R a trade on average, profitable in 5 of 6 years (2023 lost). "
            "On 2024 to 2026, data not used to pick the rules: +0.16R. Losers cost about 1.1R, winners "
            "made about 2.1R. Only 25 of 68 months made money: a few strong months carry the year, "
            "and the worst losing run was 88R, so risk 0.25-0.5% of the account per trade, not more."
        ),
    )
