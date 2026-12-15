"""Liquidity, relative strength and sector standing (P7-09..P7-11)."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import numpy as np
import pytest

from ai_engine.analysis import market_context
from ai_engine.analysis.series import Series
from ai_engine.pipeline.config import EngineConfig
from ai_engine.schemas.analysis import IndexClose, MarketContext, MarketContextView, SectorStanding

START = datetime(2026, 1, 1, tzinfo=UTC)


def series_from(closes: list[float], volume: float | None = 10_000.0) -> Series:
    values = np.array(closes, dtype=np.float64)
    return Series(
        symbol="TEST",
        timeframe="1D",
        tier="A",
        dates=[START + timedelta(days=day) for day in range(len(closes))],
        open=values,
        high=values * 1.01,
        low=values * 0.99,
        close=values,
        volume=None if volume is None else np.full(len(closes), volume),
    )


def index_from(closes: list[float], *, offset_days: int = 0) -> list[IndexClose]:
    return [
        IndexClose(date=(START + timedelta(days=day + offset_days)).date(), close=close)
        for day, close in enumerate(closes)
    ]


def test_median_turnover_caps_the_order_at_a_tenth_of_a_typical_day(engine_config: EngineConfig) -> None:
    view = market_context.read(
        series_from([100.0] * 80, volume=5_000.0), None, engine_config.scoring.decision
    )
    assert view.turnover_median == pytest.approx(500_000.0)
    assert view.max_position_value == pytest.approx(50_000.0)
    assert view.liquid is True, "a thin share is still tradeable in a small size"
    assert "keep an order under NPR 50K" in view.notes[0]


def test_a_share_too_thin_for_one_board_lot_is_not_liquid(engine_config: EngineConfig) -> None:
    # 100 a share × 50 shares a day = 5,000 a day; 10% is 500, less than one lot of 10 (1,000).
    view = market_context.read(
        series_from([100.0] * 80, volume=50.0), None, engine_config.scoring.decision, lot_size=10
    )
    assert view.liquid is False
    assert view.notes[0].startswith("Too thin")


def test_without_volume_liquidity_is_unknown_not_thin(engine_config: EngineConfig) -> None:
    view = market_context.read(series_from([100.0] * 80, volume=None), None, engine_config.scoring.decision)
    assert view.turnover_median is None
    assert view.liquid is None


def test_relative_strength_compares_the_same_calendar_window(engine_config: EngineConfig) -> None:
    # Stock +20% over the last 60 days, index +5% over the same days.
    stock = [100.0] * 40 + [100.0 * (1.2 ** (day / 60)) for day in range(1, 61)]
    index = [1000.0] * 40 + [1000.0 * (1.05 ** (day / 60)) for day in range(1, 61)]
    view = market_context.read(
        series_from(stock), MarketContext(index_closes=index_from(index)), engine_config.scoring.decision
    )
    assert view.stock_return_60_pct == pytest.approx(20.0, abs=0.01)
    assert view.index_return_60_pct == pytest.approx(5.0, abs=0.01)
    assert view.rs_60_pct == pytest.approx(15.0, abs=0.02)
    assert view.index_as_of == (START + timedelta(days=99)).date()
    assert any("leading the market by 15.0 points" in note for note in view.notes)


def test_a_stale_index_gives_no_relative_strength(engine_config: EngineConfig) -> None:
    # The index stops 30 days before the stock's last bar.
    index = index_from([1000.0] * 70)
    view = market_context.read(
        series_from([100.0] * 100), MarketContext(index_closes=index), engine_config.scoring.decision
    )
    assert view.rs_60_pct is None
    assert view.rs_20_pct is None
    assert any("unavailable" in note for note in view.notes)
    factor = market_context.relative_strength_factor(view)
    assert not factor.available


def test_index_closes_after_the_analysis_date_are_never_read(engine_config: EngineConfig) -> None:
    flat_then_spike = [1000.0] * 100 + [2000.0] * 20
    view = market_context.read(
        series_from([100.0] * 100),
        MarketContext(index_closes=index_from(flat_then_spike)),
        engine_config.scoring.decision,
    )
    assert view.index_return_20_pct == pytest.approx(0.0)


@pytest.mark.parametrize(
    ("rank", "count", "band"),
    [
        (1, 13, "leading"),
        (5, 13, "leading"),
        (7, 13, "middle"),
        (9, 13, "lagging"),
        (13, 13, "lagging"),
        (1, 1, "middle"),
    ],
)
def test_sector_band_splits_the_ranking_in_thirds(rank: int, count: int, band: str) -> None:
    sector = SectorStanding(name="Hydro Power", return_20d_pct=1.0, rank=rank, count=count)
    assert market_context.sector_band(sector) == band


def test_strong_stock_in_a_weak_sector_is_flagged(engine_config: EngineConfig) -> None:
    stock = [100.0] * 40 + [100.0 * (1.2 ** (day / 60)) for day in range(1, 61)]
    sector = SectorStanding(name="Finance", return_20d_pct=-4.0, rank=12, count=13, as_of=date(2026, 4, 10))
    view = market_context.read(
        series_from(stock),
        MarketContext(index_closes=index_from([1000.0] * 100), sector=sector),
        engine_config.scoring.decision,
    )
    assert view.sector_band == "lagging"
    assert market_context.strong_in_weak_sector(view)
    assert any("Strong stock in a weak sector" in note for note in view.notes)


def test_an_old_sector_reading_is_ignored(engine_config: EngineConfig) -> None:
    sector = SectorStanding(name="Finance", return_20d_pct=-4.0, rank=12, count=13, as_of=date(2025, 1, 1))
    view = market_context.read(
        series_from([100.0] * 100), MarketContext(sector=sector), engine_config.scoring.decision
    )
    assert view.sector is None


def test_sector_rank_cannot_exceed_the_count() -> None:
    with pytest.raises(ValueError, match="rank must not exceed count"):
        SectorStanding(name="Finance", return_20d_pct=0.0, rank=14, count=13)


@pytest.mark.parametrize(("rs", "value"), [(-25.0, -1.0), (-5.0, -0.5), (0.0, 0.0), (7.5, 0.75), (40.0, 1.0)])
def test_relative_strength_factor_saturates_at_ten_points(rs: float, value: float) -> None:
    view = MarketContextView(rs_60_pct=rs)
    assert market_context.relative_strength_factor(view).value == pytest.approx(value)


def test_a_flat_sector_reads_as_zero_not_minus_zero(engine_config: EngineConfig) -> None:
    sector = SectorStanding(
        name="Hydro Power", return_20d_pct=-0.01, rank=2, count=10, as_of=date(2026, 4, 10)
    )
    view = market_context.read(
        series_from([100.0] * 100), MarketContext(sector=sector), engine_config.scoring.decision
    )
    assert any("(median 0.0% over 20 sessions)" in note for note in view.notes)
