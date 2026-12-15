"""Quick-trend setup (P7-20): early entry, small stop, fast exit — and the pulse built on it."""

from __future__ import annotations

import itertools
import json
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from ai_engine.analysis import quick_trend as qt
from ai_engine.analysis.pulse import build_pulse
from ai_engine.backtest.simulate import Costs, simulate
from ai_engine.schemas.analysis import Bar
from ai_engine.schemas.pulse import PulseRequest, PulseStock
from tests.conftest import signed_headers

NO_COSTS = Costs(buy_pct=0, sell_pct=0, gains_tax_pct=0)
START = datetime(2026, 1, 1, tzinfo=UTC)


def make_bars(closes: list[float], volumes: list[float] | None = None) -> list[Bar]:
    out: list[Bar] = []
    previous = closes[0]
    for i, close in enumerate(closes):
        low, high = min(previous, close) - 1, max(previous, close) + 1
        volume = volumes[i] if volumes is not None else 100_000.0
        day = START + timedelta(days=i)
        out.append(Bar(date=day, open=previous, high=high, low=low, close=close, volume=volume))
        previous = close
    return out


def trend_then_dip_then_turn(after: int = 0) -> tuple[list[float], list[float]]:
    """100 sessions up, a 10-session dip, then a strong turn on rising volume; `after` more bars up."""
    closes = [100.0 + i for i in range(100)]
    closes += [closes[-1] - 1.5 * k for k in range(1, 11)]
    bottom = closes[-1]
    closes += [bottom + 3 * k for k in range(1, 4 + after)]
    volumes = [100_000.0] * 110 + [220_000.0] * (len(closes) - 110)
    return closes, volumes


def first_signal(bars: list[Bar], settings: qt.QuickTrendSettings | None = None) -> qt.Signal | None:
    f = qt.features(bars, settings)
    return next((sig for i in range(len(bars)) if (sig := qt.signal_at(f, i, settings))), None)


# --------------------------------------------------------------------------- the signal


def test_fires_on_the_turn_after_a_dip_in_an_uptrend() -> None:
    bars = make_bars(*trend_then_dip_then_turn())
    signal = first_signal(bars)
    assert signal is not None
    assert signal.index > 110, "fires on the turn, not inside the dip"
    f = qt.features(bars)
    assert f.ema_fast[signal.index - 1] <= f.ema_slow[signal.index - 1] < f.ema_fast[signal.index]
    assert signal.stop < bars[signal.index].low, "the stop sits under the signal day's low"
    assert signal.target == pytest.approx(signal.close + 3 * (signal.close - signal.stop), abs=0.02)
    assert signal.month_return_pct > 0
    assert signal.quarter_return_pct > 0
    assert signal.volume_ratio >= 1.2


def test_no_signal_without_volume() -> None:
    closes, _ = trend_then_dip_then_turn()
    assert first_signal(make_bars(closes, [100_000.0] * len(closes))) is None


def test_no_signal_in_a_thin_stock() -> None:
    closes, volumes = trend_then_dip_then_turn()
    assert first_signal(make_bars(closes, [v / 1000 for v in volumes])) is None


def test_no_signal_when_the_quarter_is_falling() -> None:
    # Same local turn, but after a long decline: the bigger trend disagrees.
    closes = [300.0 - i for i in range(100)]
    closes += [closes[-1] - 1.5 * k for k in range(1, 11)]
    bottom = closes[-1]
    closes += [bottom + 3 * k for k in range(1, 4)]
    volumes = [100_000.0] * 110 + [220_000.0] * (len(closes) - 110)
    assert first_signal(make_bars(closes, volumes)) is None


def test_a_stop_too_far_away_is_skipped() -> None:
    bars = make_bars(*trend_then_dip_then_turn())
    assert first_signal(bars, qt.QuickTrendSettings(max_stop_pct=0.5)) is None


# --------------------------------------------------------------------------- following a trade


def test_a_finished_trade_matches_the_backtest_fill_model() -> None:
    bars = make_bars(*trend_then_dip_then_turn(after=30))
    signal = first_signal(bars)
    assert signal is not None
    trade = qt.follow(qt.features(bars), signal, costs=NO_COSTS)
    assert trade.state == "closed"
    entry = bars[signal.index + 1].open
    fill = simulate(
        bars,
        signal.index,
        stop=signal.stop,
        target=entry + 3 * (entry - signal.stop),
        horizon=15,
        costs=NO_COSTS,
        breakeven_at_r=1.0,
    )
    assert fill is not None
    assert (trade.exit_index, trade.reason) == (fill.exit_index, fill.reason)
    assert trade.r_net == pytest.approx(fill.r_net, abs=1e-3)


def test_a_signal_on_the_last_bar_says_buy_at_the_next_open() -> None:
    bars = make_bars(*trend_then_dip_then_turn())
    signal = first_signal(bars)
    assert signal is not None
    trade = qt.follow(qt.features(bars[: signal.index + 1]), signal)
    assert trade.state == "enter_next_open"


def test_a_running_trade_holds_and_moves_its_stop_to_the_entry() -> None:
    closes, volumes = trend_then_dip_then_turn(after=3)
    bars = make_bars(closes, volumes)
    signal = first_signal(bars)
    assert signal is not None
    trade = qt.follow(qt.features(bars[: signal.index + 4]), signal)
    assert trade.state == "open"
    assert trade.breakeven
    assert trade.stop == trade.entry
    assert trade.sessions_left == 15 - trade.sessions_held


def test_a_close_below_the_stop_says_sell_at_the_next_open() -> None:
    closes, volumes = trend_then_dip_then_turn(after=5)
    signal = first_signal(make_bars(closes, volumes))
    assert signal is not None
    cut = signal.index + 3
    closes = [*closes[:cut], signal.stop - 5]
    trade = qt.follow(qt.features(make_bars(closes, volumes[: cut + 1])), signal)
    assert (trade.state, trade.reason) == ("exit_next_open", "stop")
    assert trade.sellable


