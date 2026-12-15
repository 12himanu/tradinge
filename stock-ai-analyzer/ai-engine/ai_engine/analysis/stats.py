"""Compare and statistics for the terminal (Phase 8.2): `COMP`, `CORR`, `HRA` and `BETA`.

Pure functions over daily closes. Every figure that rests on a sample says how many sessions it
used, and is withheld under `MIN_SAMPLE` returns: a correlation of 0.9 from eight days is noise
that looks like a fact.

Conventions:
 - Returns are simple daily returns between consecutive stored sessions (holidays and gaps are not
   filled in; NEPSE closes on many days the calendar would count).
 - Period returns (1W … 5Y, YTD) are calendar based, as a terminal's returns table is: the close
   on or before the same day one week, month or year earlier.
 - Volatility is annualised with the sessions the series actually has per year, not a textbook
   252, because NEPSE trades fewer days than most markets and the count has changed over time.
 - Beta and correlation against the benchmark use the last `BETA_SESSIONS` common returns, so an
   old regime does not set today's number.
"""

from __future__ import annotations

import math
from collections import defaultdict
from datetime import date, timedelta
from itertools import pairwise

import numpy as np

from ai_engine.schemas.stats import (
    CloseSeries,
    ComparePoint,
    CorrelationMatrix,
    Drawdown,
    MonthSeason,
    PeriodReturn,
    RollingPoint,
    SeriesStats,
    StatsRequest,
    StatsResult,
    YearReturn,
)

MIN_SAMPLE = 20
"""Fewer daily returns than this and a dispersion statistic is withheld."""

MIN_SEASON_YEARS = 3
"""Fewer complete months than this and a month's seasonality is withheld."""

BETA_SESSIONS = 250
"""Common returns (about a year) beta and correlation against the benchmark use."""

FALLBACK_SESSIONS_PER_YEAR = 240.0
"""Used when the history is too short (under half a year) to measure its own rate."""

ROLLING_POINTS = 500
"""Most recent rolling-beta points returned, to keep the payload small."""


# ------------------------------------------------------------------------------------ helpers


def _months_back(day: date, months: int) -> date:
    """The same day `months` earlier, clamped to the end of a shorter month."""
    total = day.year * 12 + (day.month - 1) - months
    year, month = divmod(total, 12)
    month += 1
    for d in range(day.day, 0, -1):
        try:
            return date(year, month, d)
        except ValueError:
            continue
    raise AssertionError("unreachable")  # pragma: no cover


def _index_on_or_before(dates: list[date], day: date) -> int | None:
    """Index of the last date on or before `day`, by bisection; None if every date is later."""
    lo, hi = 0, len(dates)
    while lo < hi:
        mid = (lo + hi) // 2
        if dates[mid] <= day:
            lo = mid + 1
        else:
            hi = mid
    return lo - 1 if lo > 0 else None


def _pct(value: float) -> float:
    return round(value * 100, 2)


def _returns(closes: np.ndarray) -> np.ndarray:
    return np.asarray(closes[1:] / closes[:-1] - 1.0, dtype=float)


def _corr(a: np.ndarray, b: np.ndarray) -> float | None:
    if len(a) < MIN_SAMPLE:
        return None
    sa, sb = float(a.std()), float(b.std())
    if sa == 0 or sb == 0:
        return None
    return round(float(np.mean((a - a.mean()) * (b - b.mean()))) / (sa * sb), 3)


def _beta(stock: np.ndarray, bench: np.ndarray) -> float | None:
    if len(stock) < MIN_SAMPLE:
        return None
    var = float(bench.var())
    if var == 0:
        return None
    return round(float(np.mean((stock - stock.mean()) * (bench - bench.mean()))) / var, 3)


def _common(series: list[CloseSeries]) -> tuple[list[date], list[np.ndarray]]:
    """Dates every series has a close on, and each series' closes on them."""
    shared = set(series[0].dates)
    for s in series[1:]:
        shared &= set(s.dates)
    dates = sorted(shared)
    closes = []
    for s in series:
        by_date = dict(zip(s.dates, s.closes, strict=True))
        closes.append(np.array([by_date[d] for d in dates], dtype=float))
    return dates, closes


# -------------------------------------------------------------------------------- per series

