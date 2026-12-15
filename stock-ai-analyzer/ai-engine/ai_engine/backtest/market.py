"""Market context for the replay: the NEPSE index and each day's sector ranking (P7-09, P7-10).

Live, Laravel sends these with every scan. The replay rebuilds them from the same exports, using
only data up to each day, so a backtest with `--index` and `--sectors` sees what the scan saw.
"""

from __future__ import annotations

import bisect
import csv
import statistics
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path

from ai_engine.schemas.analysis import Bar, IndexClose, MarketContext, SectorStanding

SECTOR_SESSIONS = 20
MIN_SHARES_PER_SECTOR = 3
"""A sector with fewer shares trading that day is left out of the ranking: one share is not a sector."""

INDEX_WINDOW_DAYS = 150
"""Index closes sent per day: 60 sessions back plus holidays and a stale-bar margin."""

UNRANKED = frozenset({"", "Other", "Others"})


def load_index(path: Path) -> list[IndexClose]:
    """CSV with `date,close`, or the bars export (`symbol,date,...,close`) filtered to NEPSE."""
    closes: list[IndexClose] = []
    with path.open(encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            if "symbol" in row and row["symbol"] != "NEPSE":
                continue
            try:
                close = float(row["close"])
                if close > 0:
                    closes.append(IndexClose(date=datetime.fromisoformat(row["date"]).date(), close=close))
            except (KeyError, ValueError):
                continue
    return sorted(closes, key=lambda row: row.date)


def load_sectors(path: Path) -> dict[str, str]:
    """CSV with `symbol,sector`."""
    with path.open(encoding="utf-8", newline="") as handle:
        return {row["symbol"]: (row.get("sector") or "").strip() for row in csv.DictReader(handle)}


def sector_table(
    market: dict[str, list[Bar]], sectors: dict[str, str]
) -> dict[str, dict[date, SectorStanding]]:
    """For each sector, its standing on every day: median 20-session return, rank and count."""
    returns: dict[tuple[date, str], list[float]] = defaultdict(list)
    for symbol, bars in market.items():
        sector = sectors.get(symbol, "")
        if sector in UNRANKED:
            continue
        for index in range(SECTOR_SESSIONS, len(bars)):
            before = bars[index - SECTOR_SESSIONS].close
            returns[(bars[index].date.date(), sector)].append(bars[index].close / before - 1)

    by_day: dict[date, list[tuple[str, float]]] = defaultdict(list)
    for (day, sector), values in returns.items():
        if len(values) >= MIN_SHARES_PER_SECTOR:
            by_day[day].append((sector, statistics.median(values)))

    table: dict[str, dict[date, SectorStanding]] = defaultdict(dict)
    for day, rows in by_day.items():
        rows.sort(key=lambda row: (-row[1], row[0]))
        for rank, (sector, median) in enumerate(rows, start=1):
            table[sector][day] = SectorStanding(
                name=sector, return_20d_pct=round(100 * median, 2), rank=rank, count=len(rows), as_of=day
            )
    return dict(table)


class ContextSource:
    """Builds each day's `MarketContext` for one stock without looking past that day."""

    def __init__(self, index: list[IndexClose], sector: dict[date, SectorStanding] | None) -> None:
        self._index = index
        self._dates = [row.date for row in index]
        self._sector = sector or {}

    def at(self, day: date) -> MarketContext | None:
        if not self._index and not self._sector:
            return None
        end = bisect.bisect_right(self._dates, day)
        begin = bisect.bisect_left(self._dates, day - timedelta(days=INDEX_WINDOW_DAYS))
        return MarketContext(index_closes=self._index[begin:end], sector=self._sector.get(day))