def test_replay_takes_one_position_at_a_time() -> None:
    bars = make_bars(*trend_then_dip_then_turn(after=30))
    trades = qt.replay(bars)
    for earlier, later in itertools.pairwise(trades):
        assert earlier.exit_index is not None
        assert later.signal.index > earlier.exit_index


def test_simulate_breakeven_turns_a_reversal_into_a_scratch() -> None:
    # Entry 100, stop 95: the close at 106 (> 1R) moves the stop to 100; the drop to 99 exits.
    rows = [
        (100, 101, 99, 100),
        (100, 101, 99, 100),
        (100, 107, 99, 106),
        (105, 106, 98, 99),
        (99, 100, 98, 99),
    ]
    series = [
        Bar(date=START + timedelta(days=i), open=o, high=h, low=lo, close=c)
        for i, (o, h, lo, c) in enumerate(rows)
    ]
    plain = simulate(series, 0, stop=95, target=115, horizon=10, costs=NO_COSTS)
    guarded = simulate(series, 0, stop=95, target=115, horizon=10, costs=NO_COSTS, breakeven_at_r=1.0)
    assert plain is not None
    assert guarded is not None
    assert plain.reason == "time"
    assert (guarded.reason, guarded.exit_price) == ("stop", 99)


# --------------------------------------------------------------------------- the pulse


def pulse_request() -> PulseRequest:
    closes, volumes = trend_then_dip_then_turn()
    signal = first_signal(make_bars(closes, volumes))
    assert signal is not None
    n = signal.index + 1
    rising = make_bars(closes[:n], volumes[:n])
    falling = make_bars([300 - i for i in range(n)])
    flat = make_bars([50.0] * n, [10.0] * n)
    return PulseRequest(
        stocks=[
            PulseStock(symbol="RISE", name="Rising Bank", sector="Commercial Banks", bars=rising),
            PulseStock(symbol="FALL", name="Falling Hydro", sector="Hydro Power", bars=falling),
            PulseStock(symbol="FLAT", name="Flat Co", sector="Others", bars=flat),
        ]
    )


def test_pulse_measures_each_window_and_finds_the_signal() -> None:
    pulse = build_pulse(pulse_request())
    assert [window.key for window in pulse.windows] == ["day", "week", "month"]
    day = pulse.windows[0]
    assert (day.market.advancers, day.market.decliners, day.market.unchanged) == (1, 1, 1)
    assert day.sectors[0].sector == "Commercial Banks"
    assert [mover.symbol for mover in day.gainers] == ["RISE"]
    assert [mover.symbol for mover in day.losers] == ["FALL"]
    assert [row.symbol for row in pulse.aligned] == ["RISE"]
    assert [signal.symbol for signal in pulse.signals] == ["RISE"]
    signal = pulse.signals[0]
    assert signal.action == "buy_next_open"
    assert "Buy at the next open" in signal.advice
    assert signal.risk_per_share == pytest.approx(signal.reference_close - signal.stop, abs=0.01)
    assert pulse.setup.rules
    assert "939 trades" in pulse.setup.tested


def test_thin_stocks_are_left_out_of_the_movers() -> None:
    pulse = build_pulse(pulse_request())
    assert all(mover.symbol != "FLAT" for window in pulse.windows for mover in window.gainers + window.losers)


def test_pulse_endpoint_is_signed_and_returns_the_pulse(app_factory: Callable[..., FastAPI]) -> None:
    client = TestClient(app_factory())
    body = pulse_request().model_dump_json().encode()
    assert client.post("/v1/pulse", content=body).status_code == 401
    response = client.post(
        "/v1/pulse",
        content=body,
        headers={**signed_headers(body), "Content-Type": "application/json"},
    )
    assert response.status_code == 200
    data = json.loads(response.content)
    assert data["signals"][0]["symbol"] == "RISE"
    assert {window["key"] for window in data["windows"]} == {"day", "week", "month"}


# --------------------------------------------------------------------------- scheduled re-test


def test_review_endpoints_return_trades_then_a_summary(app_factory: Callable[..., FastAPI]) -> None:
    client = TestClient(app_factory())
    closes, volumes = trend_then_dip_then_turn(after=30)
    stock = PulseStock(symbol="RISE", bars=make_bars(closes, volumes))
    body = json.dumps(
        {"stocks": [json.loads(stock.model_dump_json())], "start": "2026-01-01T00:00:00Z"}
    ).encode()
    headers = {**signed_headers(body), "Content-Type": "application/json"}
    trades = client.post("/v1/quick-trend/trades", content=body, headers=headers)
    assert trades.status_code == 200
    rows = trades.json()["trades"]
    assert rows
    assert rows[0]["symbol"] == "RISE"

    body = json.dumps({"trades": rows, "start": "2026-01-01", "end": "2026-12-31"}).encode()
    headers = {**signed_headers(body), "Content-Type": "application/json"}
    summary = client.post("/v1/quick-trend/summary", content=body, headers=headers)
    assert summary.status_code == 200
    data = summary.json()
    assert data["trades"] == len(rows)
    assert data["average_r"] == pytest.approx(sum(r["r_net"] for r in rows) / len(rows), abs=1e-3)
    assert sum(month["trades"] for month in data["by_month"]) == len(rows)


def test_an_empty_review_is_a_summary_of_nothing() -> None:
    from datetime import date

    from ai_engine.backtest.quick import summarise

    summary = summarise([], start=date(2026, 1, 1), end=date(2026, 12, 31))
    assert summary.trades == 0
    assert summary.average_r is None
    assert summary.by_month == []
