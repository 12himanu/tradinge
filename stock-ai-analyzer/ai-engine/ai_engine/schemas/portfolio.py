"""`POST /v1/portfolio-risk` contracts: the terminal's `PORT` panel (Phase 8.4).

Laravel sends the open positions (quantity and side) with each share's daily closes, and the NEPSE
index; the engine returns the risk of holding today's book as it stands.
"""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import Field, model_validator

from ai_engine.schemas.base import Strict
from ai_engine.schemas.stats import CloseSeries, CorrelationMatrix, Drawdown


class Holding(Strict):
    series: CloseSeries
    quantity: float = Field(gt=0)
    side: Literal["long", "short"] = "long"


class PortfolioRequest(Strict):
    holdings: list[Holding] = Field(min_length=1, max_length=60)
    benchmark: CloseSeries | None = None
    window: int = Field(default=250, ge=60, le=1000)
    """Most recent common sessions the historical simulation replays."""

    @model_validator(mode="after")
    def _unique(self) -> PortfolioRequest:
        keys = [h.series.key for h in self.holdings]
        if len(set(keys)) != len(keys):
            raise ValueError("one holding per share: merge positions in the same share first")
        return self


class HoldingRisk(Strict):
    key: str
    value: float
    """Quantity × last close, negative for a short."""
    weight_pct: float
    """Share of the book's gross value, signed."""
    last_close: float
    last_date: date
    annual_volatility_pct: float | None
    beta: float | None
    benchmark_sessions: int


class PortfolioRisk(Strict):
    as_of: date
    gross_value: float
    net_value: float
    holdings: list[HoldingRisk]
    largest_weight_pct: float
    effective_holdings: float
    """1 / Σ weight²: how many equal positions the book's spread is worth."""
    sessions: int
    """Common daily returns the simulation replayed."""
    var_95_pct: float | None
    var_95_value: float | None
    """A loss the book's daily moves exceeded on 1 day in 20 over the window (historical VaR)."""
    cvar_95_pct: float | None
    cvar_95_value: float | None
    """The average loss on those worst days (expected shortfall)."""
    worst_day_pct: float | None
    annual_volatility_pct: float | None
    beta: float | None
    benchmark_sessions: int
    drawdown: Drawdown | None
    """The worst fall of today's book, replayed over the window."""
    correlation: CorrelationMatrix
