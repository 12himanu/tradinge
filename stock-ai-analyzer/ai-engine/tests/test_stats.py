"""Compare and statistics (Phase 8.2), checked against hand-computed values."""

from __future__ import annotations

import json
import math
from collections.abc import Callable
from datetime import date, timedelta

import numpy as np
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from ai_engine.analysis import stats as st
from ai_engine.schemas.stats import CloseSeries, StatsRequest
from tests.conftest import signed_headers


def weekdays(start: date, count: int) -> list[date]:
    out: list[date] = []
    day = start
    while len(out) < count:
        if day.weekday() < 5:
            out.append(day)
        day += timedelta(days=1)
    return out


def series(key: str, dates: list[date], closes: list[float]) -> CloseSeries:
    return CloseSeries(key=key, label=key, dates=dates, closes=closes)


def walk(n: int, seed: int, start: float = 100.0, scale: float = 0.01) -> np.ndarray:
    rng = np.random.default_rng(seed)
    return np.asarray(start * np.cumprod(1 + rng.normal(0, scale, n)), dtype=float)


# --------------------------------------------------------------------------- period returns


def test_period_returns_are_calendar_based_and_null_when_too_short() -> None:
    dates = weekdays(date(2025, 1, 1), 300)
    closes = [100.0 + i for i in range(300)]
    table = {r.label: r for r in st.period_returns(dates, closes)}

    last = dates[-1]
    assert table["1D"].return_pct == pytest.approx((399 / 398 - 1) * 100, abs=0.01)
    assert table["1D"].sessions == 1
    week = st._index_on_or_before(dates, last - timedelta(days=7))
    assert week is not None
    assert table["1W"].return_pct == pytest.approx((399 / closes[week] - 1) * 100, abs=0.01)
    assert table["1W"].sessions == 5
    year = st._index_on_or_before(dates, date(last.year - 1, last.month, last.day))
    assert year is not None
    assert table["1Y"].return_pct == pytest.approx((399 / closes[year] - 1) * 100, abs=0.01)
    # YTD: against the last close of the previous year.
    ytd = st._index_on_or_before(dates, date(last.year - 1, 12, 31))
    assert ytd is not None
    assert table["YTD"].return_pct == pytest.approx((399 / closes[ytd] - 1) * 100, abs=0.01)
    # A history of ~14 months cannot answer three or five years.
    assert table["3Y"].return_pct is None
    assert table["3Y"].sessions == 0
    assert table["5Y"].return_pct is None


def test_months_back_clamps_to_the_end_of_a_short_month() -> None:
    assert st._months_back(date(2026, 3, 31), 1) == date(2026, 2, 28)
    assert st._months_back(date(2026, 1, 15), 1) == date(2025, 12, 15)
    assert st._months_back(date(2024, 2, 29), 12) == date(2023, 2, 28)


def test_one_bar_has_no_returns() -> None:
    table = st.period_returns([date(2026, 1, 5)], [100.0])
    assert all(r.return_pct is None for r in table)


# ------------------------------------------------------------------------- years and months


def test_calendar_years_chain_and_mark_partial_years() -> None:
    dates = [date(2024, 6, 3), date(2024, 12, 30), date(2025, 12, 29), date(2026, 3, 2)]
    closes = [100.0, 120.0, 90.0, 99.0]
    years = {y.year: y for y in st.year_returns(dates, closes)}

    assert years[2024].return_pct == 20.0
    assert years[2024].partial  # listed mid-year
    assert years[2025].return_pct == -25.0
    assert not years[2025].partial
    assert years[2026].return_pct == 10.0
    assert years[2026].partial  # still running


