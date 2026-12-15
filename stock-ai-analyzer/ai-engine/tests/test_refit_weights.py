"""The weight refit (P6-13): it finds a real signal and never trains on the year it tests."""

from __future__ import annotations

import csv
import json
from pathlib import Path

import numpy as np

from scripts import refit_weights as refit


def synthetic(path: Path, *, years: range, per_year: int = 400, seed: int = 3) -> None:
    """Trades where `good` predicts a win and `noise` does not."""
    rng = np.random.default_rng(seed)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(
            [
                "rule_set",
                "symbol",
                "signal_date",
                "entry_type",
                "r_net",
                "turnover",
                "rs_60",
                "sector_band",
                "factors",
            ]
        )
        for year in years:
            for i in range(per_year):
                good, noise = rng.uniform(-1, 1), rng.uniform(-1, 1)
                win = rng.random() < 1 / (1 + np.exp(-2.5 * good))
                writer.writerow(
                    [
                        "expert",
                        f"S{i % 50}",
                        f"{year}-{1 + i % 12:02d}-{1 + i % 28:02d}",
                        "pullback",
                        1.5 if win else -1.0,
                        5e6,
                        "",
                        "",
                        json.dumps({"good": good, "noise": noise}),
                    ]
                )


def test_rows_are_deduplicated_and_filter_books_dropped(tmp_path: Path) -> None:
    path = tmp_path / "t.csv"
    factors = json.dumps({"good": 0.5})
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["rule_set", "symbol", "signal_date", "entry_type", "r_net", "factors"])
        writer.writerow(["baseline", "A", "2024-01-02", "pullback", "1.0", factors])
        writer.writerow(["expert", "A", "2024-01-02", "pullback", "1.0", factors])  # same setup
        writer.writerow(["expert:score80", "A", "2024-01-03", "pullback", "1.0", factors])  # filter book
        writer.writerow(["expert", "B", "2024-01-02", "breakout", "-1.0", factors])
    assert len(refit.load(path)) == 2


def test_the_refit_finds_the_factor_that_predicts_and_ignores_noise(tmp_path: Path) -> None:
    path = tmp_path / "t.csv"
    synthetic(path, years=range(2019, 2025))
    rows = refit.load(path)
    keys = ["good", "noise"]
    y = np.array([row.r_net > 0 for row in rows], dtype=np.float64)
    beta = refit.fit_logistic(refit.matrix(rows, keys, candidates=False), y)
    assert beta[1] > 1.5
    assert abs(beta[2]) < 0.4

    proposed = refit.proposal(beta, keys, {"good": 0.5, "noise": 0.5})
    assert proposed["good"] > proposed["noise"]
    assert sum(proposed.values()) == 1.0


def test_walk_forward_tests_only_later_years_and_beats_bad_weights(tmp_path: Path) -> None:
    path = tmp_path / "t.csv"
    synthetic(path, years=range(2019, 2025))
    rows = refit.load(path)
    # Current weights that trust the noise: the refit should do better out of sample.
    results = refit.walk_forward(rows, {"good": 0.0, "noise": 1.0}, ["good", "noise"], first_test=2022)
    assert [res.year for res in results] == [2022, 2023, 2024]
    for res in results:
        assert res.n == 400
        assert res.brier["refit"] < res.brier["current weights"]
        top, bottom = res.top["refit"]
        assert top > bottom

    text = refit.report(rows, results, ["good", "noise"], {"good": 0.0, "noise": 1.0})
    assert "Proposed `scoring.yaml` weights (not applied)" in text
