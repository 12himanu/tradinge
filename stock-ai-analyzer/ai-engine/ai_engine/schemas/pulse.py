"""`POST /v1/pulse` contracts: what is working today, this week and this month (Phase 7.5)."""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import Field

from ai_engine.schemas.analysis import Bar
from ai_engine.schemas.analysis import (
    IndexClose as IndexClose,
)  # re-exported: defined with the analysis contracts
from ai_engine.schemas.base import Strict

WindowKey = Literal["day", "week", "month"]
TradeAction = Literal["buy_next_open", "hold", "sell_next_open"]


class PulseStock(Strict):
    symbol: str = Field(min_length=1, max_length=32)
    name: str | None = None
    sector: str | None = None
    bars: list[Bar] = Field(min_length=1)
    """Daily bars, oldest first. About 200 are enough: the setup looks back 60 sessions and the
    track record covers the sessions after that."""


class MarketFilterView(Strict):
    """The NEPSE index backdrop for quick-trend sizing (P7-13c): full size, reduced, or unknown."""

    status: Literal["strong", "weak", "unknown"]
    index_as_of: date | None
    index_close: float | None
    index_return_pct: float | None
    """Index change over `sessions`, in percent."""
    sessions: int
    size_factor: float
    """Multiply the quick-trend risk per trade by this: 1 in a strong or unknown market, 0.5 in a
    weak one."""
    reason: str


class PulseRequest(Strict):
    stocks: list[PulseStock] = Field(min_length=1)
    index: list[IndexClose] = Field(default_factory=list)
    """NEPSE index closes, oldest first; at least 121 for the 120-session check. Empty → unknown."""


class MarketMove(Strict):
    stocks: int
    """Shares that traded in the window."""
    advancers: int
    decliners: int
    unchanged: int
    breadth_pct: float
    """Advancers as a share of advancers plus decliners."""
    median_return_pct: float
    average_return_pct: float


class SectorMove(Strict):
    sector: str
    stocks: int
    advancers: int
    median_return_pct: float


class Mover(Strict):
    symbol: str
    name: str | None
    sector: str | None
    close: float
    return_pct: float
    turnover: float
    """Average daily turnover (NPR) over the last 20 sessions."""


class Scorecard(Strict):
    """Quick-trend trades that finished in the window."""

    trades: int
    wins: int
    win_rate: float | None
    average_r: float | None
    total_r: float


class PulseWindow(Strict):
    key: WindowKey
    label: str
    sessions: int
    start: date
    """The close the window's returns are measured from."""
    market: MarketMove
    sectors: list[SectorMove]
    gainers: list[Mover]
    losers: list[Mover]
    scorecard: Scorecard


class AlignedStock(Strict):
    """Rising on every timeframe: the day, the week, the month and the quarter."""

    symbol: str
    name: str | None
    sector: str | None
    close: float
    day_pct: float
    week_pct: float
    month_pct: float
    quarter_pct: float
    turnover: float


class QuickTrade(Strict):
    symbol: str
    name: str | None
    sector: str | None
    action: TradeAction
    advice: str
    """One sentence a trader can act on at the next open."""
    signal_date: date
    entry_date: date | None
    entry: float | None
    """Filled price; for a new signal, null (the order goes in at the next open)."""
    reference_close: float
    stop: float
    initial_stop: float
    target: float
    risk_pct: float
    """Stop distance as a percentage of the entry (or of the signal close for a new signal)."""
    risk_per_share: float
    last_close: float
    r_now: float | None
    sessions_held: int
    sessions_left: int
    breakeven: bool
    volume_ratio: float
    month_return_pct: float
    quarter_return_pct: float
    read_verdict: Literal["opportunity", "mixed", "trap", "caution", "neutral", "avoid"] | None = None
    """Opportunity-or-trap verdict (Phase 7.7). Filled in by the backend from the stock's
    full-history profile: the pulse's bars are too short for the 200-day trend."""
    read_headline: str | None = None


class ClosedTrade(Strict):
    symbol: str
    name: str | None
    signal_date: date
    entry_date: date
    exit_date: date
    entry: float
    exit: float
    reason: Literal["stop", "target", "time"]
    r_net: float
    return_pct: float


class SetupRules(Strict):
    name: str
    summary: str
    rules: list[str]
    tested: str
    """The backtest result the rules were kept on, in one sentence."""


class PulseResult(Strict):
    as_of: date
    stocks: int
    windows: list[PulseWindow]
    aligned: list[AlignedStock]
    signals: list[QuickTrade]
    """New quick-trend signals on the last close: buy at the next open."""
    open_trades: list[QuickTrade]
    """Signals already filled and still running: what to do with each at the next open."""
    closed_trades: list[ClosedTrade]
    """Finished trades over the last 20 sessions, newest first."""
    track_record: Scorecard
    """Every quick-trend trade that finished inside the bars sent (roughly the last six months)."""
    setup: SetupRules
    market_filter: MarketFilterView
