"""Measured odds: buckets, the parent fallback for thin cells, and the Wilson interval."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from ai_engine.analysis import odds
from ai_engine.analysis.decision_policy import decide
from ai_engine.cli import main
from ai_engine.errors import ConfigurationError
from ai_engine.pipeline.config import EngineConfig, _load_odds
from ai_engine.schemas.analysis import HistoricalContextItem
from tests.test_decision_policy import healthy, plan


def row(score: int, turnover: float, entry: str, r: float, **extra: str) -> dict[str, str]:
    values = {
        "rule_set": "expert",
        "vetoed": "False",
        "setup_score": str(score),
        "turnover": str(turnover),
        "entry_type": entry,
        "r_net": str(r),
        "signal_date": "2024-03-01",
    }
    values.update(extra)
    return values


def test_buckets_count_only_the_expert_rules_taken_buys() -> None:
    rows = [
        row(85, 3e6, "pullback", 1.5),
        row(85, 3e6, "pullback", -1.0),
        row(85, 3e6, "pullback", 2.0, vetoed="True"),
        row(85, 3e6, "pullback", 2.0, rule_set="baseline"),
        row(85, 3e6, "pullback", 2.0, rule_set="expert:score80"),
    ]
    table = odds.build(rows)
    cell = table["buckets"]["80-89|<5M|pullback"]
    assert cell["trades"] == 2
    assert cell["win_rate"] == 0.5
    assert cell["avg_r"] == 0.25
    assert table["buckets"]["all"]["trades"] == 2


def test_a_thin_bucket_falls_back_to_its_parent() -> None:
    rows = [row(85, 3e6, "pullback", 1.0) for _ in range(5)]
    rows += [row(85, 30e6, "pullback", -1.0) for _ in range(40)]
    table = odds.build(rows)

    found = odds.lookup(table, 86, 2e6, "pullback")
    assert found is not None
    assert found.key == "80-89|pullback", "5 trades in the exact cell is too few to quote"
    assert found.trades == 45

    exact = odds.lookup(table, 82, 50e6, "pullback")
    assert exact is not None
    assert exact.key == "80-89|20M+|pullback"
    assert exact.win_rate == 0.0


def test_no_table_or_no_qualifying_bucket_gives_no_odds() -> None:
    assert odds.lookup(None, 80, 1e6, "pullback") is None
    assert odds.lookup(odds.build([row(80, 1e6, "pullback", 1.0)]), 80, 1e6, "pullback") is None


def test_wilson_interval_contains_the_rate_and_narrows_with_sample() -> None:
    low, high = odds.wilson(48, 100)
    assert low < 0.48 < high
    wide = odds.wilson(5, 10)
    narrow = odds.wilson(500, 1000)
    assert (wide[1] - wide[0]) > (narrow[1] - narrow[0])


@pytest.mark.parametrize(
    ("score", "band"),
    [(None, "unscored"), (55, "<60"), (60, "60-69"), (79, "70-79"), (80, "80-89"), (95, "90+")],
)
def test_score_bands(score: int | None, band: str) -> None:
    assert odds.score_band(score) == band


def test_the_sentence_names_the_bucket_range_and_sample() -> None:
    table = odds.build(
        [row(85, 3e6, "pullback", 1.0) for _ in range(30)]
        + [row(85, 3e6, "pullback", -1.0) for _ in range(30)]
    )
    found = odds.lookup(table, 85, 3e6, "pullback")
    assert found is not None
    text = odds.sentence(found, table)
    assert "won 50% of the time" in text
    assert "60 backtest trades" in text
    assert "under NPR 5M a day" in text


def even_table() -> dict[str, object]:
    return odds.build(
        [row(85, 3e6, "breakout", 1.0) for _ in range(30)]
        + [row(85, 3e6, "breakout", -1.0) for _ in range(30)]
    )


def test_attach_gives_long_plans_their_bucket_and_your_live_record() -> None:
    live = HistoricalContextItem(
        key="live_record_80-89",
        text="Your live record for setups scoring 80-89: 15 of 30 won (50%), averaging +0.25R.",
        value=50.0,
        unit="percent",
        sample_size=30,
    )
    other = HistoricalContextItem(key="live_record_70-79", text="other band", value=10.0, sample_size=40)
    plans = [plan(), plan(direction="short")]

    out = odds.attach(plans, even_table(), score=85, turnover=3e6, history=[other, live])

    measured = out[0].measured_odds
    assert measured is not None
    assert measured.key == "80-89|<5M|breakout"
    assert measured.win_rate == 0.5
    assert measured.period == "2024"
    assert "60 backtest trades (2024)" in measured.text
    assert measured.live is not None
    assert (measured.live.win_rate, measured.live.trades) == (0.5, 30)
    assert out[1].measured_odds is None  # the table holds long trades only


def test_attach_without_a_table_or_a_bucket_leaves_plans_alone() -> None:
    plans = [plan()]
    assert odds.attach(plans, None, score=85, turnover=3e6, history=[]) is plans
    out = odds.attach(plans, even_table(), score=85, turnover=3e6, history=[])
    assert out[0].measured_odds is not None
    assert out[0].measured_odds.live is None
    # The table only knows breakouts, so a pullback still gets the band's parent bucket.
    pullback = odds.attach([plan(entry_type="pullback")], even_table(), score=85, turnover=3e6, history=[])
    assert pullback[0].measured_odds is not None
    assert pullback[0].measured_odds.key == "80-89"


def test_period_spans_the_table_years() -> None:
    assert odds.period({"from": "2021-01-03", "to": "2026-11-06"}) == "2021 to 2026"
    assert odds.period({}) == "the backtest"


def test_a_buy_quotes_its_measured_odds(engine_config: EngineConfig) -> None:
    [with_odds] = odds.attach([plan(trigger_met=True)], even_table(), score=85, turnover=3e6, history=[])
    decision = decide(healthy(plans=[with_odds]), engine_config.scoring)
    assert decision.rule_id == 6
    assert "Setups like this" in decision.rationale


def test_the_odds_command_writes_a_table(tmp_path: Path) -> None:
    trades = tmp_path / "trades.csv"
    header = "rule_set,vetoed,setup_score,turnover,entry_type,r_net,signal_date"
    lines = [header, *("expert,False,85,3000000,pullback,1.0,2024-03-01" for _ in range(3))]
    trades.write_text("\n".join(lines) + "\n", encoding="utf-8")
    out = tmp_path / "setup_odds.json"

    assert main(["odds", "--trades", str(trades), "--out", str(out)]) == 0
    table = json.loads(out.read_text(encoding="utf-8"))
    assert table["buckets"]["all"]["trades"] == 3


def test_the_odds_table_is_optional_but_must_be_valid(tmp_path: Path) -> None:
    assert _load_odds(tmp_path / "missing.json") is None
    bad = tmp_path / "bad.json"
    bad.write_text("[]", encoding="utf-8")
    with pytest.raises(ConfigurationError):
        _load_odds(bad)
    broken = tmp_path / "broken.json"
    broken.write_text("{", encoding="utf-8")
    with pytest.raises(ConfigurationError):
        _load_odds(broken)
