"""The market around one stock: liquidity, relative strength and sector standing (P7-09..P7-11).

An experienced NEPSE trader asks three things before reading the chart: can I get in and out of
this share, is it beating the market, and is its sector going the same way. All three are measured
here from the bars and index closes Laravel sends, using only data up to the analysis date, so the
backtest can call the same code without looking ahead.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import date

import numpy as np

from ai_engine.analysis.geometry import clamp
from ai_engine.analysis.quick_trend import index_return
from ai_engine.analysis.scoring import FactorInput
from ai_engine.analysis.series import Series
from ai_engine.pipeline.config import DecisionConfig
from ai_engine.schemas.analysis import MarketContext, MarketContextView, SectorBand, SectorStanding

SHORT_SESSIONS = 20
LONG_SESSIONS = 60
INDEX_STALE_DAYS = 7
"""An index (or sector) reading older than this against the stock's last bar is not used."""

IN_LINE_POINTS = 2.0
"""Within this many percentage points of the index, the stock is moving with the market."""


def median_turnover(series: Series, sessions: int) -> float | None:
    """Median of close × volume over the last `sessions` bars; None without volume."""
    if series.volume is None or len(series) < sessions:
        return None
    volume = series.volume[-sessions:]
    if not np.any(volume > 0):
        return None
    return float(np.median(series.close[-sessions:] * volume))


def stock_return_since(series: Series, start: date) -> float | None:
    """Return from the stock's last close on or before `start` to its last close."""
    days = [moment.date() for moment in series.dates]
    position = _last_on_or_before(days, start)
    if position is None or position >= len(series) - 1:
        return None
    before = float(series.close[position])
    return series.last_close / before - 1 if before > 0 else None


def read(
    series: Series, context: MarketContext | None, decision: DecisionConfig, *, lot_size: int = 10
) -> MarketContextView:
    """Measure liquidity, relative strength against NEPSE, and the sector's standing.

    Liquidity is judged against an order, not a market-wide floor: the largest position is
    `max_participation_pct` of the median day's turnover, and a share is too thin only when one
    board lot at the last close is bigger than that.
    """
    as_of = series.dates[-1].date()
    turnover = median_turnover(series, decision.turnover_sessions)
    cap = None if turnover is None else turnover * decision.max_participation_pct / 100
    liquid = None if cap is None else max(lot_size, 1) * series.last_close <= cap

    view = MarketContextView(
        turnover_median=None if turnover is None else round(turnover, 2),
        turnover_sessions=decision.turnover_sessions,
        max_participation_pct=decision.max_participation_pct,
        max_position_value=None if cap is None else round(cap, 2),
        liquid=liquid,
    )

    closes = sorted(context.index_closes, key=lambda row: row.date) if context is not None else []
    index_dates = [row.date for row in closes]
    index_values = [row.close for row in closes]
    for sessions in (SHORT_SESSIONS, LONG_SESSIONS):
        found = index_return(index_dates, index_values, as_of, sessions, INDEX_STALE_DAYS)
        if found is None:
            continue
        at, index_change = found
        stock_change = stock_return_since(series, index_dates[at - sessions])
        if stock_change is None:
            continue
        rs = round(100 * (stock_change - index_change), 2)
        updates = {
            f"stock_return_{sessions}_pct": round(100 * stock_change, 2),
            f"index_return_{sessions}_pct": round(100 * index_change, 2),
            f"rs_{sessions}_pct": rs,
            "index_as_of": index_dates[at],
        }
        view = view.model_copy(update=updates)

    sector = context.sector if context is not None else None
    if sector is not None and (sector.as_of is None or abs((as_of - sector.as_of).days) <= INDEX_STALE_DAYS):
        view = view.model_copy(update={"sector": sector, "sector_band": sector_band(sector)})

    return view.model_copy(update={"notes": _notes(view)})


