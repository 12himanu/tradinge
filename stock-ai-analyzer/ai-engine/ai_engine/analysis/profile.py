"""One stock as a professional trader reads it (Phase 7.6).

Everything here is measured from the stock's own bars, apart from the quick-trend probability,
which blends the stock's record with the market-wide one (see `_probability`).
"""

from __future__ import annotations

import math
from typing import Literal

import numpy as np

from ai_engine.analysis import quick_trend as qt
from ai_engine.analysis import trade_read
from ai_engine.analysis.indicators import ema, rsi
from ai_engine.analysis.pulse import StockSeries, closed_trade, market_view, prepare, quick_trade, scorecard
from ai_engine.backtest.simulate import Costs
from ai_engine.schemas.profile import (
    ChartBar,
    Liquidity,
    Performance,
    PolicyRecord,
    Probability,
    ProfileRequest,
    QuickTrendView,
    Range52,
    RuleCheck,
    StockProfile,
    TrackPrior,
    TrendRead,
    Volatility,
)
from ai_engine.schemas.pulse import PulseStock

PERIODS: tuple[tuple[str, int], ...] = (
    ("1 day", 1),
    ("1 week", 5),
    ("1 month", 20),
    ("3 months", 60),
    ("6 months", 120),
    ("1 year", 250),
)
CHART_BARS = 120
YEAR = 250

PRIOR_STRENGTH = 20
"""How many trades the market-wide record counts for when blended with the stock's own.

With 3 trades on a stock, 3 wins would claim 100%; blended, it reads about 49%. With 60 trades the
stock's own record dominates. 20 is a common, deliberately cautious choice, not a fitted value.
"""

BACKTEST_PRIOR = TrackPrior(
    trades=939, win_rate=41.0, average_r=0.23, source="backtest of 281 shares, 2021-2026"
)

POLICY_RECORD = PolicyRecord(
    trades=1484,
    win_rate=42.0,
    average_r=0.12,
    period="2021-2026",
    note=(
        "Every BUY the swing rules gave on 281 shares, bought at the next open with the plan's "
        "stop and first target, after costs and tax. Profitable in 2021 and 2024 only: it makes "
        "money in rising markets and loses in weak ones."
    ),
)


def build_profile(request: ProfileRequest, settings: qt.QuickTrendSettings | None = None) -> StockProfile:
    s = settings or qt.QuickTrendSettings()
    bars = sorted(request.bars, key=lambda bar: bar.date)
    stock = PulseStock(symbol=request.symbol, name=request.name, sector=request.sector, bars=bars)
    series = prepare(stock, s, Costs())
    f = qt.features(bars, s)
    c = f.close
    last = c.size - 1
    ema50, ema200 = ema(c, 50), ema(c, 200)
    rsi14 = rsi(c, 14)

    return StockProfile(
        symbol=request.symbol,
        as_of=series.dates[-1],
        last_close=float(c[last]),
        change_pct=_change(c, 1),
        performance=[Performance(label=label, sessions=n, return_pct=_change(c, n)) for label, n in PERIODS],
        range_52w=_range(f),
        volatility=_volatility(f),
        liquidity=_liquidity(f),
        trend=_trend(f, ema50, ema200, rsi14),
        read=trade_read.read(f, s),
        quick_trend=_quick_trend(series, f, s, request.prior or BACKTEST_PRIOR),
        market_filter=market_view(request.index, series.dates[-1], s),
        policy_record=POLICY_RECORD,
        chart=[
            ChartBar(
                date=series.dates[i],
                open=float(f.open[i]),
                high=float(f.high[i]),
                low=float(f.low[i]),
                close=float(c[i]),
                volume=float(f.volume[i]),
                ema21=_value(f.ema_slow[i]),
                ema50=_value(ema50[i]),
            )
            for i in range(max(0, last - CHART_BARS + 1), last + 1)
        ],
    )


# --------------------------------------------------------------------------- quick trend


def _quick_trend(
    series: StockSeries, f: qt.Features, s: qt.QuickTrendSettings, prior: TrackPrior
) -> QuickTrendView:
    trades = series.trades
    finished = [trade for trade in trades if trade.state == "closed"]
    live = next((trade for trade in trades if trade.state != "closed" and trade.state != "skipped"), None)
    view = quick_trade(series, live, s) if live is not None else None
    state: Literal["signal", "running", "exit", "none"]
    if live is None:
        state, headline = "none", "No quick-trend entry today."
    elif live.state == "enter_next_open":
        state, headline = "signal", "Signal today: buy at the next open."
    elif live.state == "exit_next_open":
        state, headline = "exit", "Running trade: sell at the next open."
    else:
        state, headline = "running", "Running trade: hold, with the stop below."

    last = f.close.size - 1
    checks = [RuleCheck(rule=c.rule, met=c.met, detail=c.detail) for c in qt.checklist(f, last, s)]
    if state == "none":
        missing = [check.rule.lower() for check in checks if not check.met]
        if missing:
            headline = f"No entry today. Missing: {missing[0]}" + (
                f" (and {len(missing) - 1} more)." if len(missing) > 1 else "."
            )

    return QuickTrendView(
        state=state,
        headline=headline,
        trade=view,
        checklist=checks,
        probability=_probability(finished, prior),
        record=scorecard(finished),
        history=sorted(
            (closed_trade(series, trade) for trade in finished), key=lambda t: t.exit_date, reverse=True
        ),
    )


