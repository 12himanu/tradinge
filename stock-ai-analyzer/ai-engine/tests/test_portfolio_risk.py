"""Risk of today's book (Phase 8.4), checked against hand-computed cases."""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import date

import numpy as np
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from ai_engine.analysis.portfolio_risk import MIN_VAR_SAMPLE, build_risk
from ai_engine.schemas.portfolio import Holding, PortfolioRequest
from ai_engine.schemas.stats import CloseSeries
from tests.conftest import signed_headers
from tests.test_stats import walk, weekdays


def holding(key: str, dates: list[date], closes: list[float], qty: float = 10, side: str = "long") -> Holding:
    return Holding(
        series=CloseSeries(key=key, label=key, dates=dates, closes=closes),
        quantity=qty,
        side=side,  # type: ignore[arg-type]
    )


def test_weights_concentration_and_values() -> None:
    dates = weekdays(date(2025, 1, 1), 100)
    risk = build_risk(
        PortfolioRequest(
            holdings=[
                holding("BIG", dates, [100.0] * 100, qty=30),  # 3,000
                holding("SMALL", dates, [50.0] * 100, qty=20),  # 1,000
            ]
        )
    )
    assert risk.gross_value == 4000
    assert [h.key for h in risk.holdings] == ["BIG", "SMALL"]
    assert [h.weight_pct for h in risk.holdings] == [75.0, 25.0]
    assert risk.largest_weight_pct == 75.0
    # 1 / (0.75² + 0.25²) = 1.6
    assert risk.effective_holdings == 1.6
    # Flat prices: no loss at all, and no volatility to annualise.
    assert risk.var_95_pct == 0.0
    assert risk.annual_volatility_pct == 0.0


def test_historical_var_and_cvar_match_the_replayed_book() -> None:
    dates = weekdays(date(2024, 1, 1), 300)
    a, b = walk(300, seed=11), walk(300, seed=12)
    risk = build_risk(
        PortfolioRequest(holdings=[holding("A", dates, a.tolist(), 10), holding("B", dates, b.tolist(), 10)])
    )
    wa, wb = a[-1] * 10, b[-1] * 10
    w = np.array([wa, wb]) / (wa + wb)
    rets = (w @ np.vstack([a[1:] / a[:-1] - 1, b[1:] / b[:-1] - 1]))[-250:]
    cutoff = np.quantile(rets, 0.05)

    assert risk.sessions == 250
    assert risk.var_95_pct == pytest.approx(-cutoff * 100, abs=0.01)
    assert risk.cvar_95_pct == pytest.approx(-rets[rets <= cutoff].mean() * 100, abs=0.01)
    assert risk.cvar_95_pct is not None
    assert risk.var_95_pct is not None
    assert risk.cvar_95_pct >= risk.var_95_pct
    assert risk.var_95_value == pytest.approx(risk.var_95_pct / 100 * risk.gross_value, abs=0.05)
    assert risk.worst_day_pct == pytest.approx(rets.min() * 100, abs=0.01)
    assert risk.correlation.keys == ["A", "B"]


def test_a_short_offsets_a_long_in_the_same_moves() -> None:
    dates = weekdays(date(2024, 1, 1), 120)
    a = walk(120, seed=13)
    hedged = build_risk(
        PortfolioRequest(
            holdings=[
                holding("A", dates, a.tolist(), qty=10),
                holding("A2", dates, (a * 2).tolist(), qty=5, side="short"),
            ]
        )
    )
    assert hedged.net_value == pytest.approx(0, abs=0.01)
    assert [h.weight_pct for h in hedged.holdings] == [50.0, -50.0] or [
        h.weight_pct for h in hedged.holdings
    ] == [-50.0, 50.0]
    assert hedged.var_95_pct == pytest.approx(0, abs=1e-6)


def test_beta_of_the_book_against_the_index() -> None:
    dates = weekdays(date(2024, 1, 1), 300)
    index = walk(300, seed=14, start=2000)
    rets = index[1:] / index[:-1] - 1
    levered = 100 * np.concatenate([[1.0], np.cumprod(1 + 1.5 * rets)])
    risk = build_risk(
        PortfolioRequest(
            holdings=[holding("X", dates, levered.tolist())],
            benchmark=CloseSeries(key="NEPSE", label="NEPSE", dates=dates, closes=index.tolist()),
        )
    )
    assert risk.beta == pytest.approx(1.5, abs=1e-3)
    assert risk.holdings[0].beta == pytest.approx(1.5, abs=1e-3)
    assert risk.benchmark_sessions == 250


def test_a_thin_overlap_withholds_var() -> None:
    dates = weekdays(date(2026, 1, 5), MIN_VAR_SAMPLE)
    risk = build_risk(
        PortfolioRequest(holdings=[holding("A", dates, walk(MIN_VAR_SAMPLE, seed=15).tolist())])
    )
    assert risk.sessions == MIN_VAR_SAMPLE - 1
    assert risk.var_95_pct is None
    assert risk.cvar_95_value is None
    assert risk.worst_day_pct is not None


def test_one_position_per_share() -> None:
    dates = weekdays(date(2026, 1, 5), 3)
    with pytest.raises(ValidationError, match="one holding per share"):
        PortfolioRequest(holdings=[holding("A", dates, [1, 2, 3]), holding("A", dates, [1, 2, 3])])


def test_endpoint_is_signed(app_factory: Callable[..., FastAPI]) -> None:
    client = TestClient(app_factory())
    dates = weekdays(date(2025, 1, 1), 100)
    body = (
        PortfolioRequest(holdings=[holding("A", dates, walk(100, seed=16).tolist())])
        .model_dump_json()
        .encode()
    )
    assert client.post("/v1/portfolio-risk", content=body).status_code == 401
    response = client.post(
        "/v1/portfolio-risk",
        content=body,
        headers={**signed_headers(body), "Content-Type": "application/json"},
    )
    assert response.status_code == 200
    assert json.loads(response.content)["sessions"] == 99
