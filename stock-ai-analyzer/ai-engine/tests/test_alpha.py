"""The alpha portfolio: ten shares, a 3-month term, a weekly review (Phase 7.9)."""

from __future__ import annotations

import json
from collections import Counter
from dataclasses import replace
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from ai_engine.analysis import alpha as a
from ai_engine.analysis import quant as q
from ai_engine.schemas.alpha import AlphaHolding, AlphaRequest
from tests.conftest import signed_headers
from tests.test_quant import _market


@pytest.fixture(scope="module")
def model() -> q.Model:
    p = q.panel(_market(stocks=200, sessions=520))
    return q.fit(p, a.MODEL_HORIZON, q.rank_signals(p))


@pytest.fixture(scope="module")
def last(model: q.Model) -> tuple[int, a.Ranking]:
    t = model.p.close.shape[0] - 1
    rk = a.ranking(model, t)
    assert rk is not None
    return t, rk


def held_at(model: q.Model, t: int, j: int, *, weeks: float, entry_ratio: float = 1.0) -> a.Held:
    """A position in share j opened `weeks` ago at `entry_ratio` x today's close, never higher."""
    price = float(model.p.close[t, j]) * entry_ratio
    return a.Held(j=j, t0=t - int(weeks * a.STEP), entry=price, peak=price)


def test_a_cold_start_fills_every_slot_from_the_top_with_at_most_three_per_sector(
    model: q.Model, last: tuple[int, a.Ranking]
) -> None:
    t, rk = last
    d = a.decide(model, t, [], rk)

    assert len(d.entries) == 10
    assert len(set(d.entries)) == 10
    assert all(rk.pct[j] >= 90 for j in d.entries)
    assert max(Counter(model.p.sectors[j] for j in d.entries).values()) <= 3
    # Best first: anything skipped for the sector cap ranks above a later entry.
    assert d.entries[0] == rk.order[0]


def test_stops_trail_and_rank_decay(model: q.Model, last: tuple[int, a.Ranking]) -> None:
    t, rk = last
    top, bottom = rk.order[0], rk.order[-1]

    stop = held_at(model, t, top, weeks=2, entry_ratio=1 / 0.84)  # 16% under entry
    assert [c for _, c, _ in a.decide(model, t, [stop], rk).exits] == ["stop"]

    trail = held_at(model, t, top, weeks=6, entry_ratio=0.5)
    trail.peak = float(model.p.close[t, top]) / 0.79  # 21% under the high, still above entry
    trail.t0 = t  # the high stands, whatever the bars say
    assert [c for _, c, _ in a.decide(model, t, [trail], rk).exits] == ["trail"]

    young = held_at(model, t, bottom, weeks=2)
    assert a.decide(model, t, [young], rk).exits == []  # decay waits four weeks
    old = held_at(model, t, bottom, weeks=5)
    assert [c for _, c, _ in a.decide(model, t, [old], rk).exits] == ["decay"]


def test_a_term_ends_only_when_the_share_is_no_longer_a_top_pick(
    model: q.Model, last: tuple[int, a.Ranking]
) -> None:
    t, rk = last
    best = rk.order[0]
    middling = next(j for j in rk.order if 40 <= rk.pct[j] < 70)

    assert a.decide(model, t, [held_at(model, t, best, weeks=13)], rk).exits == []
    assert [c for _, c, _ in a.decide(model, t, [held_at(model, t, middling, weeks=13)], rk).exits] == [
        "term"
    ]


def test_soft_exits_are_capped_at_three_a_week_but_stops_are_not(
    model: q.Model, last: tuple[int, a.Ranking]
) -> None:
    t, rk = last
    weak = [j for j in rk.order if rk.pct[j] < 30][:5]
    held = [held_at(model, t, j, weeks=6) for j in weak]
    assert len(a.decide(model, t, held, rk).exits) == 3

    stopped = [held_at(model, t, j, weeks=6, entry_ratio=1 / 0.8) for j in weak]
    assert len(a.decide(model, t, stopped, rk).exits) == 5


def test_a_full_portfolio_names_the_next_in_line(model: q.Model, last: tuple[int, a.Ranking]) -> None:
    t, rk = last
    first = a.decide(model, t, [], rk)
    held = [held_at(model, t, j, weeks=1) for j in first.entries]
    again = a.decide(model, t, held, rk)

    assert again.exits == []
    assert again.entries == []
    assert again.skipped
    assert all(j not in first.entries for j in again.skipped)


