"""Fit the setup score's factor weights on the backtest's labelled trades (P6-13).

The weights in `config/scoring.yaml` are documented priors. This script asks the data whether they
rank setups well, and what weights would rank them better, judged only on years the fit never saw:

    python scripts/refit_weights.py --trades trades.csv --out refit-report.md

`trades.csv` is the `--trades` output of `python -m ai_engine.cli backtest` (it records each
setup's factor values, turnover, relative strength and sector band). Nothing is changed: the report
ends with a proposed `scoring.yaml` block, and applying it is your decision (it bumps the engine
version, so old and new readings stay comparable).

Method
- One row per setup: baseline, expert and vetoed rows are merged and de-duplicated on
  (symbol, signal date, entry type), because a signal both rule sets took is one observation.
- Label: the trade made money after costs, slippage and tax (`r_net > 0`).
- Walk-forward: for each test year, fit on every earlier year only, then score that year.
- Models: the current weights (their weighted sum, calibrated to a probability on the training
  years), a refit of the same factors, and the refit plus candidate factors (turnover, strength
  against NEPSE, sector band). L2-regularised logistic regression by IRLS, in numpy.
- Judged by Brier score and by the average R of the top third of setups each model ranks highest.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import numpy.typing as npt
import yaml

FloatArray = npt.NDArray[np.float64]

ROOT = Path(__file__).resolve().parents[1]
CANDIDATES = ("turnover", "rs_60", "sector")


@dataclass(frozen=True, slots=True)
class Row:
    year: int
    month: str
    r_net: float
    factors: dict[str, float]
    turnover: float | None
    rs_60: float | None
    sector_band: str | None


def load(path: Path) -> list[Row]:
    seen: set[tuple[str, str, str]] = set()
    rows: list[Row] = []
    with path.open(encoding="utf-8", newline="") as handle:
        for raw in csv.DictReader(handle):
            if ":" in raw["rule_set"]:  # entry-filter books repeat trades already counted
                continue
            key = (raw["symbol"], raw["signal_date"], raw["entry_type"])
            if key in seen:
                continue
            seen.add(key)
            factors = json.loads(raw.get("factors") or "{}")
            if not factors:
                continue
            rows.append(
                Row(
                    year=int(raw["signal_date"][:4]),
                    month=raw["signal_date"][:7],
                    r_net=float(raw["r_net"]),
                    factors={k: float(v) for k, v in factors.items()},
                    turnover=_float(raw.get("turnover")),
                    rs_60=_float(raw.get("rs_60")),
                    sector_band=raw.get("sector_band") or None,
                )
            )
    return rows


def _float(value: str | None) -> float | None:
    if value is None or value == "":
        return None
    return float(value)


def candidate_values(row: Row) -> dict[str, float]:
    """Candidate factors on the same [-1, 1] scale as the rest. Missing data is neutral (0)."""
    turnover = 0.0
    if row.turnover and row.turnover > 0:
        # 1M -> +1, 100M -> -1: thinner shares have done better for this policy.
        turnover = max(-1.0, min(1.0, -(math.log10(row.turnover) - 7.0)))
    rs = 0.0 if row.rs_60 is None else max(-1.0, min(1.0, row.rs_60 / 10.0))
    sector = {"leading": 1.0, "lagging": -1.0}.get(row.sector_band or "", 0.0)
    return {"turnover": turnover, "rs_60": rs, "sector": sector}


def matrix(rows: list[Row], keys: list[str], *, candidates: bool) -> FloatArray:
    columns = [[row.factors.get(key, 0.0) for key in keys] for row in rows]
    if candidates:
        for column, row in zip(columns, rows, strict=True):
            extra = candidate_values(row)
            column.extend(extra[name] for name in CANDIDATES)
    return np.asarray(columns, dtype=np.float64)


def fit_logistic(x: FloatArray, y: FloatArray, *, l2: float = 1.0, iterations: int = 50) -> FloatArray:
    """L2-regularised logistic regression by iteratively reweighted least squares.

    Returns [intercept, coefficients...]. The intercept is not penalised.
    """
    design = np.column_stack([np.ones(len(x)), x])
    beta = np.zeros(design.shape[1])
    penalty = np.eye(design.shape[1]) * l2
    penalty[0, 0] = 0.0
    for _ in range(iterations):
        p = _sigmoid(design @ beta)
        w = np.clip(p * (1 - p), 1e-6, None)
        gradient = design.T @ (y - p) - penalty @ beta
        hessian = design.T @ (design * w[:, None]) + penalty
        step = np.linalg.solve(hessian, gradient)
        beta = beta + step
        if float(np.max(np.abs(step))) < 1e-8:
            break
    return beta


def predict(beta: FloatArray, x: FloatArray) -> FloatArray:
    return _sigmoid(beta[0] + x @ beta[1:])


def _sigmoid(z: FloatArray) -> FloatArray:
    out: FloatArray = 1.0 / (1.0 + np.exp(-np.clip(z, -30, 30)))
    return out


def brier(p: FloatArray, y: FloatArray) -> float:
    return float(np.mean((p - y) ** 2))


def top_third_r(p: FloatArray, r: FloatArray) -> tuple[float, float]:
    """Average R of the third of setups ranked highest, and of the third ranked lowest."""
    order = np.argsort(-p)
    third = max(1, len(order) // 3)
    return float(np.mean(r[order[:third]])), float(np.mean(r[order[-third:]]))


@dataclass(frozen=True, slots=True)
class YearResult:
    year: int
    n: int
    base_rate: float
    brier: dict[str, float]
    top: dict[str, tuple[float, float]]


def walk_forward(
    rows: list[Row], weights: dict[str, float], keys: list[str], first_test: int
) -> list[YearResult]:
    years = sorted({row.year for row in rows})
    results: list[YearResult] = []
    for year in [y for y in years if y >= first_test]:
        train = [row for row in rows if row.year < year]
        test = [row for row in rows if row.year == year]
        if len(train) < 200 or len(test) < 30:
            continue
        y_train = np.array([row.r_net > 0 for row in train], dtype=np.float64)
        y_test = np.array([row.r_net > 0 for row in test], dtype=np.float64)
        r_test = np.array([row.r_net for row in test])

        w = np.array([weights.get(key, 0.0) for key in keys])
        current_train = matrix(train, keys, candidates=False) @ w
        current_test = matrix(test, keys, candidates=False) @ w
        calib = fit_logistic(current_train[:, None], y_train, l2=0.0)
        p_current = predict(calib, current_test[:, None])

        refit = fit_logistic(matrix(train, keys, candidates=False), y_train)
        p_refit = predict(refit, matrix(test, keys, candidates=False))

        extended = fit_logistic(matrix(train, keys, candidates=True), y_train)
        p_extended = predict(extended, matrix(test, keys, candidates=True))

        p_flat = np.full(len(test), float(np.mean(y_train)))

        results.append(
            YearResult(
                year=year,
                n=len(test),
                base_rate=float(np.mean(y_test)),
                brier={
                    "no model": brier(p_flat, y_test),
                    "current weights": brier(p_current, y_test),
                    "refit": brier(p_refit, y_test),
                    "refit + candidates": brier(p_extended, y_test),
                },
                top={
                    "current weights": top_third_r(p_current, r_test),
                    "refit": top_third_r(p_refit, r_test),
                    "refit + candidates": top_third_r(p_extended, r_test),
                },
            )
        )
    return results


def proposal(beta: FloatArray, keys: list[str], current: dict[str, float]) -> dict[str, float]:
    """Fitted coefficients as non-negative weights with the current total.

    A negative coefficient means the factor pointed the wrong way on these trades; it gets weight
    0 here and is named in the report rather than silently flipped.
    """
    coefficients = np.maximum(beta[1 : len(keys) + 1], 0.0)
    total = sum(current.values()) or 1.0
    if coefficients.sum() <= 0:
        return dict.fromkeys(keys, 0.0)
    scaled = coefficients / coefficients.sum() * total
    return {key: round(float(value), 3) for key, value in zip(keys, scaled, strict=True)}


def report(rows: list[Row], results: list[YearResult], keys: list[str], current: dict[str, float]) -> str:
    y = np.array([row.r_net > 0 for row in rows], dtype=np.float64)
    full = fit_logistic(matrix(rows, keys, candidates=True), y)
    names = [*keys, *CANDIDATES]
    proposed = proposal(full, keys, current)

    lines = [
        "# Score weights: refit report (P6-13)",
        "",
        f"{len(rows):,} distinct setups from {min(r.year for r in rows)} to {max(r.year for r in rows)}. "
        "Label: the trade made money after costs, slippage and tax. Every test year is scored by a "
        "model fitted on earlier years only.",
        "",
        "## Out-of-sample Brier score (lower is better)",
        "",
        "| Year | Setups | Win rate | No model | Current weights | Refit | Refit + candidates |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]
    for res in results:
        b = res.brier
        lines.append(
            f"| {res.year} | {res.n} | {res.base_rate:.0%} | {b['no model']:.4f} | "
            f"{b['current weights']:.4f} | {b['refit']:.4f} | {b['refit + candidates']:.4f} |"
        )
    lines += [
        "",
        "## Ranking power: average R of the top third vs the bottom third",
        "",
        "| Year | Current weights | Refit | Refit + candidates |",
        "|---|---:|---:|---:|",
    ]
    for res in results:
        cells = [
            f"{res.top[k][0]:+.2f} / {res.top[k][1]:+.2f}"
            for k in ("current weights", "refit", "refit + candidates")
        ]
        lines.append(f"| {res.year} | " + " | ".join(cells) + " |")

    lines += [
        "",
        "## Fitted coefficients (all years, with candidates)",
        "",
        "Positive: a higher factor value made a winning trade more likely. Per unit of the factor.",
        "",
        "| Factor | Current weight | Coefficient |",
        "|---|---:|---:|",
    ]
    for name, coefficient in zip(names, full[1:], strict=True):
        weight = f"{current[name]:.2f}" if name in current else "(candidate)"
        lines.append(f"| {name} | {weight} | {coefficient:+.3f} |")

    wrong = [key for key, coefficient in zip(keys, full[1:], strict=False) if coefficient < 0]
    lines += ["", "## Proposed `scoring.yaml` weights (not applied)", ""]
    if wrong:
        lines.append(
            "Pointing the wrong way on these trades, so proposed at 0: " + ", ".join(wrong) + ". "
            "Check the factor's definition before accepting this."
        )
        lines.append("")
    lines.append("```yaml")
    lines.append("factors:")
    for key in keys:
        lines.append(f"  {key}:")
        lines.append(f"    weight: {proposed[key]}   # was {current[key]}")
    lines.append("```")
    lines += [
        "",
        "Accept only if the refit beats the current weights on Brier **and** on top-third R in most "
        'test years. A candidate factor earns a place in the score only if "refit + candidates" beats '
        '"refit" the same way.',
    ]
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--trades", type=Path, required=True)
    parser.add_argument("--scoring", type=Path, default=ROOT / "config" / "scoring.yaml")
    parser.add_argument("--first-test-year", type=int, default=2023)
    parser.add_argument("--out", type=Path, default=Path("refit-report.md"))
    args = parser.parse_args()

    config = yaml.safe_load(args.scoring.read_text(encoding="utf-8"))
    current = {key: float(value["weight"]) for key, value in config["factors"].items()}
    keys = list(current)
    rows = load(args.trades)
    if len(rows) < 300:
        raise SystemExit(f"only {len(rows)} labelled setups; rerun the backtest with this version first")
    results = walk_forward(rows, current, keys, args.first_test_year)
    args.out.write_text(report(rows, results, keys, current), encoding="utf-8", newline="\n")
    by_year: dict[int, int] = defaultdict(int)
    for row in rows:
        by_year[row.year] += 1
    print(f"wrote {args.out} from {len(rows)} setups ({dict(sorted(by_year.items()))})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
