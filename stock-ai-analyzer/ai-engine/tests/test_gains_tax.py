"""Capital gains tax by sale date and holding period (P10-01, P10-02)."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import pytest

from ai_engine.backtest.simulate import Costs, gains_tax_schedule, net_profit, simulate
from ai_engine.schemas.analysis import Bar

SCHEDULE = gains_tax_schedule()


@pytest.mark.parametrize(
    ("sold_on", "short", "long"),
    [
        (date(2019, 3, 1), 7.5, 5.0),
        (date(2026, 5, 29), 7.5, 5.0),  # budget speech day: old rates still apply
        (date(2026, 5, 30), 10.0, 7.5),  # FY 2083/84 budget rates
        (date(2026, 9, 21), 10.0, 7.5),
        (date(2026, 9, 22), 5.0, 3.75),  # Nepal Gazette
        (date(2027, 6, 1), 5.0, 3.75),
    ],
)
def test_rate_follows_the_sale_date(sold_on: date, short: float, long: float) -> None:
    assert SCHEDULE.rate_pct(sold_on, held_days=30) == short
    assert SCHEDULE.rate_pct(sold_on, held_days=400) == long


def test_long_term_means_more_than_365_days() -> None:
    day = date(2026, 10, 1)
    assert SCHEDULE.rate_pct(day, held_days=365) == 5.0
    assert SCHEDULE.rate_pct(day, held_days=366) == 3.75


def test_unknown_holding_is_short_term_and_unknown_date_is_today() -> None:
    assert SCHEDULE.rate_pct(date(2026, 10, 1)) == 5.0
    assert SCHEDULE.rate_pct() == SCHEDULE.rate_pct(date.today())


def test_datetime_sale_uses_its_calendar_day() -> None:
    assert SCHEDULE.rate_pct(datetime(2026, 9, 22, tzinfo=UTC)) == 5.0


def test_a_fixed_rate_overrides_the_schedule() -> None:
    assert Costs(gains_tax_pct=0.0).tax_pct(date(2026, 10, 1)) == 0.0
    assert Costs().tax_pct(date(2026, 10, 1)) == 5.0


def test_net_profit_taxes_only_a_gain_at_the_dated_rate() -> None:
    costs = Costs(buy_pct=0.0, sell_pct=0.0)
    assert net_profit(100, 120, costs, sold_on=date(2026, 1, 5)) == pytest.approx(20 * 0.925)
    assert net_profit(100, 120, costs, sold_on=date(2026, 7, 1)) == pytest.approx(20 * 0.90)
    assert net_profit(100, 120, costs, sold_on=date(2026, 10, 5)) == pytest.approx(20 * 0.95)
    assert net_profit(100, 80, costs, sold_on=date(2026, 10, 5)) == pytest.approx(-20)


def _bars(start: date, closes: list[float]) -> list[Bar]:
    return [
        Bar(
            date=datetime(start.year, start.month, start.day, tzinfo=UTC) + timedelta(days=i),
            open=c,
            high=c,
            low=c,
            close=c,
            volume=1000,
        )
        for i, c in enumerate(closes)
    ]


def test_simulate_charges_the_tax_in_force_when_the_trade_is_sold() -> None:
    closes = [100.0, 100.0, 100.0, 100.0, 120.0, 120.0]
    costs = Costs(buy_pct=0.0, sell_pct=0.0)

    def fill_return(start: date) -> float:
        fill = simulate(_bars(start, closes), 0, stop=90, target=200, horizon=5, costs=costs)
        assert fill is not None
        return fill.return_pct

    assert fill_return(date(2025, 3, 3)) == pytest.approx(20 * 0.925)  # sold under 7.5%
    assert fill_return(date(2026, 10, 5)) == pytest.approx(20 * 0.95)  # sold under 5%
