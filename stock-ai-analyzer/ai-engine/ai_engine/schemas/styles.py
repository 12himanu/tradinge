"""Which shares fit which famous investor's rules (Phase 7.8).

Each style is a fixed checklist applied to today's figures. The fundamentals are merolagani's
latest snapshot (annualised EPS, book value, dividends), so a style can say what fits today but
its balance-sheet rules cannot be back-tested: there is no history of those figures to test on.
Where a style has a price side (calm shares, beaten-down shares, leaders), the quant model's
factor record says how that side has done on NEPSE.
"""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import Field

from ai_engine.schemas.base import Strict

StyleKey = Literal["buffett", "graham", "templeton", "simons", "momentum"]
FitLevel = Literal["strong", "partial", "weak"]


class Fundamentals(Strict):
    """merolagani's company snapshot; every figure is optional."""

    eps: float | None = None
    """Annualised from the latest quarter."""
    eps_fiscal_year: str | None = None
    eps_quarter: str | None = None
    pe_ratio: float | None = None
    book_value: float | None = None
    pbv: float | None = None
    market_cap: float | None = None
    cash_dividend_pct: float | None = None
    """Of the NPR 100 face value."""
    bonus_dividend_pct: float | None = None
    dividend_fiscal_year: str | None = None


class RuleCheck(Strict):
    key: str
    label: str
    passed: bool | None
    """None when the figure it needs is missing."""
    value: str
    """What was measured, in words: "P/E 12.4", "38% below the high"."""


class StyleFit(Strict):
    symbol: str
    name: str | None
    sector: str | None
    close: float
    level: FitLevel
    score_pct: float
    """Share of the style's rules passed; a rule with a missing figure counts as not passed."""
    checks: list[RuleCheck]


class Evidence(Strict):
    """How the style's price side has done on NEPSE, from the quant model's factor record."""

    factor: str
    title: str
    side: Literal["high", "low"]
    side_return_pct: float
    """Average 10-session return of the tenth of the market on this side, before costs."""
    market_return_pct: float
    """The same for the average share."""
    t_stat: float
    summary: str


class StyleReport(Strict):
    key: StyleKey
    investor: str
    approach: str
    philosophy: str
    nepse_note: str
    """How the style translates to NEPSE, and where it does not."""
    rules: list[str]
    cannot_check: list[str]
    evidence: list[Evidence]
    fits: list[StyleFit]
    """The best-fitting tradeable shares, strongest first."""
    strong: int
    partial: int


class StyleRow(Strict):
    symbol: str
    name: str | None
    sector: str | None
    close: float
    tradeable: bool
    scores: dict[str, float]
    """Style key -> share of its rules passed (0-100)."""


class StylesResult(Strict):
    as_of: date
    styles: list[StyleReport]
    rows: list[StyleRow]
    coverage: dict[str, int] = Field(default_factory=dict)
    """How many shares have each fundamental figure."""
    notes: list[str]
