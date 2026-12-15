"""Quick-trend re-test contracts (P7-23): the weekly and monthly check that the setup still pays.

Laravel sends the market in batches to `POST /v1/quick-trend/trades` and collects the finished
trades, then sends all of them to `POST /v1/quick-trend/summary`. Two calls rather than one so no
side ever holds years of bars for the whole market in memory at once.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import Field

from ai_engine.schemas.base import Strict
from ai_engine.schemas.pulse import IndexClose, PulseStock


class ReviewTradesRequest(Strict):
    stocks: list[PulseStock] = Field(min_length=1)
    start: datetime
    """First signal date. Bars before it are warm-up only."""


class ReviewTrade(Strict):
    symbol: str
    signal_date: date
    entry_date: date
    exit_date: date
    entry: float
    stop: float
    target: float
    exit: float
    reason: Literal["stop", "target", "time"]
    breakeven: bool
    r_net: float
    return_pct: float


class ReviewTradesResult(Strict):
    trades: list[ReviewTrade]


class ReviewSummaryRequest(Strict):
    trades: list[ReviewTrade]
    start: date
    end: date
    index: list[IndexClose] = Field(default_factory=list)
    """NEPSE index closes, oldest first. With them, `by_market` splits the trades by whether the
    index was up over 120 sessions on each signal day (P7-13c)."""


class PeriodStats(Strict):
    period: str
    """"2026" for a year, "2026-11" for a month."""
    trades: int
    win_rate: float | None
    average_r: float | None
    total_r: float


class ReviewSummary(Strict):
    start: date
    end: date
    trades: int
    win_rate: float | None
    average_r: float | None
    median_r: float | None
    total_r: float
    profit_factor: float | None
    max_drawdown_r: float
    average_win_r: float | None
    average_loss_r: float | None
    months: int
    months_positive: int
    exits: dict[str, int]
    by_year: list[PeriodStats]
    by_month: list[PeriodStats]
    by_market: list[PeriodStats] = Field(default_factory=list)
    """The same trades by the NEPSE backdrop on the signal day: period "strong" (index up over
    120 sessions), "weak" (down) or "unknown" (no index bar). Empty without index closes."""