PERIODS: list[tuple[str, int | None, int]] = [
    # label, months back (None = days), days back
    ("1D", None, 0),
    ("1W", None, 7),
    ("1M", 1, 0),
    ("3M", 3, 0),
    ("6M", 6, 0),
    ("YTD", None, -1),
    ("1Y", 12, 0),
    ("3Y", 36, 0),
    ("5Y", 60, 0),
]


def period_returns(dates: list[date], closes: list[float]) -> list[PeriodReturn]:
    last = len(closes) - 1
    out: list[PeriodReturn] = []
    for label, months, days in PERIODS:
        if label == "1D":
            start: int | None = last - 1 if last >= 1 else None
        else:
            if label == "YTD":
                target = date(dates[last].year - 1, 12, 31)
            elif months is not None:
                target = _months_back(dates[last], months)
            else:
                target = dates[last] - timedelta(days=days)
            start = _index_on_or_before(dates, target)
            # The series must reach back to the target itself, not merely start after it.
            if start is not None and label != "YTD" and dates[0] > target:
                start = None
        if start is None or start >= last:
            out.append(PeriodReturn(label=label, sessions=0, return_pct=None))
            continue
        out.append(
            PeriodReturn(
                label=label,
                sessions=last - start,
                return_pct=_pct(closes[last] / closes[start] - 1),
            )
        )
    return out


def year_returns(dates: list[date], closes: list[float]) -> list[YearReturn]:
    """Calendar-year returns: last close of the year against the last close of the year before."""
    last_by_year: dict[int, int] = {}
    for i, d in enumerate(dates):
        last_by_year[d.year] = i
    years = sorted(last_by_year)
    out: list[YearReturn] = []
    for n, year in enumerate(years):
        end = last_by_year[year]
        start = last_by_year[years[n - 1]] if n > 0 else 0
        if end <= start:
            continue
        first_year = n == 0
        # The latest year is partial until its last sessions are in (NEPSE closes in late December).
        open_year = n == len(years) - 1 and dates[end] < date(year, 12, 20)
        out.append(
            YearReturn(
                year=year,
                return_pct=_pct(closes[end] / closes[start] - 1),
                sessions=end - start,
                partial=first_year or open_year,
            )
        )
    return out


def seasonality(dates: list[date], closes: list[float]) -> list[MonthSeason]:
    """Average, median and hit rate of each calendar month, from month-end to month-end closes.

    The month the series ends in is still running and is left out.
    """
    month_end: dict[tuple[int, int], float] = {}
    for d, c in zip(dates, closes, strict=True):
        month_end[(d.year, d.month)] = c
    keys = sorted(month_end)[:-1]
    by_month: dict[int, list[float]] = defaultdict(list)
    for prev, key in pairwise(keys):
        expected = (prev[0] + (prev[1] == 12), prev[1] % 12 + 1)
        if key != expected:
            continue  # a month with no trading at all: no month-on-month return
        by_month[key[1]].append(month_end[key] / month_end[prev] - 1)
    out = []
    for month in range(1, 13):
        values = by_month.get(month, [])
        if len(values) < MIN_SEASON_YEARS:
            out.append(
                MonthSeason(month=month, average_pct=None, median_pct=None, up_pct=None, years=len(values))
            )
            continue
        arr = np.array(values)
        out.append(
            MonthSeason(
                month=month,
                average_pct=_pct(float(arr.mean())),
                median_pct=_pct(float(np.median(arr))),
                up_pct=round(float((arr > 0).mean()) * 100, 1),
                years=len(values),
            )
        )
    return out


def sessions_per_year(dates: list[date]) -> float:
    span = (dates[-1] - dates[0]).days / 365.25
    if span < 0.5:
        return FALLBACK_SESSIONS_PER_YEAR
    return round((len(dates) - 1) / span, 1)


def annual_volatility(closes: np.ndarray, per_year: float) -> float | None:
    rets = _returns(closes)
    if len(rets) < MIN_SAMPLE:
        return None
    return round(float(rets.std(ddof=1)) * math.sqrt(per_year) * 100, 2)


