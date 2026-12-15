"""P8-22: does broker accumulation predict NEPSE returns?

Standalone research script, the same shape as the Phase 7 studies: exported CSVs in, a plain-text
verdict out. Nothing in the app reads its result; the `BRKR` panel stays "context only" unless this
finds an edge that holds month by month.

Inputs (exported with psql \\copy, see docs/planning/phase-8-terminal.md P8-22):
  flows.csv  stock_id,session,broker_no,buy_quantity,sell_quantity      (broker_flows)
  bars.csv   stock_id,session,close,volume                             (ordinary shares' daily bars)

Features, per share and session t (all known at t's close):
  conc5    the top 5 buyers' share of the session's buying                     (one day)
  acc5     over sessions t-4..t, the net buying of that window's 5 largest net
           buyers, as a share of the window's volume                            (0..1)
  persist  on how many of those 5 sessions the window's top net buyer bought on
           balance                                                              (0..5)

Outcome: the close 10 sessions later against t's close (entry at the close; costs left out, so a
positive spread is an upper bound on what a trader could keep).

Test: each session, shares are split into quintiles by the feature (sessions with fewer than
MIN_CROSS shares are skipped); the top-minus-bottom quintile spread is averaged per calendar month,
and the verdict rests on those monthly spreads: their mean, t-statistic and how many months are
positive. Pooling every stock-day instead would let a few volatile months pass for an edge, which
is the mistake P7-13c found twice.

Usage:
  python scripts/broker_research.py --flows flows.csv --bars bars.csv [--horizon 10]
"""

from __future__ import annotations

import argparse
import csv
import math
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path

import numpy as np

WINDOW = 5
TOP = 5
MIN_CROSS = 50
QUINTILES = 5
MIN_MONTHS = 4
"""Fewer months than this and no verdict is given: a t-statistic from two or three monthly
values means nothing (a five-session dry run printed t 4.8)."""
TURNOVER_SESSIONS = 20
FEATURES = ("conc5", "acc5", "persist")


@dataclass(frozen=True)
class Row:
    stock: int
    session: str
    feature: dict[str, float]
    forward: float
    turnover: float = 0.0
    """Median close x volume over the last TURNOVER_SESSIONS: thin shares trade through few brokers,
    so concentration may only be thinness in disguise, and thin shares outperform on NEPSE (7.12)."""


def read_flows(path: Path) -> dict[int, dict[str, dict[int, tuple[float, float]]]]:
    """stock -> session -> broker -> (bought, sold)."""
    out: dict[int, dict[str, dict[int, tuple[float, float]]]] = defaultdict(lambda: defaultdict(dict))
    with path.open(newline="") as f:
        for r in csv.DictReader(f):
            out[int(r["stock_id"])][r["session"]][int(r["broker_no"])] = (
                float(r["buy_quantity"]),
                float(r["sell_quantity"]),
            )
    return out


def read_bars(path: Path) -> dict[int, list[tuple[str, float, float]]]:
    """stock -> [(session, close, volume)] in date order."""
    out: dict[int, list[tuple[str, float, float]]] = defaultdict(list)
    with path.open(newline="") as f:
        for r in csv.DictReader(f):
            close = float(r["close"])
            if close > 0:
                out[int(r["stock_id"])].append((r["session"], close, float(r["volume"] or 0)))
    for series in out.values():
        series.sort()
    return out


def features(days: list[dict[int, tuple[float, float]]]) -> dict[str, float] | None:
    """The three features from the last WINDOW sessions of one share, oldest first."""
    if len(days) < WINDOW or not days[-1]:
        return None
    today = days[-1]
    volume_today = sum(b for b, _ in today.values())
    if volume_today <= 0:
        return None
    buys = sorted((b for b, _ in today.values()), reverse=True)
    conc5 = sum(buys[:TOP]) / volume_today

    net: dict[int, float] = defaultdict(float)
    volume = 0.0
    for day in days:
        for broker, (bought, sold) in day.items():
            net[broker] += bought - sold
            volume += bought
    if volume <= 0:
        return None
    leaders = sorted(net, key=lambda b: net[b], reverse=True)[:TOP]
    acc5 = max(0.0, sum(net[b] for b in leaders if net[b] > 0)) / volume
    top = leaders[0]
    persist = float(sum(1 for day in days if (day.get(top, (0.0, 0.0))[0] - day.get(top, (0.0, 0.0))[1]) > 0))
    return {"conc5": conc5, "acc5": acc5, "persist": persist}


def build_rows(
    flows: dict[int, dict[str, dict[int, tuple[float, float]]]],
    bars: dict[int, list[tuple[str, float, float]]],
    sessions: list[str],
    horizon: int,
) -> list[Row]:
    rows: list[Row] = []
    for stock, by_session in flows.items():
        series = bars.get(stock)
        if not series:
            continue
        position = {s: i for i, (s, _, _) in enumerate(series)}
        for k in range(WINDOW - 1, len(sessions)):
            t = sessions[k]
            i = position.get(t)
            if i is None or i + horizon >= len(series):
                continue
            window = [by_session.get(s, {}) for s in sessions[k - WINDOW + 1 : k + 1]]
            f = features(window)
            if f is None:
                continue
            forward = series[i + horizon][1] / series[i][1] - 1
            # A ±50% move in 10 sessions on NEPSE's ±10% daily limit is a corporate action.
            if abs(forward) >= 0.5:
                continue
            recent = series[max(0, i - TURNOVER_SESSIONS + 1) : i + 1]
            turnover = float(np.median([c * v for _, c, v in recent]))
            rows.append(Row(stock, t, f, forward, turnover))
    return rows


