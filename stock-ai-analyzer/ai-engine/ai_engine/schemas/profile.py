"""`POST /v1/stock-profile` contracts: one stock, as a professional trader reads it (Phase 7.6)."""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import Field

from ai_engine.schemas.analysis import Bar
from ai_engine.schemas.base import Strict
from ai_engine.schemas.pulse import ClosedTrade, IndexClose, MarketFilterView, QuickTrade, Scorecard
from ai_engine.schemas.trade_read import TradeRead


class TrackPrior(Strict):
    """The market-wide record the stock's own record is blended with."""

    trades: int = Field(ge=1)
    win_rate: float = Field(ge=0, le=100)
    average_r: float
    source: str


class ProfileRequest(Strict):
    symbol: str = Field(min_length=1, max_length=32)
    name: str | None = None
    sector: str | None = None
    bars: list[Bar] = Field(min_length=1)
    prior: TrackPrior | None = None
    """The latest monthly re-test. Without one, the 2021-2026 backtest is used."""
    index: list[IndexClose] = Field(default_factory=list)
    """NEPSE index closes, oldest first, for the quick-trend market filter. Empty → unknown."""


class Performance(Strict):
    label: str
    sessions: int
    return_pct: float | None


class Range52(Strict):
    high: float
    low: float
    position_pct: float
    """Where the close sits between the 52-week low (0) and high (100)."""
    from_high_pct: float
    from_low_pct: float


class Volatility(Strict):
    atr: float | None
    atr_pct: float | None
    """A normal day's range, as a share of the price."""
    daily_move_pct: float | None
    """Standard deviation of daily returns over 20 sessions."""
    max_drawdown_1y_pct: float | None


class Liquidity(Strict):
    average_volume: float
    average_turnover: float
    """NPR a day, over 20 sessions."""
    volume_ratio: float | None
    """Today's volume against that average."""
    sessions_without_trade: int
    """Of the last 20 calendar-market sessions, how many had no bar for this stock."""


class TrendRead(Strict):
    ema9: float | None
    ema21: float | None
    ema50: float | None
    ema200: float | None
    rsi14: float | None
    above_ema21: bool | None
    above_ema50: bool | None
    above_ema200: bool | None
    golden_alignment: bool | None
    """EMA 50 above EMA 200: the long-run trend is up."""
    summary: str


class RuleCheck(Strict):
    rule: str
    met: bool
    detail: str


class Probability(Strict):
    """How often a trade taken by the rules won, blended so a few trades cannot claim certainty."""

    estimate_pct: float
    low_pct: float
    high_pct: float
    """An 80% range for the estimate."""
    expected_r: float
    stock_trades: int
    stock_wins: int
    prior_trades: int
    prior_win_rate: float
    method: str


class QuickTrendView(Strict):
    state: Literal["signal", "running", "exit", "none"]
    headline: str
    trade: QuickTrade | None
    checklist: list[RuleCheck]
    probability: Probability
    record: Scorecard
    history: list[ClosedTrade]
    """Every finished quick-trend trade on this stock, newest first."""


class PolicyRecord(Strict):
    """The backtest of the main decision policy's BUY signals (P7-12)."""

    trades: int
    win_rate: float
    average_r: float
    period: str
    note: str


class ChartBar(Strict):
    date: date
    open: float
    high: float
    low: float
    close: float
    volume: float | None
    ema21: float | None
    ema50: float | None


class StockProfile(Strict):
    symbol: str
    as_of: date
    last_close: float
    change_pct: float | None
    performance: list[Performance]
    range_52w: Range52 | None
    volatility: Volatility
    liquidity: Liquidity
    trend: TrendRead
    read: TradeRead
    """Opportunity or trap: today's patterns and what each has meant on NEPSE."""
    quick_trend: QuickTrendView
    market_filter: MarketFilterView
    """The NEPSE backdrop on this stock's last bar: full or reduced quick-trend size (P7-13c)."""
    policy_record: PolicyRecord
    chart: list[ChartBar]
    """The last 120 sessions, for the price chart."""
