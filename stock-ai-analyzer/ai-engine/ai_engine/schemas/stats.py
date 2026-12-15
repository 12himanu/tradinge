"""`POST /v1/stats` contracts: compare and statistics for the terminal (Phase 8.2).

Laravel sends close series (shares, the NEPSE index, later sectors); the engine returns the
statistics a terminal shows for them. Pure arithmetic, no LLM, and every figure carries the number
of sessions it rests on, so a thin sample is visible rather than hidden.
"""

from __future__ import annotations

from datetime import date
from itertools import pairwise

from pydantic import Field, model_validator

from ai_engine.schemas.base import Strict


class CloseSeries(Strict):
    key: str = Field(min_length=1, max_length=32)
    label: str = Field(min_length=1, max_length=120)
    dates: list[date] = Field(min_length=1)
    closes: list[float] = Field(min_length=1)

    @model_validator(mode="after")
    def _aligned(self) -> CloseSeries:
        if len(self.dates) != len(self.closes):
            raise ValueError("dates and closes must have the same length")
        if any(b <= a for a, b in pairwise(self.dates)):
            raise ValueError("dates must be strictly increasing")
        if any(c <= 0 for c in self.closes):
            raise ValueError("closes must be positive")
        return self


class StatsRequest(Strict):
    series: list[CloseSeries] = Field(min_length=1, max_length=12)
    benchmark: str | None = None
    """Key of the series beta and correlation are measured against (the NEPSE index)."""
    correlation_window: int = Field(default=120, ge=20, le=1000)
    """Most recent common sessions the correlation matrix uses."""
    rolling_window: int = Field(default=60, ge=20, le=250)
    compare_sessions: int = Field(default=250, ge=20, le=2000)
    """Most recent common sessions the rebased comparison covers."""

    @model_validator(mode="after")
    def _keys(self) -> StatsRequest:
        keys = [s.key for s in self.series]
        if len(set(keys)) != len(keys):
            raise ValueError("series keys must be unique")
        if self.benchmark is not None and self.benchmark not in keys:
            raise ValueError("benchmark must be one of the series keys")
        return self


class PeriodReturn(Strict):
    label: str
    sessions: int
    return_pct: float | None
    """Null when the series is shorter than the period."""


class YearReturn(Strict):
    year: int
    return_pct: float
    sessions: int
    partial: bool
    """True for a year the series starts or ends inside (the current year, a recent listing)."""


class MonthSeason(Strict):
    month: int = Field(ge=1, le=12)
    average_pct: float | None
    median_pct: float | None
    up_pct: float | None
    years: int
    """Complete months of this calendar month in the history. Figures are null under 3."""


class Drawdown(Strict):
    max_pct: float
    peak: date
    trough: date
    recovered: date | None


class RollingPoint(Strict):
    date: date
    value: float


class SeriesStats(Strict):
    key: str
    label: str
    sessions: int
    first_date: date
    last_date: date
    last_close: float
    returns: list[PeriodReturn]
    years: list[YearReturn]
    seasonality: list[MonthSeason]
    annual_volatility_pct: float | None
    """Null under 20 daily returns."""
    sessions_per_year: float
    drawdown: Drawdown | None
    beta: float | None
    correlation: float | None
    benchmark_sessions: int
    """Common daily returns beta and correlation rest on. Both are null under 20."""
    rolling_beta: list[RollingPoint]


class CorrelationMatrix(Strict):
    keys: list[str]
    matrix: list[list[float | None]]
    sessions: int
    """Common daily returns the matrix uses. Cells are null under 20."""


class ComparePoint(Strict):
    date: date
    values: dict[str, float]
    """Each series rebased to 100 on the first common session."""


class StatsResult(Strict):
    as_of: date
    benchmark: str | None
    series: list[SeriesStats]
    correlation: CorrelationMatrix
    compare: list[ComparePoint]
