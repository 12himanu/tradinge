"""Opportunity-or-trap read contracts (Phase 7.7)."""

from __future__ import annotations

from typing import Literal

from ai_engine.schemas.base import Strict


class PatternStats(Strict):
    """What followed a pattern in the past: next open to the close 10 sessions later, net."""

    cases: int
    higher_pct: float
    """Share of cases that made money after costs and tax."""
    average_pct: float
    median_pct: float
    worst_decile_pct: float
    """One case in ten did this badly or worse."""


class PatternHit(Strict):
    key: str
    kind: Literal["opportunity", "trap"]
    """What the textbook calls it."""
    effect: Literal["tailwind", "headwind", "no_edge"]
    """What it actually did on NEPSE against an average day."""
    title: str
    why: str
    action: str
    lesson: str | None
    """Set when NEPSE's record disagrees with the textbook."""
    risk_note: str | None
    record: PatternStats | None


class TradeRead(Strict):
    verdict: Literal["opportunity", "mixed", "trap", "caution", "neutral", "avoid"]
    headline: str
    hits: list[PatternHit]
    """Headwinds first, then tailwinds, then patterns with no measured edge."""
    baseline: PatternStats | None
    """The same measurement over every stock and day: the bar a pattern has to clear."""
    forward_sessions: int
    method: str
