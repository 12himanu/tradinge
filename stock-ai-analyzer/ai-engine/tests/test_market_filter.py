"""The NEPSE market filter on quick-trend sizing (P7-13c)."""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import date, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from ai_engine.analysis import quick_trend as qt
from ai_engine.analysis.profile import build_profile
from ai_engine.analysis.pulse import build_pulse
from ai_engine.backtest.quick import QuickTradeRow, market_status, summarise
from ai_engine.schemas.profile import ProfileRequest
from ai_engine.schemas.pulse import IndexClose, PulseRequest
from tests.conftest import signed_headers
from tests.test_quick_trend import make_bars, pulse_request, trend_then_dip_then_turn

DAY0 = date(2025, 1, 1)


def index_series(closes: list[float], start: date = DAY0) -> tuple[list[date], list[float]]:
    return [start + timedelta(days=i) for i in range(len(closes))], closes


def rising(n: int = 200) -> list[float]:
    return [1000 + i for i in range(n)]


def falling(n: int = 200) -> list[float]:
    return [2000 - i for i in range(n)]


def test_an_index_up_over_120_sessions_is_full_size() -> None:
    dates, closes = index_series(rising())
    found = qt.market_filter(dates, closes, dates[-1])
    assert found.status == "strong"
    assert found.size_factor == 1.0
    assert found.index_return_pct == pytest.approx((1199 / 1079 - 1) * 100, abs=0.01)
    assert found.index_as_of == dates[-1]


def test_an_index_down_over_120_sessions_halves_the_size() -> None:
    dates, closes = index_series(falling())
    found = qt.market_filter(dates, closes, dates[-1])
    assert found.status == "weak"
    assert found.size_factor == 0.5
    assert found.index_return_pct is not None
    assert found.index_return_pct < 0
    assert "0.5× size" in found.reason


def test_no_index_short_index_or_stale_index_is_unknown_at_full_size() -> None:
    assert qt.market_filter([], [], DAY0).status == "unknown"
    dates, closes = index_series(rising(100))
    assert qt.market_filter(dates, closes, dates[-1]).status == "unknown"
    dates, closes = index_series(rising())
    stale = qt.market_filter(dates, closes, dates[-1] + timedelta(days=8))
    assert stale.status == "unknown"
    assert stale.size_factor == 1.0
    assert stale.index_as_of == dates[-1]
    assert dates[-1].isoformat() in stale.reason
    # A few days behind (a holiday, a late bar) is still read.
    assert qt.market_filter(dates, closes, dates[-1] + timedelta(days=3)).status == "strong"


def test_the_filter_never_reads_closes_after_the_day() -> None:
    dates, closes = index_series(rising(150) + falling(100))
    day = dates[149]
    before = qt.index_return(dates[:150], closes[:150], day, 120)
    with_future = qt.index_return(dates, closes, day, 120)
    assert before == with_future
    assert before is not None
    assert before[1] > 0


def index_rows(closes: list[float], end: date) -> list[IndexClose]:
    start = end - timedelta(days=len(closes) - 1)
    return [IndexClose(date=start + timedelta(days=i), close=c) for i, c in enumerate(closes)]


def test_the_pulse_reports_the_backdrop_on_its_last_close() -> None:
    request = pulse_request()
    as_of = max(bar.date for stock in request.stocks for bar in stock.bars).date()
    weak = build_pulse(request.model_copy(update={"index": index_rows(falling(), as_of)}))
    assert weak.market_filter.status == "weak"
    assert weak.market_filter.size_factor == 0.5
    # The signal itself is unchanged: the filter sizes, it does not veto.
    assert [signal.symbol for signal in weak.signals] == ["RISE"]
    assert build_pulse(request).market_filter.status == "unknown"


def test_the_stock_profile_reports_the_backdrop() -> None:
    closes, volumes = trend_then_dip_then_turn(after=30)
    bars = make_bars(closes, volumes)
    end = bars[-1].date.date()
    profile = build_profile(ProfileRequest(symbol="RISE", bars=bars, index=index_rows(rising(), end)))
    assert profile.market_filter.status == "strong"


def row(signal: str, r: float) -> QuickTradeRow:
    return QuickTradeRow(
        symbol="X",
        signal_date=signal,
        entry_date=signal,
        exit_date=signal,
        entry=100,
        stop=95,
        target=115,
        exit=100,
        reason="time",
        breakeven=False,
        r_net=r,
        return_pct=r,
    )


def test_the_retest_splits_trades_by_the_backdrop_on_each_signal_day() -> None:
    dates, closes = index_series(rising(150) + falling(150))
    up_day, down_day = dates[149].isoformat(), dates[299].isoformat()
    rows = [row(up_day, 1.0), row(up_day, 0.5), row(down_day, -1.0), row("2020-01-01", 0.2)]
    summary = summarise(rows, start=DAY0, end=dates[-1], index=(dates, closes))
    split = {p.period: p for p in summary.by_market}
    assert split["strong"].trades == 2
    assert split["strong"].average_r == pytest.approx(0.75)
    assert split["weak"].trades == 1
    assert split["weak"].total_r == pytest.approx(-1.0)
    assert split["unknown"].trades == 1
    assert market_status(dates[299], (dates, closes)) == "weak"
    assert summarise(rows, start=DAY0, end=dates[-1]).by_market == []


def test_the_summary_endpoint_accepts_index_closes(app_factory: Callable[..., FastAPI]) -> None:
    client = TestClient(app_factory())
    dates, closes = index_series(rising())
    payload = {
        "trades": [
            {
                "symbol": "X",
                "signal_date": dates[-1].isoformat(),
                "entry_date": dates[-1].isoformat(),
                "exit_date": dates[-1].isoformat(),
                "entry": 100,
                "stop": 95,
                "target": 115,
                "exit": 105,
                "reason": "time",
                "breakeven": False,
                "r_net": 0.8,
                "return_pct": 4.0,
            }
        ],
        "start": DAY0.isoformat(),
        "end": dates[-1].isoformat(),
        "index": [{"date": d.isoformat(), "close": c} for d, c in zip(dates, closes, strict=True)],
    }
    body = json.dumps(payload).encode()
    response = client.post(
        "/v1/quick-trend/summary",
        content=body,
        headers={**signed_headers(body), "Content-Type": "application/json"},
    )
    assert response.status_code == 200
    assert response.json()["by_market"] == [
        {"period": "strong", "trades": 1, "win_rate": 100.0, "average_r": 0.8, "total_r": 0.8}
    ]


def test_old_requests_without_an_index_still_validate() -> None:
    assert (
        PulseRequest.model_validate(json.loads(pulse_request().model_dump_json(exclude={"index"}))).index
        == []
    )