def test_net_return_charges_commission_both_ways_and_tax_only_on_a_gain() -> None:
    assert a.net_return(100, 100) == pytest.approx(0.996 / 1.004 - 1)  # a loss: no tax
    proceeds = 120 * 0.996 / 100.4
    # The tax is the rate in force on the sale date: 7.5% short term before the 2026 budget,
    # 5% from 2026-09-22 (config/gains_tax.yaml).
    before = a.net_return(100, 120, sold_on=date(2026, 1, 5))
    assert before == pytest.approx(proceeds - (proceeds - 1) * 0.075 - 1)
    after = a.net_return(100, 120, sold_on=date(2026, 10, 5))
    assert after == pytest.approx(proceeds - (proceeds - 1) * 0.05 - 1)
    assert a.net_return(100, 80) == pytest.approx(80 * 0.996 / 100.4 - 1)


def test_the_backtest_replays_the_same_rules_with_a_robustness_grid(model: q.Model) -> None:
    bt = a.backtest(model)
    assert bt is not None
    assert bt.trades > 0
    assert bt.weeks > 20
    assert bt.gross_cagr_pct >= bt.cagr_pct  # costs only ever take away
    assert sum(bt.exits.values()) == bt.trades
    assert set(bt.exits) <= set(a.EXIT_WHY)
    assert bt.equity[0].portfolio == pytest.approx(100.0, abs=1.0)
    assert {(r.term_weeks, r.stops) for r in a.robustness(model)} == {
        (8, True),
        (8, False),
        (13, True),
        (13, False),
        (26, True),
        (26, False),
    }


def test_a_live_review_keeps_sells_and_buys_and_scores_the_week() -> None:
    stocks = _market(stocks=200, sessions=520)
    week_ago = [
        s.model_copy(
            update={
                "dates": s.dates[:-5],
                "open": s.open[:-5],
                "close": s.close[:-5],
                "volume": s.volume[:-5],
            }
        )
        for s in stocks
    ]
    first = a.review(AlphaRequest(stocks=week_ago, with_backtest=False))
    assert len(first.entries) == 10
    assert len(first.holdings) == 10
    assert first.week is None
    assert first.backtest is None
    assert all(h.status == "new" for h in first.holdings)

    holdings = [
        AlphaHolding(symbol=h.symbol, opened_on=h.opened_on, entry_price=h.entry_price)
        for h in first.holdings
    ]
    # One position bought far higher (it is now 30% under): the stop must sell it.
    holdings[0] = holdings[0].model_copy(update={"entry_price": holdings[0].entry_price / 0.7})
    # One share that is no longer in the data.
    holdings.append(AlphaHolding(symbol="GONE", opened_on=first.as_of, entry_price=50))
    second = a.review(
        AlphaRequest(stocks=stocks, holdings=holdings, previous_review=first.as_of, with_backtest=False)
    )

    codes = {x.symbol: x.code for x in second.exits}
    assert codes[holdings[0].symbol] == "stop"
    assert codes["GONE"] == "delisted"
    assert second.week is not None
    assert len(second.holdings) <= 10
    assert holdings[0].symbol not in {h.symbol for h in second.holdings}
    assert second.next_review_on == second.as_of + timedelta(days=7)
    kept = [h for h in second.holdings if h.status != "new"]
    assert all(h.term_ends_on == h.opened_on + timedelta(weeks=13) for h in kept)


def test_rules_without_stops_never_exit_on_price() -> None:
    p = q.panel(_market(stocks=200, sessions=520))
    m = q.fit(p, a.MODEL_HORIZON, q.rank_signals(p))
    t = p.close.shape[0] - 1
    rk = a.ranking(m, t)
    assert rk is not None
    loose = replace(a.RULES, stop=None, trail=None)
    h = held_at(m, t, rk.order[0], weeks=2, entry_ratio=2.0)
    assert a.decide(m, t, [h], rk, loose).exits == []


def test_the_endpoint_is_signed_and_answers(client: TestClient) -> None:
    body = (
        AlphaRequest(stocks=_market(stocks=200, sessions=400), with_backtest=False).model_dump_json().encode()
    )
    assert (
        client.post(
            "/v1/alpha-portfolio", content=body, headers={"Content-Type": "application/json"}
        ).status_code
        == 401
    )
    response = client.post(
        "/v1/alpha-portfolio",
        content=body,
        headers={**signed_headers(body), "Content-Type": "application/json"},
    )
    assert response.status_code == 200
    data = json.loads(response.content)
    assert data["slots"] == 10
    assert len(data["entries"]) == 10
