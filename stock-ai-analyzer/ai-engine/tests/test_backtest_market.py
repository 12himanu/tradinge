"""The replay's market context: sector ranking and index slices without look-ahead (P7-09, P7-10)."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import pytest

from ai_engine.backtest.market import ContextSource, load_index, load_sectors, sector_table
from ai_engine.schemas.analysis import Bar, IndexClose

START = datetime(2025, 1, 1, tzinfo=UTC)


def bars(growth: float, days: int = 30) -> list[Bar]:
    out = []
    for day in range(days):
        close = 100.0 * (1 + growth) ** day
        out.append(
            Bar(date=START + timedelta(days=day), open=close, high=close, low=close, close=close, volume=1.0)
        )
    return out


def test_sectors_are_ranked_by_the_median_20_session_return() -> None:
    market = {
        "H1": bars(0.01),
        "H2": bars(0.01),
        "H3": bars(0.012),
        "B1": bars(-0.005),
        "B2": bars(-0.004),
        "B3": bars(0.0),
        "LONE": bars(0.05),
    }
    sectors = {
        "H1": "Hydro",
        "H2": "Hydro",
        "H3": "Hydro",
        "B1": "Banks",
        "B2": "Banks",
        "B3": "Banks",
        "LONE": "Tiny",
    }
    table = sector_table(market, sectors)

    last = (START + timedelta(days=29)).date()
    hydro, banks = table["Hydro"][last], table["Banks"][last]
    assert (hydro.rank, banks.rank, hydro.count) == (1, 2, 2)
    assert hydro.return_20d_pct == pytest.approx(100 * (1.01**20 - 1), abs=0.01)
    assert "Tiny" not in table, "a sector with one share is not ranked"
    first_ranked = min(table["Hydro"])
    assert first_ranked == (START + timedelta(days=20)).date()


def test_the_context_for_a_day_never_holds_a_later_index_close() -> None:
    index = [
        IndexClose(date=date(2025, 1, 1) + timedelta(days=day), close=1000.0 + day) for day in range(400)
    ]
    source = ContextSource(index, None)
    day = date(2025, 6, 1)
    context = source.at(day)
    assert context is not None
    assert context.index_closes[-1].date == day
    assert context.index_closes[0].date >= day - timedelta(days=150)


def test_no_index_and_no_sector_means_no_context() -> None:
    assert ContextSource([], None).at(date(2025, 6, 1)) is None


def test_loaders_read_the_exports(tmp_path: Path) -> None:
    index_csv = tmp_path / "index.csv"
    index_csv.write_text("date,close\n2025-01-02,2600.5\n2025-01-01,2590\n2025-01-03,0\n", encoding="utf-8")
    assert [row.close for row in load_index(index_csv)] == [2590.0, 2600.5]

    bars_csv = tmp_path / "bars.csv"
    bars_csv.write_text(
        "symbol,date,open,high,low,close,volume\nNEPSE,2025-01-01,1,1,1,2590,0\nNABIL,2025-01-01,1,1,1,500,10\n",
        encoding="utf-8",
    )
    assert [row.close for row in load_index(bars_csv)] == [2590.0]

    sectors_csv = tmp_path / "stocks.csv"
    sectors_csv.write_text("symbol,sector\nNABIL,Commercial Banks\nX,\n", encoding="utf-8")
    assert load_sectors(sectors_csv) == {"NABIL": "Commercial Banks", "X": ""}
