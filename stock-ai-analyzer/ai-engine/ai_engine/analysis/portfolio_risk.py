"""Risk of today's book (Phase 8.4): the terminal's `PORT` panel.

A historical simulation: hold today's positions at today's weights and replay the last `window`
common sessions. That answers "how would this book have moved?", the question a trader means by
"what can I lose tomorrow?", without assuming returns are normal (NEPSE's are not: limit moves and
long flat stretches give it fat tails).

Honesty rules, as in `stats.py`:
 - VaR and CVaR are withheld under `MIN_VAR_SAMPLE` returns. A 5% tail of 20 days is one day.
 - Beta and volatility are withheld under `stats.MIN_SAMPLE`.
 - The simulation uses only sessions every holding traded, so a thin share shortens the sample;
   the sample size is returned, never hidden.
"""

from __future__ import annotations

import numpy as np

from ai_engine.analysis.stats import (
    MIN_SAMPLE,
    _beta,
    _common,
    against_benchmark,
    annual_volatility,
    correlation_matrix,
    max_drawdown,
    sessions_per_year,
)
from ai_engine.schemas.portfolio import HoldingRisk, PortfolioRequest, PortfolioRisk

MIN_VAR_SAMPLE = 60
"""Fewer common returns than this and VaR/CVaR are withheld."""

TAIL = 0.05


def _round(value: float, digits: int = 2) -> float:
    return round(value, digits)


def build_risk(request: PortfolioRequest) -> PortfolioRisk:
    holdings = request.holdings
    signed = [h.quantity * h.series.closes[-1] * (-1.0 if h.side == "short" else 1.0) for h in holdings]
    gross = sum(abs(v) for v in signed)
    weights = np.array([v / gross for v in signed], dtype=float)

    rows: list[HoldingRisk] = []
    for h, value, w in zip(holdings, signed, weights, strict=True):
        closes = np.array(h.series.closes, dtype=float)
        if request.benchmark is not None:
            beta, _, n, _ = against_benchmark(h.series, request.benchmark, 60)
        else:
            beta, n = None, 0
        rows.append(
            HoldingRisk(
                key=h.series.key,
                value=_round(value),
                weight_pct=_round(float(w) * 100),
                last_close=h.series.closes[-1],
                last_date=h.series.dates[-1],
                annual_volatility_pct=annual_volatility(closes, sessions_per_year(h.series.dates)),
                beta=beta,
                benchmark_sessions=n,
            )
        )

    # Replay today's weights over the common sessions.
    series = [h.series for h in holdings]
    all_dates, all_closes = _common(series)
    keep = request.window + 1
    dates, book_closes = all_dates[-keep:], [c[-keep:] for c in all_closes]
    returns = np.zeros(max(0, len(dates) - 1))
    if len(dates) >= 2:
        per_share = np.vstack([c[1:] / c[:-1] - 1 for c in book_closes])
        returns = weights @ per_share
    n = len(returns)

    var_pct = cvar_pct = worst = None
    if n >= MIN_VAR_SAMPLE:
        cutoff = float(np.quantile(returns, TAIL))
        tail = returns[returns <= cutoff]
        var_pct = _round(-cutoff * 100)
        cvar_pct = _round(-float(tail.mean()) * 100)
    if n >= 1:
        worst = _round(float(returns.min()) * 100)

    vol = None
    path = np.concatenate([[1.0], np.cumprod(1 + returns)]) if n else np.array([1.0])
    if n >= MIN_SAMPLE:
        vol = annual_volatility(path, sessions_per_year(dates))

    beta, bench_n = None, 0
    if request.benchmark is not None and n >= 2:
        by_date = dict(zip(request.benchmark.dates, request.benchmark.closes, strict=True))
        common = [i for i, d in enumerate(dates) if d in by_date]
        # Returns between consecutive common sessions of the book and the index.
        book = path[common]
        index = np.array([by_date[dates[i]] for i in common], dtype=float)
        if len(common) >= 2:
            rb, ri = book[1:] / book[:-1] - 1, index[1:] / index[:-1] - 1
            beta, bench_n = _beta(rb, ri), len(rb)

    largest = float(np.max(np.abs(weights))) * 100
    effective = 1.0 / float(np.sum(weights**2))

    return PortfolioRisk(
        as_of=max(h.series.dates[-1] for h in holdings),
        gross_value=_round(gross),
        net_value=_round(sum(signed)),
        holdings=sorted(rows, key=lambda r: -abs(r.value)),
        largest_weight_pct=_round(largest, 1),
        effective_holdings=_round(effective, 1),
        sessions=n,
        var_95_pct=var_pct,
        var_95_value=_round(var_pct / 100 * gross) if var_pct is not None else None,
        cvar_95_pct=cvar_pct,
        cvar_95_value=_round(cvar_pct / 100 * gross) if cvar_pct is not None else None,
        worst_day_pct=worst,
        annual_volatility_pct=vol,
        beta=beta,
        benchmark_sessions=bench_n,
        drawdown=max_drawdown(dates, path) if n >= 2 else None,
        correlation=correlation_matrix(series, 120),
    )