def test_seasonality_needs_three_years_and_skips_the_running_month() -> None:
    dates: list[date] = []
    closes: list[float] = []
    price = 100.0
    for year in (2022, 2023, 2024, 2025):
        for month in range(1, 13):
            price *= 1.10 if month == 3 else 0.99
            dates.append(date(year, month, 15))
            closes.append(price)
    # The running month: a crash that must not count yet.
    dates.append(date(2026, 1, 15))
    closes.append(price * 0.5)
    season = {m.month: m for m in st.seasonality(dates, closes)}

    assert season[3].years == 4
    assert season[3].average_pct == pytest.approx(10.0)
    assert season[3].up_pct == 100.0
    assert season[4].up_pct == 0.0
    # January: 2023, 2024, 2025 (2022 has no December before it; 2026 is still running).
    assert season[1].years == 3
    assert season[1].average_pct == pytest.approx(-1.0)


def test_seasonality_withholds_a_thin_month() -> None:
    dates = [date(2025, m, 10) for m in range(1, 13)]
    season = st.seasonality(dates, [100.0 + m for m in range(12)])
    assert all(m.average_pct is None and m.years <= 1 for m in season)


# ------------------------------------------------------------------- volatility, drawdown


def test_volatility_uses_the_series_own_sessions_per_year() -> None:
    dates = weekdays(date(2024, 1, 1), 521)  # about two years of weekdays
    closes = walk(521, seed=1)
    per_year = st.sessions_per_year(dates)
    assert per_year == pytest.approx(520 / ((dates[-1] - dates[0]).days / 365.25), abs=0.1)

    rets = closes[1:] / closes[:-1] - 1
    expected = float(np.std(rets, ddof=1)) * math.sqrt(per_year) * 100
    assert st.annual_volatility(closes, per_year) == pytest.approx(expected, abs=0.01)


def test_volatility_is_withheld_under_twenty_returns() -> None:
    assert st.annual_volatility(np.linspace(100, 110, 20), 240) is None
    assert st.sessions_per_year(weekdays(date(2026, 1, 5), 30)) == st.FALLBACK_SESSIONS_PER_YEAR


def test_max_drawdown_names_peak_trough_and_recovery() -> None:
    dates = weekdays(date(2026, 1, 5), 7)
    dd = st.max_drawdown(dates, np.array([100, 120, 90, 60, 100, 125, 110], dtype=float))
    assert dd is not None
    assert dd.max_pct == -50.0
    assert (dd.peak, dd.trough, dd.recovered) == (dates[1], dates[3], dates[5])

    assert st.max_drawdown(dates[:3], np.array([1, 2, 3], dtype=float)) is None
    unrecovered = st.max_drawdown(dates[:3], np.array([10, 5, 6], dtype=float))
    assert unrecovered is not None
    assert unrecovered.recovered is None


# ------------------------------------------------------------------------ against the index


def test_beta_of_a_levered_copy_is_its_leverage() -> None:
    dates = weekdays(date(2025, 1, 1), 300)
    index = walk(300, seed=2)
    rets = index[1:] / index[:-1] - 1
    levered = 50 * np.concatenate([[1.0], np.cumprod(1 + 2 * rets)])

    beta, corr, n, rolling = st.against_benchmark(
        series("X", dates, levered.tolist()), series("NEPSE", dates, index.tolist()), 60
    )
    assert beta == pytest.approx(2.0, abs=1e-3)
    assert corr == pytest.approx(1.0, abs=1e-3)
    assert n == st.BETA_SESSIONS
    assert len(rolling) == 299 - 60 + 1
    assert all(p.value == pytest.approx(2.0, abs=1e-3) for p in rolling)


def test_beta_aligns_on_common_sessions_and_needs_twenty() -> None:
    dates = weekdays(date(2026, 1, 5), 30)
    index = series("NEPSE", dates, walk(30, seed=3).tolist())
    # The share only traded on 15 of those days.
    thin = series("THIN", dates[::2], walk(15, seed=4).tolist())
    beta, corr, n, rolling = st.against_benchmark(thin, index, 20)
    assert (beta, corr, n, rolling) == (None, None, 14, [])