def sector_band(sector: SectorStanding) -> SectorBand:
    """Top third of the ranked sectors leads, bottom third lags."""
    if sector.count == 1:
        return "middle"
    position = (sector.rank - 1) / (sector.count - 1)
    if position <= 1 / 3:
        return "leading"
    if position >= 2 / 3:
        return "lagging"
    return "middle"


def strong_in_weak_sector(view: MarketContextView) -> bool:
    """Beating the market over 60 sessions while its sector is in the bottom third."""
    return view.sector_band == "lagging" and view.rs_60_pct is not None and view.rs_60_pct > IN_LINE_POINTS


def relative_strength_factor(view: MarketContextView) -> FactorInput:
    """The 60-session lead over NEPSE as a factor, saturating at ±10 points.

    Laggards are the clear signal on NEPSE (they kept lagging); the very top fades a little, so
    the factor stops rewarding a lead beyond 10 points rather than paying the most stretched names.
    """
    rs = view.rs_60_pct
    if rs is None:
        return FactorInput(None, "no current NEPSE index closes to compare against")
    value = clamp(rs / 10.0, -1.0, 1.0)
    return FactorInput(round(value, 4), f"{_signed(rs)} points against NEPSE over {LONG_SESSIONS} sessions")


def _notes(view: MarketContextView) -> list[str]:
    notes: list[str] = []
    if view.turnover_median is not None:
        cap = _money(view.max_position_value or 0.0)
        if view.liquid is False:
            notes.append(
                f"Too thin: the median day trades only {_money(view.turnover_median)} over "
                f"{view.turnover_sessions} sessions, so even one board lot is more than "
                f"{view.max_participation_pct:.0f}% of a typical day ({cap})."
            )
        else:
            notes.append(
                f"Median daily turnover {_money(view.turnover_median)} over {view.turnover_sessions} "
                f"sessions: keep an order under {cap} ({view.max_participation_pct:.0f}% of a typical "
                "day) so you can get out without moving the price."
            )
    for sessions in (LONG_SESSIONS, SHORT_SESSIONS):
        rs = getattr(view, f"rs_{sessions}_pct")
        if rs is None:
            continue
        stock = getattr(view, f"stock_return_{sessions}_pct")
        index = getattr(view, f"index_return_{sessions}_pct")
        notes.append(
            f"Over {sessions} sessions the stock moved {_signed(stock)}% against NEPSE {_signed(index)}%: "
            f"{_rs_phrase(rs)}."
        )
    if view.rs_60_pct is None and view.rs_20_pct is None:
        notes.append("Relative strength is unavailable: no current NEPSE index closes were sent.")
    if view.sector is not None:
        sector = view.sector
        notes.append(
            f"{sector.name} is ranked {sector.rank} of {sector.count} sectors (median "
            f"{_signed(sector.return_20d_pct)}% over 20 sessions), so the sector is {view.sector_band}."
        )
        if strong_in_weak_sector(view):
            notes.append(
                "Strong stock in a weak sector: it is beating the market while its sector is not. "
                "That can be an early leader, but it has no tailwind from its peers."
            )
    return notes


def _rs_phrase(rs: float) -> str:
    if rs > IN_LINE_POINTS:
        return f"it is leading the market by {rs:.1f} points"
    if rs < -IN_LINE_POINTS:
        return f"it is lagging the market by {abs(rs):.1f} points"
    return "it is moving with the market"


def _signed(value: float) -> str:
    """+1.2 or -0.4; a value that rounds to zero is "0.0", never "-0.0"."""
    return "0.0" if abs(value) < 0.05 else f"{value:+.1f}"


def _money(value: float) -> str:
    if value >= 1_000_000:
        return f"NPR {value / 1_000_000:.1f}M"
    return f"NPR {value / 1_000:.0f}K"


def _last_on_or_before(days: Sequence[date], day: date) -> int | None:
    position = (
        int(np.searchsorted(np.array(days, dtype="datetime64[D]"), np.datetime64(day, "D"), side="right")) - 1
    )
    return position if position >= 0 else None
