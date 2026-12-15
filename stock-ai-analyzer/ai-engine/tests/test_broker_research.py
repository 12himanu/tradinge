"""P8-22 research script: the features and the month-by-month test, on hand-built data."""

from __future__ import annotations

import csv
from pathlib import Path

import pytest

from scripts import broker_research as br


def test_features_on_a_hand_built_window() -> None:
    quiet = {1: (10.0, 10.0)}
    # Broker 7 buys 100 net every day; brokers 1..6 sell it to them.
    accumulating = {7: (100.0, 0.0), **{b: (0.0, 100.0 / 6) for b in range(1, 7)}}
    days = [quiet, quiet, accumulating, accumulating, accumulating]

    f = br.features(days)
    assert f is not None
    # Today 7 did all the buying.
    assert f["conc5"] == pytest.approx(1.0)
    # Net 300 by the window's buyers over a 320-share window (300 + 2 × 10 quiet).
    assert f["acc5"] == pytest.approx(300 / 320)
    assert f["persist"] == 3.0


def test_features_need_a_full_window_and_trading_today() -> None:
    assert br.features([{1: (1.0, 1.0)}] * 4) is None
    assert br.features([{1: (1.0, 1.0)}] * 4 + [{}]) is None


def test_a_feature_that_sorts_returns_shows_a_positive_spread_every_month() -> None:
    rows = []
    for month in ("2026-06", "2026-07"):
        for day in range(1, 3):
            session = f"{month}-{day:02d}"
            for stock in range(br.MIN_CROSS):
                # The forward return rises with the feature, by construction.
                rows.append(
                    br.Row(stock, session, {"acc5": stock / 100, "conc5": 0.5, "persist": 1.0}, stock / 1000)
                )
    spreads, buckets = br.quintile_spreads(rows, "acc5")
    assert len(spreads) == 4
    assert all(s > 0 for s in spreads.values())
    assert [m for m, _, _ in br.monthly(spreads)] == ["2026-06", "2026-07"]
    assert sum(len(b) for b in buckets) == len(rows)


def test_thin_sessions_are_skipped_and_t_needs_two_months() -> None:
    rows = [
        br.Row(s, "2026-06-01", {"acc5": s, "conc5": 0, "persist": 0}, 0.0) for s in range(br.MIN_CROSS - 1)
    ]
    assert br.quintile_spreads(rows, "acc5")[0] == {}
    assert br.t_stat([0.01]) is None
    assert br.t_stat([0.01, 0.03]) == pytest.approx(2.0)


def test_end_to_end_from_csv(tmp_path: Path) -> None:
    sessions = [f"2026-06-{d:02d}" for d in range(1, 21)]
    flows = tmp_path / "flows.csv"
    bars = tmp_path / "bars.csv"
    with flows.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["stock_id", "session", "broker_no", "buy_quantity", "sell_quantity"])
        for stock in range(60):
            for s in sessions:
                w.writerow([stock, s, 1, 100, 0])
                w.writerow([stock, s, 2, 0, 100])
    with bars.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["stock_id", "session", "close", "volume"])
        for stock in range(60):
            for i, s in enumerate(sessions):
                w.writerow([stock, s, 100 + i, 100])

    rows = br.build_rows(br.read_flows(flows), br.read_bars(bars), sessions, horizon=10)
    # Sessions 5..10 have a full window behind them and 10 sessions ahead.
    assert len({r.session for r in rows}) == 6
    assert "P8-22 broker research" in br.report(rows, 10)


def test_no_verdict_from_a_few_months_however_strong() -> None:
    line, edge = br.verdict([0.03, 0.04])
    assert not edge
    assert "too few to judge" in line
    line, edge = br.verdict([0.02, 0.03, 0.025, 0.035])
    assert edge
    assert "EDGE" in line
    assert br.verdict([0.02, -0.03, 0.025, -0.035])[1] is False


def test_the_liquid_half_keeps_each_sessions_upper_turnover() -> None:
    rows = [br.Row(s, "2026-06-01", {}, 0.0, turnover=float(s)) for s in range(10)]
    rows += [br.Row(s, "2026-06-02", {}, 0.0, turnover=float(100 + s)) for s in range(4)]
    kept = br.liquid_half(rows)
    assert sorted(r.stock for r in kept if r.session == "2026-06-01") == [5, 6, 7, 8, 9]
    assert sorted(r.stock for r in kept if r.session == "2026-06-02") == [2, 3]
