"""The stock profile (Phase 7.6): what a trader reads, and an honest probability."""

from __future__ import annotations

import json
from collections.abc import Callable

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from ai_engine.analysis import quick_trend as qt
from ai_engine.analysis.profile import PRIOR_STRENGTH, _probability, build_profile
from ai_engine.schemas.profile import ProfileRequest, TrackPrior
from tests.conftest import signed_headers
from tests.test_quick_trend import first_signal, make_bars, trend_then_dip_then_turn

PRIOR = TrackPrior(trades=939, win_rate=41.0, average_r=0.23, source="test")


def finished(*rs: float) -> list[qt.Trade]:
    signal = qt.Signal(
        index=0, close=1, stop=1, target=1, risk_pct=1, atr=1, volume_ratio=1,
        month_return_pct=1, quarter_return_pct=1, turnover_avg=1,
    )  # fmt: skip
    return [qt.Trade(signal=signal, state="closed", r_net=r) for r in rs]


def test_a_few_lucky_trades_cannot_claim_certainty() -> None:
    p = _probability(finished(2.0, 2.0, 2.0), PRIOR)
    assert p.stock_wins == 3
    # (3 + 20 x 0.41) / 23 = 48.7%, not 100%.
    assert p.estimate_pct == pytest.approx(48.7, abs=0.1)
    assert p.low_pct < p.estimate_pct < p.high_pct


def test_a_long_record_speaks_for_itself() -> None:
    p = _probability(finished(*([1.0] * 160 + [-1.0] * 40)), PRIOR)
    assert p.estimate_pct == pytest.approx((160 + PRIOR_STRENGTH * 0.41) / 220 * 100, abs=0.1)
    assert p.estimate_pct > 75


def test_no_history_falls_back_to_the_market_record() -> None:
    p = _probability([], PRIOR)
    assert p.estimate_pct == pytest.approx(41.0)
    assert p.expected_r == pytest.approx(0.23)


def test_checklist_all_met_exactly_when_the_signal_fires() -> None:
    closes, volumes = trend_then_dip_then_turn(after=10)
    bars = make_bars(closes, volumes)
    f = qt.features(bars)
    for i in range(qt.QuickTrendSettings().warmup, len(bars)):
        checks = qt.checklist(f, i)
        assert all(check.met for check in checks) == (qt.signal_at(f, i) is not None), i


def test_profile_of_a_stock_with_a_signal_today() -> None:
    closes, volumes = trend_then_dip_then_turn()
    signal = first_signal(make_bars(closes, volumes))
    assert signal is not None
    n = signal.index + 1
    profile = build_profile(ProfileRequest(symbol="RISE", bars=make_bars(closes[:n], volumes[:n])))
    view = profile.quick_trend
    assert view.state == "signal"
    assert view.trade is not None
    assert view.trade.action == "buy_next_open"
    assert all(check.met for check in view.checklist)
    assert [p.label for p in profile.performance][:3] == ["1 day", "1 week", "1 month"]
    assert profile.range_52w is not None
    assert 0 <= profile.range_52w.position_pct <= 100
    assert len(profile.chart) == min(120, n)
    assert profile.policy_record.trades == 1484


def test_profile_says_which_rule_is_missing() -> None:
    closes, _ = trend_then_dip_then_turn()
    profile = build_profile(ProfileRequest(symbol="FLAT", bars=make_bars(closes, [100_000.0] * len(closes))))
    view = profile.quick_trend
    assert view.state == "none"
    assert "Missing" in view.headline
    assert any(not check.met and "Volume" in check.rule for check in view.checklist)


def test_profile_endpoint(app_factory: Callable[..., FastAPI]) -> None:
    client = TestClient(app_factory())
    closes, volumes = trend_then_dip_then_turn(after=20)
    request = ProfileRequest(symbol="RISE", bars=make_bars(closes, volumes), prior=PRIOR)
    body = request.model_dump_json().encode()
    assert client.post("/v1/stock-profile", content=body).status_code == 401
    response = client.post(
        "/v1/stock-profile",
        content=body,
        headers={**signed_headers(body), "Content-Type": "application/json"},
    )
    assert response.status_code == 200
    data = json.loads(response.content)
    assert data["symbol"] == "RISE"
    assert data["quick_trend"]["probability"]["prior_trades"] == 939
