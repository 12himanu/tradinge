"""Opportunity or trap (Phase 7.7): exact pattern rules, judged by what they did on NEPSE."""

from __future__ import annotations

import pytest

from ai_engine.analysis import quick_trend as qt
from ai_engine.analysis import trade_read as tr
from ai_engine.analysis.profile import build_profile
from ai_engine.analysis.pulse import build_pulse
from ai_engine.backtest.simulate import Costs
from ai_engine.schemas.profile import ProfileRequest
from ai_engine.schemas.pulse import PulseRequest, PulseStock
from ai_engine.schemas.trade_read import PatternStats
from tests.test_quick_trend import make_bars, trend_then_dip_then_turn


def stats(average: float, higher: float = 41.4, median: float = -1.15, worst: float = -8.19) -> PatternStats:
    return PatternStats(
        cases=100, higher_pct=higher, average_pct=average, median_pct=median, worst_decile_pct=worst
    )


def today(closes: list[float], volumes: list[float] | None = None) -> list[str]:
    f = qt.features(make_bars(closes, volumes))
    return tr.detect(tr.context(f), f.close.size - 1)


LIQUID = 1_000_000.0  # x price ~100-300 => well over NPR 2M a day


def test_a_close_near_the_daily_limit_is_flagged() -> None:
    closes = [100.0 + 0.2 * i for i in range(250)]
    closes.append(closes[-1] * 1.095)
    assert "at_circuit" in today(closes, [LIQUID] * len(closes))


def test_a_slide_in_a_downtrend_is_a_falling_knife() -> None:
    closes = [300.0 - 0.5 * i for i in range(230)]
    closes += [closes[-1] * (1 - 0.006 * k) for k in range(1, 26)]
    hits = today(closes, [LIQUID] * len(closes))
    assert "falling_knife" in hits
    assert "long_downtrend" in hits
    assert "leader" not in hits


def test_a_quiet_stock_is_thin() -> None:
    closes = [100.0 + 0.1 * i for i in range(120)]
    assert "thin" in today(closes, [1_000.0] * len(closes))


def test_the_quick_trend_signal_is_an_early_turn() -> None:
    closes, volumes = trend_then_dip_then_turn()
    volumes = [v * 100 for v in volumes]
    assert "early_turn" in today(closes, volumes)


def test_effect_is_measured_not_named() -> None:
    base = stats(-0.23)
    trap = tr.PATTERNS["weak_breakout"]
    # A "trap" that kept rising is a tailwind, and says so.
    assert tr.effect(trap, stats(2.66, higher=49.6), base) == "tailwind"
    # A textbook opportunity that did no better than any day has no edge.
    assert tr.effect(tr.PATTERNS["pullback_uptrend"], stats(-0.19, higher=41.2), base) == "no_edge"
    # A much worse median is a headwind even when the average is close.
    assert tr.effect(tr.PATTERNS["dead_cat"], stats(-0.02, median=-2.26), base) == "headwind"
    # Thin trading is always a headwind: its record assumes fills a thin stock doesn't give.
    assert tr.effect(tr.PATTERNS["thin"], stats(0.43, higher=44.3), base) == "headwind"


def test_the_shipped_record_matches_the_story_the_page_tells() -> None:
    effects = {key: tr.effect(tr.PATTERNS[key], tr.PATTERN_RECORD[key], tr.BASELINE) for key in tr.PATTERNS}
    assert effects["at_circuit"] == "headwind"
    assert effects["falling_knife"] == "headwind"
    assert effects["dead_cat"] == "headwind"
    assert effects["leader"] == "tailwind"
    assert effects["early_turn"] == "tailwind"
    assert effects["weak_breakout"] == "tailwind"
    assert effects["pullback_uptrend"] == "no_edge"
    assert effects["long_downtrend"] == "headwind"
    assert tr.BASELINE.average_pct < 0, "buying at random lost money after costs"


@pytest.mark.parametrize(
    ("closes_extra", "expected"),
    [
        ("circuit", "trap"),
        ("none", "neutral"),
        ("slide", "caution"),
    ],
)
def test_verdict(closes_extra: str, expected: str) -> None:
    # Up for 200 sessions, then a pullback well off the high: no pattern holds.
    closes = [100.0 + 0.5 * i for i in range(200)] + [200.0 - 0.5 * k for k in range(1, 61)]
    if closes_extra in ("circuit", "slide"):
        # A long, steady slide: a downtrend, but no trap sprung today.
        closes = [300.0 - 0.5 * i for i in range(260)]
    if closes_extra == "circuit":
        # ...then a limit-up day, with no uptrend to lean on.
        closes.append(closes[-1] * 1.095)
    result = tr.read(qt.features(make_bars(closes, [LIQUID] * len(closes))))
    assert result.verdict == expected
    assert result.baseline == tr.BASELINE
    assert result.headline
    if expected == "trap":
        hit = next(hit for hit in result.hits if hit.key == "at_circuit")
        assert hit.effect == "headwind"
        assert hit.record is not None
        assert hit.record.median_pct < tr.BASELINE.median_pct
        assert hit.risk_note is not None


def test_headwinds_are_listed_first() -> None:
    closes = [100.0 + 0.2 * i for i in range(250)]
    closes.append(closes[-1] * 1.095)
    hits = tr.read(qt.features(make_bars(closes, [LIQUID] * len(closes)))).hits
    effects = [hit.effect for hit in hits]
    assert effects == sorted(effects, key={"headwind": 0, "tailwind": 1, "no_edge": 2}.__getitem__)


def test_forward_return_is_net_of_costs() -> None:
    flat = [100.0] * 30
    f = qt.features(make_bars(flat))
    # Same price in and out: only the two commissions are lost.
    assert tr.forward_return(f, 5, Costs()) == pytest.approx(-0.8)
    assert tr.forward_return(f, 25, Costs()) is None


def test_measure_counts_every_day_and_each_pattern() -> None:
    closes = [100.0 + 0.2 * i for i in range(250)] + [150.0 * 1.095] + [165.0] * 15
    f = qt.features(make_bars(closes, [LIQUID] * len(closes)))
    base, record = tr.measure([f])
    assert base.cases == len(closes) - 60 - tr.FORWARD
    assert record["at_circuit"].cases >= 1


def test_profile_carries_the_read_and_the_pulse_leaves_it_to_the_backend() -> None:
    closes, volumes = trend_then_dip_then_turn()
    bars = make_bars(closes, [v * 100 for v in volumes])
    profile = build_profile(ProfileRequest(symbol="TEST", bars=bars))
    assert profile.read.verdict in ("opportunity", "mixed", "trap", "caution", "neutral", "avoid")
    assert any(hit.key == "early_turn" for hit in profile.read.hits)
    pulse = build_pulse(PulseRequest(stocks=[PulseStock(symbol="TEST", bars=bars)]))
    assert pulse.signals
    assert pulse.signals[0].read_verdict is None
