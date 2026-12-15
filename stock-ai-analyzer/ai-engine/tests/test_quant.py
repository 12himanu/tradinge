"""The Simons-style quant model and the investor-style screens (Phase 7.8)."""

from __future__ import annotations

import math
from datetime import date, timedelta

import numpy as np
import pytest

from ai_engine.analysis import quant as q
from ai_engine.analysis import styles
from ai_engine.backtest.simulate import Costs
from ai_engine.schemas.quant import QuantRequest, QuantStock
from ai_engine.schemas.styles import Fundamentals


def _days(n: int) -> list[date]:
    out: list[date] = []
    d = date(2022, 1, 3)
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d)
        d += timedelta(days=1)
    return out


def _market(stocks: int = 40, sessions: int = 520, seed: int = 7) -> list[QuantStock]:
    """Shares whose drift persists (each has its own trend), so momentum carries a planted edge."""
    rng = np.random.default_rng(seed)
    days = _days(sessions)
    out = []
    for j in range(stocks):
        drift = (j - stocks / 2) / stocks * 0.004
        rets = drift + rng.normal(0, 0.015, sessions)
        close = 100 * np.cumprod(1 + rets)
        open_ = close / (1 + rng.normal(0, 0.003, sessions))
        out.append(
            QuantStock(
                symbol=f"S{j:02d}",
                sector=f"Sector {j % 4}",
                dates=days,
                open=[float(v) for v in open_],
                close=[float(v) for v in close],
                volume=[50_000.0] * sessions,
                fundamentals=Fundamentals(
                    eps=20.0 + j, book_value=120.0, market_cap=(j + 1) * 1e9, cash_dividend_pct=5.0
                ),
            )
        )
    return out


def test_panel_aligns_calendars_and_carries_the_close_forward() -> None:
    a = QuantStock(
        symbol="A", dates=[date(2024, 1, 1), date(2024, 1, 3)], open=[10, 12], close=[11, 13], volume=[1, 1]
    )
    b = QuantStock(symbol="B", dates=[date(2024, 1, 2)], open=[5], close=[6], volume=[1])
    p = q.panel([a, b])

    assert p.dates == [date(2024, 1, 1), date(2024, 1, 2), date(2024, 1, 3)]
    assert p.close[1, 0] == 11  # carried over the day A did not trade
    assert math.isnan(p.open[1, 0])  # but nothing can be bought or sold on it
    assert not p.traded[1, 0]
    assert math.isnan(p.close[0, 1])  # before B's first trade


def test_forward_return_is_next_open_to_the_close_h_sessions_later() -> None:
    s = QuantStock(
        symbol="A", dates=_days(5), open=[10, 20, 30, 40, 50], close=[11, 21, 31, 41, 51], volume=[1] * 5
    )
    fwd = q.forward(q.panel([s]), horizon=2)

    assert fwd[0, 0] == pytest.approx(31 / 20 - 1)
    assert math.isnan(fwd[3, 0])  # runs past the data


def test_weights_use_only_returns_already_known() -> None:
    m = q.fit(q.panel(_market()), horizon=10)
    t = m.p.close.shape[0] - 30
    before = q.weights_at(m, t)
    # Rewrite every IC whose forward return was not closed by t: the weights must not move.
    m.ic[t - m.horizon + 1 :] = 0.9
    after = q.weights_at(m, t)

    assert before is not None
    assert after is not None
    assert np.allclose(before, after)


def test_a_round_trip_at_the_same_price_costs_both_commissions_and_no_tax() -> None:
    s = QuantStock(symbol="A", dates=_days(3), open=[100, 100, 100], close=[100, 100, 100], volume=[1] * 3)
    p = q.panel([s])
    book = q._Book(costs=Costs(), top_n=1)
    book.rebalance(p, 1, [0])
    book.rebalance(p, 2, [])

    assert book.shares == {}
    assert book.cash == pytest.approx(100 / 1.004 * 0.996)


