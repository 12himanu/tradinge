"""The backtest's fill model (P7-12): no look-ahead, close-based stop, T+2 settlement, costs."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import cast

import pytest

from ai_engine.backtest import replay
from ai_engine.backtest.simulate import Costs, simulate
from ai_engine.pipeline.config import EngineConfig
from ai_engine.schemas.analysis import Bar, TradePlan

NO_COSTS = Costs(buy_pct=0, sell_pct=0, gains_tax_pct=0)


def bars(*rows: tuple[float, float, float, float]) -> list[Bar]:
    start = datetime(2026, 1, 1, tzinfo=UTC)
    return [
        Bar(date=start + timedelta(days=i), open=o, high=h, low=lo, close=c)
        for i, (o, h, lo, c) in enumerate(rows)
    ]


def test_fills_at_the_next_open_not_the_signal_close() -> None:
    series = bars((100, 101, 99, 100), (102, 103, 101, 102), (102, 103, 101, 102), (102, 112, 101, 111))
    fill = simulate(series, 0, stop=95, target=110, horizon=10, costs=NO_COSTS)
    assert fill is not None
    assert (fill.entry_index, fill.entry_price) == (1, 102)
    assert (fill.reason, fill.exit_price) == ("target", 110)
    assert fill.r_net == pytest.approx(8 / 7, abs=1e-3)


def test_a_gap_down_through_the_stop_is_never_traded() -> None:
    series = bars((100, 101, 99, 100), (94, 95, 93, 94))
    assert simulate(series, 0, stop=95, target=110, horizon=10, costs=NO_COSTS) is None


def test_t_plus_two_a_stop_close_on_day_one_exits_at_the_first_sellable_open() -> None:
    # Bought at 100 on day 1; it closes below the stop that day, but the shares only arrive on
    # day 3, so the exit is day 3's open (92), worse than the stop (95).
    series = bars((100, 101, 99, 100), (100, 100, 90, 91), (91, 93, 90, 92), (92, 94, 91, 93))
    fill = simulate(series, 0, stop=95, target=120, horizon=10, costs=NO_COSTS)
    assert fill is not None
    assert (fill.exit_index, fill.reason, fill.exit_price) == (3, "stop", 92)
    assert fill.r_net == pytest.approx(-8 / 5)


def test_an_intraday_dip_that_closes_above_the_stop_is_not_an_exit() -> None:
    series = bars(
        (100, 101, 99, 100), (100, 101, 99, 100), (100, 101, 99, 100), (100, 101, 90, 99), (99, 111, 98, 110)
    )
    fill = simulate(series, 0, stop=95, target=110, horizon=10, costs=NO_COSTS)
    assert fill is not None
    assert (fill.reason, fill.exit_index) == ("target", 4)


def test_a_close_below_the_stop_is_sold_at_the_next_open() -> None:
    series = bars(
        (100, 101, 99, 100), (100, 101, 99, 100), (100, 101, 99, 100), (100, 101, 93, 94), (93, 95, 92, 94)
    )
    fill = simulate(series, 0, stop=95, target=110, horizon=10, costs=NO_COSTS)
    assert fill is not None
    assert (fill.reason, fill.exit_index, fill.exit_price) == ("stop", 4, 93)


def test_a_target_touched_before_the_shares_arrive_is_missed() -> None:
    series = bars((100, 101, 99, 100), (100, 112, 99, 101), (101, 102, 100, 101), *[(101, 102, 100, 101)] * 3)
    fill = simulate(series, 0, stop=95, target=110, horizon=5, costs=NO_COSTS)
    assert fill is not None
    assert fill.reason == "time"


def test_time_exit_at_the_close_of_the_last_session() -> None:
    series = bars(*[(100, 101, 99, 100)] * 2, *[(100, 102, 99, 101)] * 5)
    fill = simulate(series, 0, stop=95, target=120, horizon=4, costs=NO_COSTS)
    assert fill is not None
    assert (fill.reason, fill.exit_index, fill.exit_price) == ("time", 4, 101)


def test_costs_and_gains_tax_come_off_a_winner() -> None:
    series = bars((100, 101, 99, 100), (100, 101, 99, 100), (100, 101, 99, 100), (100, 111, 99, 110))
    fill = simulate(series, 0, stop=95, target=110, horizon=10, costs=Costs(0.4, 0.4, 7.5))
    assert fill is not None
    gross = 110 - 100 - 0.4 - 0.44
    assert fill.return_pct == pytest.approx(gross * 0.925, abs=1e-3)


def test_baseline_switches_every_expert_rule_off(engine_config: EngineConfig) -> None:
    base = replay.baseline_config(engine_config)
    assert base.style("swing").min_stop_atr == 0
    assert base.scoring.decision.block_buy_in_downtrend is False
    assert engine_config.style("swing").min_stop_atr > 0


def test_each_ablation_switches_on_exactly_one_expert_change(engine_config: EngineConfig) -> None:
    floor = replay.floor_only_config(engine_config)
    assert floor.style("swing").min_stop_atr == engine_config.style("swing").min_stop_atr
    assert floor.scoring.decision.overbought_rsi == 100
    assert floor.scoring.decision.block_buy_in_downtrend is False

    chase = replay.rule10_only_config(engine_config)
    assert chase.style("swing").min_stop_atr == 0
    assert chase.scoring.decision.overbought_rsi == engine_config.scoring.decision.overbought_rsi
    assert chase.scoring.decision.max_extension_atr == engine_config.scoring.decision.max_extension_atr
    assert chase.scoring.decision.block_buy_in_downtrend is False

    names = [name for name, _ in replay.rule_sets(engine_config, ablations=True)]
    assert names == ["baseline", "floor_only", "rule10_only", "expert"]
    assert [name for name, _ in replay.rule_sets(engine_config, ablations=False)] == ["baseline", "expert"]


@pytest.mark.parametrize(
    ("entry_type", "score", "no_market", "score80", "both"),
    [
        ("pullback", 85, True, True, True),
        ("market", 85, False, True, False),
        ("pullback", 79, True, False, False),
        ("breakout", None, True, False, False),
    ],
)
def test_entry_filters(
    entry_type: str, score: int | None, no_market: bool, score80: bool, both: bool
) -> None:
    plan = cast(TradePlan, SimpleNamespace(entry_type=entry_type))
    by_name = {entry.name: entry.admits(plan, score) for entry in replay.EXPERT_FILTERS}
    assert by_name == {"no_market": no_market, "score80": score80, "score80_no_market": both}
    assert replay.ALL_ENTRIES.admits(plan, score)


def test_stats_measure_drawdown_in_order_of_exit(engine_config: EngineConfig) -> None:
    def trade(day: str, r: float) -> replay.Trade:
        return replay.Trade("expert", "X", day, day, day, "breakout", 6, False, 70, 1, 1, 1, 1, "stop", r, r)

    result = replay.stats([trade("2026-01-03", -1), trade("2026-01-01", 2), trade("2026-01-02", -1.5)])
    assert result is not None
    assert result.trades == 3
    assert result.total_r == pytest.approx(-0.5)
    assert result.max_drawdown_r == pytest.approx(2.5)


def test_slippage_grows_with_the_order_share_of_daily_turnover() -> None:
    costs = Costs(buy_pct=0, sell_pct=0, gains_tax_pct=0, slippage_base_pct=0.1, slippage_impact_pct=0.5)
    assert costs.slippage_pct(None) == pytest.approx(0.1)
    assert costs.slippage_pct(0.01) == pytest.approx(0.15)
    assert costs.slippage_pct(0.25) == pytest.approx(0.35)
    assert costs.slippage_pct(0.25) > costs.slippage_pct(0.04)


def test_slippage_makes_a_stopped_trade_cost_more_than_one_r() -> None:
    series = bars(
        (100, 101, 99, 100), (100, 101, 99, 100), (100, 100, 94, 94), (94, 95, 93, 94), (94, 95, 93, 94)
    )
    clean = simulate(series, 0, stop=95, target=110, horizon=10, costs=NO_COSTS)
    slipped = simulate(series, 0, stop=95, target=110, horizon=10, costs=NO_COSTS, slippage_pct=1.0)
    assert clean is not None
    assert slipped is not None
    assert slipped.r_net < clean.r_net
