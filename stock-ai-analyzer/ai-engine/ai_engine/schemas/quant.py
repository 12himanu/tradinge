"""`POST /v1/quant` contracts: a Jim Simons-style quantitative model, tested on NEPSE (Phase 7.8).

Renaissance Technologies never published how Medallion works. What is public is the method: many
small statistical edges found in price and volume data, combined, traded often, with costs and
risk measured honestly and nothing believed until it holds up on data the model had not seen.
This model follows that method with ordinary, published factors; it is not Medallion.
"""

from __future__ import annotations

from datetime import date

from pydantic import Field

from ai_engine.schemas.base import Strict
from ai_engine.schemas.styles import Fundamentals, StylesResult


class QuantStock(Strict):
    """One share's whole daily history, as columns (oldest first) to keep the request small."""

    symbol: str = Field(min_length=1, max_length=32)
    name: str | None = None
    sector: str | None = None
    dates: list[date] = Field(min_length=1)
    open: list[float]
    close: list[float]
    volume: list[float]
    fundamentals: Fundamentals | None = None
    """merolagani's latest company snapshot, for the investor-style screens."""


class QuantRequest(Strict):
    stocks: list[QuantStock] = Field(min_length=1)


class FactorReport(Strict):
    key: str
    title: str
    idea: str
    """The plain-words reason the signal might work."""
    mean_ic: float
    """Average daily rank correlation between the signal and the next 10 sessions' return."""
    ic_t_stat: float
    """On non-overlapping 10-session samples; about 2 or more is unlikely to be luck."""
    hit_rate_pct: float
    """Share of those samples where the correlation was positive."""
    decile_returns_pct: list[float]
    """Average 10-session return (before costs) of each tenth of the market, lowest signal first."""
    spread_pct: float
    """Top tenth minus bottom tenth."""
    weight: float
    """Weight in today's combined score (signed; 0 when the trailing record is not significant)."""
    verdict: str
    """Works on NEPSE / Works in reverse / No edge, from the full-sample t-stat."""


class EquityPoint(Strict):
    date: date
    strategy: float
    """Account value, starting at 100."""
    gross: float
    """The same trades with no commission and no tax: what the costs took is the gap."""
    filtered: float
    """The same model, out of the market when the market is below its 100-session average."""
    benchmark: float
    """Every eligible share held equally, rebalanced every period, without costs."""


class YearRow(Strict):
    year: int
    strategy_pct: float
    gross_pct: float
    filtered_pct: float
    benchmark_pct: float


class VariantStats(Strict):
    key: str
    label: str
    total_return_pct: float
    cagr_pct: float
    sharpe: float
    max_drawdown_pct: float
    beat_benchmark_pct: float
    """Share of periods the variant did better than the benchmark."""
    average_holdings: float
    turnover_pct: float
    """Average share of the portfolio replaced at each rebalance."""
    exposure_pct: float
    """Share of periods with money in the market."""


class GridRow(Strict):
    holding_sessions: int
    top_n: int
    cagr_pct: float
    gross_cagr_pct: float
    benchmark_cagr_pct: float
    max_drawdown_pct: float
    composite_ic_t_stat: float


class Backtest(Strict):
    start: date
    end: date
    periods: int
    holding_sessions: int
    top_n: int
    variants: list[VariantStats]
    """The model after costs, before costs, with the market filter, and the benchmark."""
    equity: list[EquityPoint]
    years: list[YearRow]
    composite_ic: float
    """Out-of-sample average rank correlation of the combined score with the next 10 sessions."""
    composite_ic_t_stat: float
    decile_returns_pct: list[float]
    """Average forward return of each tenth of the market by combined score, gross, lowest first."""
    top_minus_bottom_pct: float
    """Average 10-session return of the top tenth minus the bottom tenth by combined score, gross.
    NEPSE allows no short selling, so this is a measure of the signal, not a trade."""
    robustness: list[GridRow]
    """Every holding period and portfolio size tried, the headline one included."""


class FactorContribution(Strict):
    key: str
    title: str
    contribution: float


class QuantPick(Strict):
    rank: int
    symbol: str
    name: str | None
    sector: str | None
    close: float
    score: float
    percentile: float
    reasons: list[FactorContribution]
    """The factors pushing this share up the ranking most, strongest first."""


class QuantResult(Strict):
    as_of: date
    universe: int
    """Shares that passed the liquidity filter on the last day."""
    stocks: int
    factors: list[FactorReport]
    backtest: Backtest | None
    picks: list[QuantPick]
    scores: dict[str, float]
    """Every eligible share's percentile (0-100) in today's combined ranking."""
    method: str
    caveats: list[str]


class StrategiesResult(Strict):
    """`POST /v1/strategies`: the quant model and the investor-style screens, from one request."""

    quant: QuantResult
    styles: StylesResult