def _probability(finished: list[qt.Trade], prior: TrackPrior) -> Probability:
    """Win rate blended with the market's: (wins + k * p0) / (n + k), with an 80% range.

    A stock's own record is the most relevant evidence, but on a handful of trades it is mostly
    luck. Counting the market-wide record as PRIOR_STRENGTH extra trades pulls a small sample toward
    what the setup does everywhere, and lets a long record speak for itself.
    """
    rs = [trade.r_net or 0.0 for trade in finished]
    n, wins = len(rs), sum(r > 0 for r in rs)
    k = PRIOR_STRENGTH
    p0 = prior.win_rate / 100
    estimate = (wins + k * p0) / (n + k)
    spread = 1.2816 * math.sqrt(estimate * (1 - estimate) / (n + k + 1))
    expected = (sum(rs) + k * prior.average_r) / (n + k)
    return Probability(
        estimate_pct=round(estimate * 100, 1),
        low_pct=round(max(0.0, estimate - spread) * 100, 1),
        high_pct=round(min(1.0, estimate + spread) * 100, 1),
        expected_r=round(expected, 2),
        stock_trades=n,
        stock_wins=wins,
        prior_trades=prior.trades,
        prior_win_rate=prior.win_rate,
        method=(
            f"This stock's {n} finished quick-trend trade{'s' if n != 1 else ''} ({wins} won), blended "
            f"with the market-wide {prior.win_rate:.0f}% ({prior.source}) counted as {k} trades. "
            "A win is a trade that made money after commission and tax. It describes past trades "
            "under these exact rules, not a promise about the next one."
        ),
    )


# --------------------------------------------------------------------------- measurements


def _change(c: np.ndarray, n: int) -> float | None:
    if c.size <= n or c[-1 - n] <= 0:
        return None
    return round(float(c[-1] / c[-1 - n] - 1) * 100, 2)


def _range(f: qt.Features) -> Range52 | None:
    if f.close.size < 2:
        return None
    high = float(f.high[-YEAR:].max())
    low = float(f.low[-YEAR:].min())
    c = float(f.close[-1])
    span = high - low
    return Range52(
        high=high,
        low=low,
        position_pct=round((c - low) / span * 100, 1) if span > 0 else 50.0,
        from_high_pct=round((c / high - 1) * 100, 2),
        from_low_pct=round((c / low - 1) * 100, 2),
    )


def _volatility(f: qt.Features) -> Volatility:
    c = f.close
    a = _value(f.atr[-1])
    returns = np.diff(c[-21:]) / c[-21:-1] if c.size > 21 else np.array([])
    window = c[-YEAR:]
    peak = np.maximum.accumulate(window)
    drawdown = float(((window - peak) / peak).min()) * 100 if window.size else None
    return Volatility(
        atr=round(a, 2) if a is not None else None,
        atr_pct=round(a / float(c[-1]) * 100, 2) if a is not None else None,
        daily_move_pct=round(float(np.std(returns, ddof=1)) * 100, 2) if returns.size > 2 else None,
        max_drawdown_1y_pct=round(drawdown, 2) if drawdown is not None else None,
    )


def _liquidity(f: qt.Features) -> Liquidity:
    v = f.volume[-20:]
    turnover = f.close[-20:] * v
    average_volume = float(v.mean()) if v.size else 0.0
    previous = _value(f.volume_avg[-1])
    return Liquidity(
        average_volume=round(average_volume, 0),
        average_turnover=round(float(turnover.mean()) if turnover.size else 0.0, 0),
        volume_ratio=round(float(f.volume[-1]) / previous, 2) if previous else None,
        sessions_without_trade=int((v <= 0).sum()),
    )


def _trend(f: qt.Features, ema50: np.ndarray, ema200: np.ndarray, rsi14: np.ndarray) -> TrendRead:
    c = float(f.close[-1])
    e9, e21, e50, e200 = (_value(x[-1]) for x in (f.ema_fast, f.ema_slow, ema50, ema200))
    r = _value(rsi14[-1])

    def above(level: float | None) -> bool | None:
        return None if level is None else c > level

    golden = None if e50 is None or e200 is None else e50 > e200
    parts: list[str] = []
    if e200 is not None and golden is not None:
        if c > e200 and golden:
            parts.append("Long-run uptrend: above the 200-day average, with the 50-day above it.")
        elif c < e200 and not golden:
            parts.append("Long-run downtrend: below the 200-day average, and the 50-day is under it.")
        else:
            parts.append("Long-run trend is mixed around the 200-day average.")
    if e21 is not None and e50 is not None:
        parts.append(
            "Short-term strength: above the 21- and 50-day averages."
            if c > e21 and c > e50
            else "Short-term weakness: below the 21-day average."
            if c < e21
            else "Holding above the 21-day, under the 50-day."
        )
    if r is not None:
        if r >= 70:
            parts.append(f"RSI {r:.0f}: stretched; chasing here is poor value.")
        elif r <= 30:
            parts.append(f"RSI {r:.0f}: washed out; wait for a turn before buying.")
        else:
            parts.append(f"RSI {r:.0f}: neither stretched nor washed out.")
    return TrendRead(
        ema9=_round(e9),
        ema21=_round(e21),
        ema50=_round(e50),
        ema200=_round(e200),
        rsi14=_round(r, 1),
        above_ema21=above(e21),
        above_ema50=above(e50),
        above_ema200=above(e200),
        golden_alignment=golden,
        summary=" ".join(parts) or "Not enough history to read the trend.",
    )


def _value(x: float | np.floating) -> float | None:
    value = float(x)
    return value if math.isfinite(value) else None


def _round(value: float | None, digits: int = 2) -> float | None:
    return None if value is None else round(value, digits)
