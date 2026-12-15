"""`POST /v1/alpha-portfolio` contracts: ten shares held about three months, reviewed weekly (Phase 7.9).

The engine stays stateless. Laravel owns the live holdings and sends them with every review; the
engine decides what leaves, what joins and why, and replays the same rules over the whole history
to show how they would have done.
"""

from __future__ import annotations

from datetime import date

from pydantic import Field

from ai_engine.schemas.base import Strict
from ai_engine.schemas.quant import FactorContribution, QuantStock


class AlphaHolding(Strict):
    """A position Laravel holds, as it was opened."""

    symbol: str = Field(min_length=1, max_length=32)
    opened_on: date
    """The review date it was bought at."""
    entry_price: float = Field(gt=0)


class AlphaRequest(Strict):
    stocks: list[QuantStock] = Field(min_length=1)
    holdings: list[AlphaHolding] = Field(default_factory=list)
    previous_review: date | None = None
    """The last review's date: the week's return runs from its close to today's."""
    with_backtest: bool = True


class AlphaEntry(Strict):
    """A share joining the portfolio at this review."""

    symbol: str
    name: str | None
    sector: str | None
    price: float
    """The review close: the reference price. The real fill is the next session's open."""
    rank: int
    """Its place in today's ranking (1 = best)."""
    percentile: float
    stop_price: float
    term_ends_on: date
    reasons: list[FactorContribution]
    """The signals that put it at the top, strongest first."""
    why: str


class AlphaExit(Strict):
    """A share leaving the portfolio at this review."""

    symbol: str
    name: str | None
    sector: str | None
    opened_on: date
    entry_price: float
    price: float
    """The review close; the real fill is the next session's open."""
    weeks_held: float
    return_pct: float
    """Price move since entry, before costs."""
    net_return_pct: float
    """After 0.4% commission each way and the gains tax a sale today would pay."""
    percentile: float | None
    code: str
    """stop | trail | illiquid | decay | term | delisted."""
    why: str


class AlphaPosition(Strict):
    """A share held after this review: kept from last week, renewed, or new today."""

    symbol: str
    name: str | None
    sector: str | None
    opened_on: date
    entry_price: float
    price: float
    weeks_held: float
    term_ends_on: date
    return_pct: float
    net_return_pct: float
    high_since_entry: float
    stop_price: float
    """15% under the entry."""
    trail_price: float | None
    """20% under the high since entry, once the share has risen above its entry."""
    percentile: float | None
    status: str
    """new | holding | renewed | watch (rank slipping or within 5% of a stop)."""
    note: str


class AlphaCandidate(Strict):
    symbol: str
    name: str | None
    sector: str | None
    price: float
    rank: int
    percentile: float
    why_not: str
    """Why it is waiting rather than in the portfolio today."""


class AlphaWeek(Strict):
    return_pct: float
    """The week's return of the portfolio, equal weight per slot, after this week's trading costs."""
    benchmark_pct: float
    """Every eligible share, equal weight, close to close, without costs."""


class AlphaYear(Strict):
    year: int
    portfolio_pct: float
    gross_pct: float
    benchmark_pct: float


class AlphaEquityPoint(Strict):
    date: date
    portfolio: float
    gross: float
    benchmark: float


class AlphaGridRow(Strict):
    term_weeks: int
    stops: bool
    cagr_pct: float
    max_drawdown_pct: float
    trades: int


class AlphaBacktest(Strict):
    start: date
    end: date
    weeks: int
    cagr_pct: float
    gross_cagr_pct: float
    benchmark_cagr_pct: float
    max_drawdown_pct: float
    benchmark_max_drawdown_pct: float
    sharpe: float
    trades: int
    win_rate_pct: float
    average_trade_pct: float
    """Net of costs and tax."""
    average_weeks_held: float
    turnover_pct: float
    """Share of the portfolio traded per week, on average."""
    beat_benchmark_years: int
    years_count: int
    exits: dict[str, int]
    """How positions ended, by exit code."""
    equity: list[AlphaEquityPoint]
    years: list[AlphaYear]
    robustness: list[AlphaGridRow]


class AlphaResult(Strict):
    as_of: date
    next_review_on: date
    universe: int
    slots: int
    entries: list[AlphaEntry]
    exits: list[AlphaExit]
    holdings: list[AlphaPosition]
    watchlist: list[AlphaCandidate]
    week: AlphaWeek | None
    backtest: AlphaBacktest | None
    rules: list[str]
    caveats: list[str]