def quintile_spreads(rows: Iterable[Row], feature: str) -> tuple[dict[str, float], list[list[float]]]:
    """Per session: top minus bottom quintile mean forward return; also each quintile's returns."""
    by_session: dict[str, list[Row]] = defaultdict(list)
    for r in rows:
        by_session[r.session].append(r)
    spreads: dict[str, float] = {}
    buckets: list[list[float]] = [[] for _ in range(QUINTILES)]
    for session, group in by_session.items():
        if len(group) < MIN_CROSS:
            continue
        values = np.array([r.feature[feature] for r in group])
        forward = np.array([r.forward for r in group])
        # Rank, not raw cut points: `persist` takes whole values with many ties.
        order = np.argsort(values + np.random.default_rng(0).uniform(0, 1e-9, len(values)), kind="stable")
        parts = np.array_split(order, QUINTILES)
        means = [float(forward[p].mean()) for p in parts]
        for q, p in enumerate(parts):
            buckets[q].extend(forward[p].tolist())
        spreads[session] = means[-1] - means[0]
    return spreads, buckets


def monthly(spreads: dict[str, float]) -> list[tuple[str, float, int]]:
    by_month: dict[str, list[float]] = defaultdict(list)
    for session, spread in spreads.items():
        by_month[session[:7]].append(spread)
    return [(m, float(np.mean(v)), len(v)) for m, v in sorted(by_month.items())]


def t_stat(values: list[float]) -> float | None:
    if len(values) < 2:
        return None
    arr = np.array(values)
    sd = float(arr.std(ddof=1))
    return None if sd == 0 else float(arr.mean()) / (sd / math.sqrt(len(arr)))


def liquid_half(rows: Iterable[Row]) -> list[Row]:
    """Each session's shares at or above that session's median turnover."""
    by_session: dict[str, list[Row]] = defaultdict(list)
    for r in rows:
        by_session[r.session].append(r)
    out: list[Row] = []
    for group in by_session.values():
        cut = float(np.median([r.turnover for r in group]))
        out.extend(r for r in group if r.turnover >= cut)
    return out


def verdict(values: list[float]) -> tuple[str, bool]:
    """A line on the monthly spreads, and whether they show an edge."""
    if len(values) < MIN_MONTHS:
        return f"  {len(values)} month(s): too few to judge (needs {MIN_MONTHS})", False
    t = t_stat(values)
    positive = sum(1 for v in values if v > 0)
    mean = float(np.mean(values))
    edge = t is not None and mean > 0 and t >= 2 and positive * 2 > len(values)
    t_text = "-" if t is None else f"{t:.2f}"
    return (
        f"  mean {mean * 100:+.2f}% a month, t {t_text}, {positive}/{len(values)} months positive"
        f" -> {'EDGE' if edge else 'no edge shown'}",
        edge,
    )


def block(rows: list[Row], feature: str, label: str) -> tuple[list[str], bool]:
    spreads, buckets = quintile_spreads(rows, feature)
    months = monthly(spreads)
    line, edge = verdict([m[1] for m in months])
    return [
        f"  {label}: quintiles low -> high "
        + "  ".join(
            f"Q{q + 1} {np.mean(b) * 100:+.2f}%" if b else f"Q{q + 1} -" for q, b in enumerate(buckets)
        ),
        "    by month: " + (", ".join(f"{m} {v * 100:+.2f}% (n{n})" for m, v, n in months) or "-"),
        "  " + line,
    ], edge


def report(rows: list[Row], horizon: int) -> str:
    sessions = sorted({r.session for r in rows})
    lines = [
        f"P8-22 broker research: {len(rows):,} share-sessions, {len(sessions)} sessions "
        f"({sessions[0] if sessions else '-'} -> {sessions[-1] if sessions else '-'}), "
        f"forward {horizon} sessions, costs excluded.",
        f"Baseline: any share-session {np.mean([r.forward for r in rows]) * 100:+.2f}% mean."
        if rows
        else "No rows.",
        "",
    ]
    liquid = liquid_half(rows)
    found: list[str] = []
    for feature in FEATURES:
        all_lines, all_edge = block(rows, feature, "all shares")
        liquid_lines, liquid_edge = block(liquid, feature, "liquid half")
        lines += [f"[{feature}]", *all_lines, *liquid_lines, ""]
        if all_edge and liquid_edge:
            found.append(feature)
    lines.append(
        "Verdict rule: an edge needs, across at least "
        f"{MIN_MONTHS} months, a positive monthly top-minus-bottom spread with t >= 2 and most months "
        "positive, for all shares AND within the liquid half (else it may be thinness, which pays on "
        "NEPSE anyway). A miss means 'not shown', not 'disproved'."
    )
    lines.append(
        f"VERDICT: edge in {', '.join(found)}."
        if found
        else "VERDICT: no broker-flow edge shown; BRKR stays context only."
    )
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--flows", type=Path, required=True)
    parser.add_argument("--bars", type=Path, required=True)
    parser.add_argument("--horizon", type=int, default=10)
    args = parser.parse_args(argv)

    flows = read_flows(args.flows)
    bars = read_bars(args.bars)
    sessions = sorted({s for by_session in flows.values() for s in by_session})
    rows = build_rows(flows, bars, sessions, args.horizon)
    print(report(rows, args.horizon))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