def max_drawdown(dates: list[date], closes: np.ndarray) -> Drawdown | None:
    if len(closes) < 2:
        return None
    peaks = np.maximum.accumulate(closes)
    falls = closes / peaks - 1
    trough = int(np.argmin(falls))
    if falls[trough] >= 0:
        return None
    peak = int(np.argmax(closes[: trough + 1]))
    recovered = next((i for i in range(trough + 1, len(closes)) if closes[i] >= closes[peak]), None)
    return Drawdown(
        max_pct=_pct(float(falls[trough])),
        peak=dates[peak],
        trough=dates[trough],
        recovered=dates[recovered] if recovered is not None else None,
    )


def against_benchmark(
    series: CloseSeries, bench: CloseSeries, rolling_window: int
) -> tuple[float | None, float | None, int, list[RollingPoint]]:
    """Beta and correlation over the last `BETA_SESSIONS` common returns, plus rolling beta."""
    dates, (stock, index) = _common([series, bench])
    if len(dates) < 2:
        return None, None, 0, []
    rs, rb = _returns(stock), _returns(index)
    recent_s, recent_b = rs[-BETA_SESSIONS:], rb[-BETA_SESSIONS:]
    beta = _beta(recent_s, recent_b)
    corr = _corr(recent_s, recent_b)
    rolling: list[RollingPoint] = []
    for end in range(rolling_window, len(rs) + 1):
        value = _beta(rs[end - rolling_window : end], rb[end - rolling_window : end])
        if value is not None:
            rolling.append(RollingPoint(date=dates[end], value=value))
    return beta, corr, len(recent_s), rolling[-ROLLING_POINTS:]


def series_stats(series: CloseSeries, bench: CloseSeries | None, rolling_window: int) -> SeriesStats:
    closes = np.array(series.closes, dtype=float)
    per_year = sessions_per_year(series.dates)
    if bench is not None:
        beta, corr, n, rolling = against_benchmark(series, bench, rolling_window)
    else:
        beta, corr, n, rolling = None, None, 0, []
    return SeriesStats(
        key=series.key,
        label=series.label,
        sessions=len(series.closes),
        first_date=series.dates[0],
        last_date=series.dates[-1],
        last_close=series.closes[-1],
        returns=period_returns(series.dates, series.closes),
        years=year_returns(series.dates, series.closes),
        seasonality=seasonality(series.dates, series.closes),
        annual_volatility_pct=annual_volatility(closes, per_year),
        sessions_per_year=per_year,
        drawdown=max_drawdown(series.dates, closes),
        beta=beta,
        correlation=corr,
        benchmark_sessions=n,
        rolling_beta=rolling,
    )


# ------------------------------------------------------------------------------ across series


def correlation_matrix(series: list[CloseSeries], window: int) -> CorrelationMatrix:
    dates, closes = _common(series)
    keys = [s.key for s in series]
    if len(dates) < 2:
        return CorrelationMatrix(keys=keys, matrix=[[None] * len(keys) for _ in keys], sessions=0)
    rets = [_returns(c)[-window:] for c in closes]
    n = len(rets[0])
    matrix: list[list[float | None]] = []
    for i in range(len(keys)):
        row: list[float | None] = []
        for j in range(len(keys)):
            row.append((1.0 if n >= MIN_SAMPLE else None) if i == j else _corr(rets[i], rets[j]))
        matrix.append(row)
    return CorrelationMatrix(keys=keys, matrix=matrix, sessions=n)


def rebased(series: list[CloseSeries], sessions: int) -> list[ComparePoint]:
    dates, closes = _common(series)
    dates, closes = dates[-sessions:], [c[-sessions:] for c in closes]
    if not dates:
        return []
    keys = [s.key for s in series]
    return [
        ComparePoint(
            date=d,
            values={k: round(float(c[i] / c[0] * 100), 2) for k, c in zip(keys, closes, strict=True)},
        )
        for i, d in enumerate(dates)
    ]


def build_stats(request: StatsRequest) -> StatsResult:
    by_key = {s.key: s for s in request.series}
    bench = by_key.get(request.benchmark) if request.benchmark else None
    return StatsResult(
        as_of=max(s.dates[-1] for s in request.series),
        benchmark=request.benchmark,
        series=[series_stats(s, bench, request.rolling_window) for s in request.series],
        correlation=correlation_matrix(request.series, request.correlation_window),
        compare=rebased(request.series, request.compare_sessions),
    )