# ------------------------------------------------------------------------- across series


def test_correlation_matrix_is_symmetric_with_a_unit_diagonal() -> None:
    dates = weekdays(date(2025, 1, 1), 200)
    a, b = walk(200, seed=5), walk(200, seed=6)
    matrix = st.correlation_matrix(
        [
            series("A", dates, a.tolist()),
            series("B", dates, b.tolist()),
            series("A2", dates, (a * 3).tolist()),
        ],
        window=120,
    )
    assert matrix.sessions == 120
    m = matrix.matrix
    assert m[0][0] == m[1][1] == 1.0
    assert m[0][1] == m[1][0]
    assert m[0][2] == pytest.approx(1.0)
    ra, rb = (a[1:] / a[:-1] - 1)[-120:], (b[1:] / b[:-1] - 1)[-120:]
    assert m[0][1] == pytest.approx(float(np.corrcoef(ra, rb)[0, 1]), abs=1e-3)


def test_correlation_matrix_withholds_a_thin_overlap() -> None:
    dates = weekdays(date(2026, 1, 5), 10)
    matrix = st.correlation_matrix(
        [series("A", dates, walk(10, 7).tolist()), series("B", dates, walk(10, 8).tolist())], 120
    )
    assert matrix.sessions == 9
    assert matrix.matrix == [[None, None], [None, None]]


def test_rebased_comparison_starts_every_series_at_100_on_common_days() -> None:
    dates = weekdays(date(2026, 1, 5), 6)
    a = series("A", dates, [10, 11, 12, 13, 14, 15])
    b = series("B", dates[1:], [200, 220, 180, 200, 250])
    points = st.rebased([a, b], sessions=4)
    assert [p.date for p in points] == dates[2:]
    assert points[0].values == {"A": 100.0, "B": 100.0}
    assert points[-1].values == {"A": pytest.approx(125.0), "B": pytest.approx(113.64, abs=0.01)}


# ----------------------------------------------------------------------- request and endpoint


def test_request_rejects_misaligned_or_unknown_inputs() -> None:
    d = weekdays(date(2026, 1, 5), 3)
    with pytest.raises(ValidationError, match="same length"):
        CloseSeries(key="A", label="A", dates=d, closes=[1, 2])
    with pytest.raises(ValidationError, match="increasing"):
        CloseSeries(key="A", label="A", dates=[d[1], d[0]], closes=[1, 2])
    with pytest.raises(ValidationError, match="positive"):
        CloseSeries(key="A", label="A", dates=d, closes=[1, 0, 2])
    ok = series("A", d, [1, 2, 3])
    with pytest.raises(ValidationError, match="unique"):
        StatsRequest(series=[ok, ok])
    with pytest.raises(ValidationError, match="benchmark"):
        StatsRequest(series=[ok], benchmark="NEPSE")


def test_stats_endpoint_is_signed_and_returns_every_series(
    app_factory: Callable[..., FastAPI],
) -> None:
    client = TestClient(app_factory())
    dates = weekdays(date(2025, 1, 1), 260)
    request = StatsRequest(
        series=[
            series("NABIL", dates, walk(260, 9).tolist()),
            series("NEPSE", dates, walk(260, 10, start=2600).tolist()),
        ],
        benchmark="NEPSE",
    )
    body = request.model_dump_json().encode()
    assert client.post("/v1/stats", content=body).status_code == 401

    response = client.post(
        "/v1/stats", content=body, headers={**signed_headers(body), "Content-Type": "application/json"}
    )
    assert response.status_code == 200
    data = json.loads(response.content)
    assert data["as_of"] == dates[-1].isoformat()
    assert [s["key"] for s in data["series"]] == ["NABIL", "NEPSE"]
    assert data["series"][1]["beta"] == pytest.approx(1.0)
    assert data["correlation"]["sessions"] == 120
    assert len(data["compare"]) == 250