def test_tax_is_taken_on_a_winning_sale() -> None:
    s = QuantStock(symbol="A", dates=_days(3), open=[100, 100, 200], close=[100, 100, 200], volume=[1] * 3)
    p = q.panel([s])
    book = q._Book(costs=Costs(buy_pct=0, sell_pct=0, gains_tax_pct=7.5), top_n=1)
    book.rebalance(p, 1, [0])
    book.rebalance(p, 2, [])

    assert book.cash == pytest.approx(200 - 100 * 0.075)


def test_the_model_finds_a_planted_edge_and_backtests_it_walk_forward() -> None:
    result = q.build_quant(QuantRequest(stocks=_market()), with_robustness=False)
    bt = result.backtest

    assert bt is not None
    assert bt.composite_ic > 0
    assert bt.decile_returns_pct[-1] > bt.decile_returns_pct[0]
    gross = next(v for v in bt.variants if v.key == "gross")
    model = next(v for v in bt.variants if v.key == "model")
    assert gross.total_return_pct > model.total_return_pct  # costs are paid
    assert {v.key for v in bt.variants} == {"model", "gross", "filtered", "benchmark"}
    assert len(result.picks) == q.TOP_N
    assert all(0 <= v <= 100 for v in result.scores.values())
    momentum = next(f for f in result.factors if f.key == "momentum_60")
    assert momentum.verdict == "Works on NEPSE"


def test_thin_shares_are_not_ranked() -> None:
    market = _market()
    thin = market[0].model_copy(update={"symbol": "THIN", "volume": [10.0] * len(market[0].dates)})
    result = q.build_quant(QuantRequest(stocks=[*market, thin]), with_robustness=False)

    assert "THIN" not in result.scores


def test_strategies_carry_every_style_with_rule_checks() -> None:
    result = q.build_strategies(QuantRequest(stocks=_market()))

    assert [s.key for s in result.styles.styles] == ["buffett", "graham", "templeton", "simons", "momentum"]
    assert result.quant.backtest is not None
    assert len(result.quant.backtest.robustness) == len(q.GRID_HORIZONS) * len(q.GRID_SIZES)
    buffett = result.styles.styles[0]
    roe = next(c for c in buffett.fits[0].checks if c.key == "roe")
    assert roe.passed is not None
    assert len(result.styles.rows) == 40


def _snap(**kw: object) -> styles.Snapshot:
    base: dict[str, object] = {
        "symbol": "X",
        "name": None,
        "sector": "Banks",
        "close": 300.0,
        "tradeable": True,
        "f": Fundamentals(eps=30.0, book_value=200.0, market_cap=20e9, cash_dividend_pct=10.0),
        "sma50": None,
        "sma150": None,
        "sma200": None,
        "sma200_before": None,
        "high_250": 600.0,
        "low_250": 280.0,
        "calm_pct": 60.0,
        "strength_pct": 50.0,
        "quant_pct": None,
        "sector_pe": 15.0,
        "sector_pb": 2.0,
    }
    base.update(kw)
    return styles.Snapshot(**base)  # type: ignore[arg-type]


def test_graham_number_and_its_margin() -> None:
    s = _snap()
    check = styles._graham_number(s)

    assert s.graham_number == pytest.approx(math.sqrt(22.5 * 30 * 200))
    assert check.passed is True
    assert "below it" in check.value


def test_missing_book_value_is_unknown_not_a_fail() -> None:
    s = _snap(f=Fundamentals(eps=30.0))

    assert styles._roe(s).passed is None
    assert styles._graham_pb(s).passed is None


def test_templeton_wants_a_collapse_and_a_cheap_profitable_company() -> None:
    s = _snap()  # 50% below the high, 7% above the low, P/E 10 against a sector 15

    assert styles._beaten_down(s).passed is True
    assert styles._near_low(s).passed is True
    assert styles._cheap_vs_sector(s).passed is True
    assert styles._cash_dividend(s).value == "10% cash (3.3% yield)"
