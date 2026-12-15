"""Measured odds for a setup: how setups like this one did in the policy backtest.

A setup score ranks; it is not a probability. What a trader can act on is the record of setups like
the one in front of them. The backtest's labelled trades are bucketed by score band, turnover band
and entry type, and each BUY is shown its bucket's win rate (with an 80% Wilson interval), average R
and sample size. A bucket with fewer than `MIN_SAMPLE` trades falls back to its parent, ending at
"every BUY", so a thin cell never prints a confident-looking number.

`build` runs offline on `trades.csv` (`python -m ai_engine.cli odds`); `lookup` runs in the engine
on each analysis. The table is a versioned file in `config/`, so the numbers a report shows can
always be traced to the backtest that produced them.
"""

from __future__ import annotations

import csv
import math
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from ai_engine.schemas.analysis import HistoricalContextItem, MeasuredOdds, TradePlan

MIN_SAMPLE = 30
Z80 = 1.2816
"""z for a two-sided 80% interval."""

ALL = "all"


def score_band(score: int | None) -> str:
    if score is None:
        return "unscored"
    if score >= 90:
        return "90+"
    if score >= 80:
        return "80-89"
    if score >= 70:
        return "70-79"
    if score >= 60:
        return "60-69"
    return "<60"


def turnover_band(turnover: float | None) -> str:
    if turnover is None or turnover <= 0:
        return "unknown"
    if turnover < 5_000_000:
        return "<5M"
    if turnover < 20_000_000:
        return "5-20M"
    return "20M+"


TURNOVER_LABEL = {
    "<5M": "under NPR 5M a day",
    "5-20M": "NPR 5-20M a day",
    "20M+": "over NPR 20M a day",
    "unknown": "unknown turnover",
}


def keys_for(score: int | None, turnover: float | None, entry_type: str) -> list[str]:
    """Most specific bucket first, then each parent, ending at every BUY."""
    s, t = score_band(score), turnover_band(turnover)
    return [f"{s}|{t}|{entry_type}", f"{s}|{entry_type}", s, ALL]


@dataclass(frozen=True, slots=True)
class Odds:
    key: str
    label: str
    trades: int
    win_rate: float
    win_low: float
    win_high: float
    avg_r: float


def wilson(wins: int, n: int, z: float = Z80) -> tuple[float, float]:
    if n == 0:
        return 0.0, 1.0
    p = wins / n
    centre = (p + z * z / (2 * n)) / (1 + z * z / n)
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / (1 + z * z / n)
    return max(0.0, centre - half), min(1.0, centre + half)


def build(rows: Iterable[dict[str, str]]) -> dict[str, Any]:
    """Bucket the expert rule set's taken BUYs. Vetoed and filter-book rows are not BUYs shown live."""
    totals: dict[str, list[float]] = defaultdict(list)
    first = last = ""
    for row in rows:
        if row["rule_set"] != "expert" or row.get("vetoed") == "True":
            continue
        score = int(row["setup_score"]) if row.get("setup_score") else None
        turnover = float(row["turnover"]) if row.get("turnover") else None
        r = float(row["r_net"])
        for key in keys_for(score, turnover, row["entry_type"]):
            totals[key].append(r)
        day = row["signal_date"]
        first = day if not first or day < first else first
        last = day if day > last else last

    buckets: dict[str, dict[str, float | int]] = {}
    for key, results in totals.items():
        wins = sum(1 for r in results if r > 0)
        low, high = wilson(wins, len(results))
        buckets[key] = {
            "trades": len(results),
            "win_rate": round(wins / len(results), 4),
            "win_low": round(low, 4),
            "win_high": round(high, 4),
            "avg_r": round(sum(results) / len(results), 4),
        }
    return {"version": 1, "from": first, "to": last, "min_sample": MIN_SAMPLE, "buckets": buckets}


def build_from_csv(path: Path) -> dict[str, Any]:
    with path.open(encoding="utf-8", newline="") as handle:
        return build(csv.DictReader(handle))


def lookup(
    table: dict[str, Any] | None, score: int | None, turnover: float | None, entry_type: str
) -> Odds | None:
    """The most specific bucket with at least `min_sample` trades, or None without a table."""
    if not table:
        return None
    buckets: dict[str, dict[str, Any]] = table.get("buckets", {})
    minimum = int(table.get("min_sample", MIN_SAMPLE))
    for key in keys_for(score, turnover, entry_type):
        cell = buckets.get(key)
        if cell is None or int(cell["trades"]) < minimum:
            continue
        return Odds(
            key=key,
            label=_label(key),
            trades=int(cell["trades"]),
            win_rate=float(cell["win_rate"]),
            win_low=float(cell["win_low"]),
            win_high=float(cell["win_high"]),
            avg_r=float(cell["avg_r"]),
        )
    return None


def _label(key: str) -> str:
    if key == ALL:
        return "every BUY the rules gave"
    parts = key.split("|")
    text = f"score {parts[0]}"
    if len(parts) == 3:
        text += f", {TURNOVER_LABEL.get(parts[1], parts[1])}, {parts[2]} entry"
    elif len(parts) == 2:
        text += f", {parts[1]} entry"
    return text


def sentence(odds: Odds, table: dict[str, Any]) -> str:
    """One line for the report: what setups like this did, with its range and sample."""
    return (
        f"Setups like this ({odds.label}) won {odds.win_rate:.0%} of the time "
        f"(80% range {odds.win_low:.0%} to {odds.win_high:.0%}) and averaged {odds.avg_r:+.2f}R after "
        f"costs, over {odds.trades:,} backtest trades ({period(table)})."
    )


def period(table: dict[str, Any]) -> str:
    first, last = str(table.get("from", ""))[:4], str(table.get("to", ""))[:4]
    if not first or not last:
        return "the backtest"
    return first if first == last else f"{first} to {last}"


def attach(
    plans: list[TradePlan],
    table: dict[str, Any] | None,
    *,
    score: int,
    turnover: float | None,
    history: list[HistoricalContextItem],
) -> list[TradePlan]:
    """Each long plan with its bucket's backtest record and, when known, your own live record."""
    from ai_engine.schemas.analysis import LiveRecord, MeasuredOdds

    if not table:
        return plans
    live_items = {item.key: item for item in history}
    live_item = live_items.get(f"live_record_{score_band(score)}")
    live = (
        LiveRecord(
            text=live_item.text,
            win_rate=min(1.0, max(0.0, (live_item.value or 0.0) / 100)),
            trades=live_item.sample_size,
        )
        if live_item is not None
        else None
    )
    out: list[TradePlan] = []
    for plan in plans:
        found = lookup(table, score, turnover, plan.entry_type) if plan.direction == "long" else None
        if found is None:
            out.append(plan)
            continue
        measured: MeasuredOdds = MeasuredOdds(
            key=found.key,
            label=found.label,
            trades=found.trades,
            win_rate=found.win_rate,
            win_low=found.win_low,
            win_high=found.win_high,
            avg_r=found.avg_r,
            period=period(table),
            text=sentence(found, table),
            live=live,
        )
        out.append(plan.model_copy(update={"measured_odds": measured}))
    return out
