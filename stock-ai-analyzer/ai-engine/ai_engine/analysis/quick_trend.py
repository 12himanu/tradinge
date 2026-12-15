"""Quick trend: catch a short move early, keep the loss small, and get out fast (Phase 7.5).

The one setup that held up when tested over 281 NEPSE shares from 2021 to 2026, after costs,
capital-gains tax and T+2 settlement (docs/planning/phase-7-expert-advisor.md, P7-20):

- **Daily trigger (early entry):** the 9-day EMA crosses above the 21-day EMA today and the close
  is above the 9-day EMA. This fires on the first days of a new swing, not after it has run.
- **Bigger trend agrees:** the close is above where it was 20 sessions ago (about a month) and
  60 sessions ago (about three months). Without this the crossover lost money in every test.
- **Real buying:** today's volume is at least 1.2x the 20-session average.
- **Tradeable:** the average daily turnover over 20 sessions is at least NPR 2 million.
- **Small, defined loss:** the stop goes under the signal day's low, or 1 ATR under the close if
  that is lower, minus a 0.1 ATR buffer. A signal whose stop would be more than 8% away is skipped.
- **Fast exit:** a limit sell at 3R; the stop moves to the entry once a close is 1R up; whatever
  is left is sold after 15 sessions.

Tested: 939 trades, 41% winners, +0.23R per trade on average (winners about +2.1R, losers about
-1.1R), profitable in 5 of 6 years; +0.16R on 2024-2026, which was not used to choose the rule.
Only 25 of 68 months made money and the worst run of losses summed to 88R: a few months make the
year, which is how trend-following works. Risk 0.25-0.5% of the account per trade.

Everything here is pure and deterministic. The live pulse and the backtest both call it, so what
the app shows is exactly what was tested.
"""

from __future__ import annotations

import bisect
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from typing import Literal

import numpy as np

from ai_engine.analysis.indicators import atr, ema
from ai_engine.analysis.series import FloatArray
from ai_engine.backtest.simulate import Costs, net_profit
from ai_engine.schemas.analysis import Bar

TradeState = Literal["enter_next_open", "skipped", "open", "exit_next_open", "closed"]
ExitReason = Literal["stop", "target", "time"]
MarketStatus = Literal["strong", "weak", "unknown"]


@dataclass(frozen=True, slots=True)
class QuickTrendSettings:
    fast_ema: int = 9
    slow_ema: int = 21
    month_sessions: int = 20
    quarter_sessions: int = 60
    min_volume_ratio: float = 1.2
    min_turnover: float = 2_000_000.0
    atr_period: int = 14
    stop_atr: float = 1.0
    stop_buffer_atr: float = 0.1
    max_stop_pct: float = 8.0
    target_r: float = 3.0
    breakeven_at_r: float = 1.0
    horizon: int = 15
    settlement_days: int = 2
    market_sessions: int = 120
    """The NEPSE index must be up over this many sessions for full size (P7-13c)."""
    weak_size_factor: float = 0.5
    """Position size multiplier for a signal taken while the index is down over `market_sessions`."""
    index_stale_days: int = 7
    """An index bar older than this (calendar days) before the market's last bar is not used."""

    @property
    def warmup(self) -> int:
        """First bar index a signal can fire on."""
        return max(self.quarter_sessions, self.slow_ema, self.atr_period + 1, 21)


@dataclass(frozen=True, slots=True)
class Features:
    """Per-bar arrays, computed once per stock."""

    open: FloatArray
    high: FloatArray
    low: FloatArray
    close: FloatArray
    volume: FloatArray
    ema_fast: FloatArray
    ema_slow: FloatArray
    atr: FloatArray
    volume_avg: FloatArray
    """Average volume of the 20 sessions *before* each bar."""
    turnover_avg: FloatArray
    """Average close x volume of the 20 sessions before each bar."""
    dates: tuple[date, ...] = ()
    """Session dates, when known: a sale pays the capital gains tax in force on its date."""


@dataclass(frozen=True, slots=True)
class Signal:
    index: int
    close: float
    stop: float
    """Where the trade is wrong: sell at the next open after a daily close at or below this."""
    target: float
    """Indicative: 3R above today's close. The live target is re-priced on the actual fill."""
    risk_pct: float
    atr: float
    volume_ratio: float
    month_return_pct: float
    quarter_return_pct: float
    turnover_avg: float


@dataclass(frozen=True, slots=True)
class Trade:
    """One signal followed to today's bar: still waiting, open, due to be sold, or finished."""

    signal: Signal
    state: TradeState
    entry_index: int | None = None
    entry: float | None = None
    initial_stop: float | None = None
    stop: float | None = None
    """The stop as it stands now (moved to the entry once the trade is 1R up)."""
    target: float | None = None
    last_index: int | None = None
    last_close: float | None = None
    r_now: float | None = None
    """Open trades: unrealised R at the last close, before costs."""
    exit_index: int | None = None
    exit_price: float | None = None
    reason: ExitReason | None = None
    r_net: float | None = None
    return_pct: float | None = None
    sessions_held: int = 0
    sessions_left: int = 0
    breakeven: bool = False
    sellable: bool = False


def _day(f: Features, i: int) -> date | None:
    return f.dates[i] if i < len(f.dates) else None


def _days_between(f: Features, start: int, end: int) -> int | None:
    first, last = _day(f, start), _day(f, end)
    return (last - first).days if first and last else None


def features(bars: list[Bar], settings: QuickTrendSettings | None = None) -> Features:
    s = settings or QuickTrendSettings()
    o = np.array([bar.open for bar in bars], dtype=np.float64)
    h = np.array([bar.high for bar in bars], dtype=np.float64)
    lo = np.array([bar.low for bar in bars], dtype=np.float64)
    c = np.array([bar.close for bar in bars], dtype=np.float64)
    v = np.array([bar.volume or 0.0 for bar in bars], dtype=np.float64)
    return Features(
        open=o,
        high=h,
        low=lo,
        close=c,
        volume=v,
        ema_fast=ema(c, s.fast_ema),
        ema_slow=ema(c, s.slow_ema),
        atr=atr(h, lo, c, s.atr_period),
        volume_avg=_trailing_mean(v, 20),
        turnover_avg=_trailing_mean(c * v, 20),
        dates=tuple(bar.date.date() for bar in bars),
    )


def signal_at(f: Features, i: int, settings: QuickTrendSettings | None = None) -> Signal | None:
    """The setup on the close of bar `i`, or None."""
    s = settings or QuickTrendSettings()
    if i < s.warmup or i >= f.close.size:
        return None
    c = f.close
    values = (f.ema_fast[i], f.ema_slow[i], f.ema_fast[i - 1], f.ema_slow[i - 1], f.atr[i])
    if not all(np.isfinite(values)) or f.atr[i] <= 0:
        return None
    crossed = f.ema_fast[i] > f.ema_slow[i] and f.ema_fast[i - 1] <= f.ema_slow[i - 1]
    if not (crossed and c[i] > f.ema_fast[i]):
        return None
    month_ago, quarter_ago = c[i - s.month_sessions], c[i - s.quarter_sessions]
    if not (c[i] > month_ago and c[i] > quarter_ago):
        return None
    volume_avg = f.volume_avg[i]
    if not (np.isfinite(volume_avg) and volume_avg > 0 and f.volume[i] >= s.min_volume_ratio * volume_avg):
        return None
    turnover = f.turnover_avg[i]
    if not (np.isfinite(turnover) and turnover >= s.min_turnover):
        return None
    a = float(f.atr[i])
    stop = min(float(f.low[i]), float(c[i]) - s.stop_atr * a) - s.stop_buffer_atr * a
    close = float(c[i])
    risk_pct = (close - stop) / close * 100
    if stop <= 0 or risk_pct > s.max_stop_pct:
        return None
    return Signal(
        index=i,
        close=close,
        stop=round(stop, 2),
        target=round(close + s.target_r * (close - stop), 2),
        risk_pct=round(risk_pct, 2),
        atr=round(a, 2),
        volume_ratio=round(float(f.volume[i] / volume_avg), 2),
        month_return_pct=round((close / month_ago - 1) * 100, 2),
        quarter_return_pct=round((close / quarter_ago - 1) * 100, 2),
        turnover_avg=round(float(turnover), 0),
    )


def follow(
    f: Features,
    signal: Signal,
    settings: QuickTrendSettings | None = None,
    costs: Costs | None = None,
) -> Trade:
    """Walk a signal forward over the bars that exist, exactly as `simulate` scores it.

    A finished trade matches `simulate(..., breakeven_at_r=...)` to the cent. A trade still running
    on the last bar says what to do at the next open: hold, or sell.
    """
    s = settings or QuickTrendSettings()
    costs = costs or Costs()
    last = f.close.size - 1
    e = signal.index + 1
    if e > last:
        return Trade(signal=signal, state="enter_next_open", stop=signal.stop, target=signal.target)

    entry = float(f.open[e])
    risk = entry - signal.stop
    if entry <= signal.stop or risk / entry * 100 > s.max_stop_pct:
        return Trade(signal=signal, state="skipped", entry_index=e, entry=entry)
    target = entry + s.target_r * risk
    horizon_end = e + s.horizon - 1
    first_sellable = e + s.settlement_days
    stop = signal.stop
    stop_closed = False

    def closed(k: int, price: float, reason: ExitReason) -> Trade:
        profit = net_profit(entry, price, costs, sold_on=_day(f, k), held_days=_days_between(f, e, k))
        return Trade(
            signal=signal,
            state="closed",
            entry_index=e,
            entry=round(entry, 2),
            initial_stop=signal.stop,
            stop=round(stop, 2),
            target=round(target, 2),
            exit_index=k,
            exit_price=round(price, 2),
            reason=reason,
            r_net=round(profit / risk, 4),
            return_pct=round(profit / entry * 100, 4),
            sessions_held=k - e + 1,
            breakeven=stop >= entry,
        )

    for k in range(e, min(horizon_end, last) + 1):
        sellable = k >= first_sellable
        if sellable and stop_closed:
            return closed(k, float(f.open[k]), "stop")
        if sellable and f.open[k] >= target:
            return closed(k, float(f.open[k]), "target")
        if sellable and f.high[k] >= target:
            return closed(k, target, "target")
        if f.close[k] <= stop:
            stop_closed = True
        if f.close[k] >= entry + s.breakeven_at_r * risk:
            stop = max(stop, entry)
        if k == horizon_end and k < last and k >= first_sellable:
            # Horizon reached before today: the backtest sells at that close.
            return closed(k, float(f.close[k]), "stop" if stop_closed else "time")

    # Still running on the last bar we have: say what to do at the next open.
    due = stop_closed or last >= horizon_end
    return Trade(
        signal=signal,
        state="exit_next_open" if due else "open",
        entry_index=e,
        entry=round(entry, 2),
        initial_stop=signal.stop,
        stop=round(stop, 2),
        target=round(target, 2),
        last_index=last,
        last_close=float(f.close[last]),
        r_now=round((float(f.close[last]) - entry) / risk, 2),
        reason=("stop" if stop_closed else "time") if due else None,
        sessions_held=last - e + 1,
        sessions_left=max(0, horizon_end - last),
        breakeven=stop >= entry,
        sellable=last + 1 >= first_sellable,
    )


def replay(
    bars: list[Bar],
    settings: QuickTrendSettings | None = None,
    costs: Costs | None = None,
    *,
    from_index: int = 0,
) -> list[Trade]:
    """Every signal from `from_index` on, one position at a time, each followed to today."""
    s = settings or QuickTrendSettings()
    f = features(bars, s)
    trades: list[Trade] = []
    i = max(from_index, s.warmup)
    while i < f.close.size:
        signal = signal_at(f, i, s)
        if signal is None:
            i += 1
            continue
        trade = follow(f, signal, s, costs)
        trades.append(trade)
        if trade.state == "closed" and trade.exit_index is not None:
            i = trade.exit_index + 1
        elif trade.state == "skipped":
            i += 1
        else:
            break  # still waiting or running on the last bar: nothing after it can be taken
    return trades


def _trailing_mean(values: FloatArray, period: int) -> FloatArray:
    """Mean of the `period` values before each index (today excluded); NaN until there are enough."""
    out = np.full(values.size, np.nan)
    if values.size <= period:
        return out
    cumulative = np.cumsum(np.insert(values, 0, 0.0))
    out[period:] = (cumulative[period:-1] - cumulative[: -period - 1]) / period
    return out


@dataclass(frozen=True, slots=True)
class Check:
    rule: str
    met: bool
    detail: str


def checklist(f: Features, i: int, settings: QuickTrendSettings | None = None) -> list[Check]:
    """Each entry rule on bar `i`, met or not, with the number behind it.

    All checks met is exactly `signal_at(...) is not None`: the page shows a trader which piece is
    missing rather than only "no signal".
    """
    s = settings or QuickTrendSettings()
    if i < s.warmup or not np.isfinite(f.atr[i]) or not np.isfinite(f.ema_slow[i - 1]):
        return [Check("Enough history", False, f"Needs at least {s.warmup + 1} daily bars.")]
    c = float(f.close[i])
    fast, slow = float(f.ema_fast[i]), float(f.ema_slow[i])
    crossed = fast > slow and f.ema_fast[i - 1] <= f.ema_slow[i - 1]
    if crossed:
        cross_detail = f"Crossed today: {s.fast_ema}-day {fast:,.2f} over {s.slow_ema}-day {slow:,.2f}."
    elif fast > slow:
        cross_detail = (
            f"Already above ({fast:,.2f} vs {slow:,.2f}): the early entry has passed. Wait for a dip "
            f"below and a fresh cross."
        )
    else:
        gap = (slow - fast) / slow * 100
        cross_detail = f"{s.fast_ema}-day {fast:,.2f} is {gap:.2f}% under the {s.slow_ema}-day {slow:,.2f}."
    month, quarter = (
        float(c / f.close[i - s.month_sessions] - 1) * 100,
        float(c / f.close[i - s.quarter_sessions] - 1) * 100,
    )
    volume_avg = float(f.volume_avg[i]) if np.isfinite(f.volume_avg[i]) else 0.0
    ratio = float(f.volume[i] / volume_avg) if volume_avg > 0 else 0.0
    turnover = float(f.turnover_avg[i]) if np.isfinite(f.turnover_avg[i]) else 0.0
    a = float(f.atr[i])
    stop = min(float(f.low[i]), c - s.stop_atr * a) - s.stop_buffer_atr * a
    risk_pct = (c - stop) / c * 100
    return [
        Check(f"{s.fast_ema}-day average crosses above the {s.slow_ema}-day today", crossed, cross_detail),
        Check(f"Close above the {s.fast_ema}-day average", c > fast, f"Close {c:,.2f} vs {fast:,.2f}."),
        Check(f"Up over {s.month_sessions} sessions (a month)", month > 0, f"{month:+.2f}%."),
        Check(f"Up over {s.quarter_sessions} sessions (a quarter)", quarter > 0, f"{quarter:+.2f}%."),
        Check(
            f"Volume at least {s.min_volume_ratio:g}× its 20-session average",
            ratio >= s.min_volume_ratio,
            f"{ratio:.2f}×.",
        ),
        Check(
            f"Turnover at least NPR {s.min_turnover / 1e6:g}M a day",
            turnover >= s.min_turnover,
            f"NPR {turnover / 1e6:.1f}M a day on average.",
        ),
        Check(
            f"Stop within {s.max_stop_pct:g}% of the price",
            0 < risk_pct <= s.max_stop_pct,
            f"Stop would be {stop:,.2f}, {risk_pct:.2f}% away.",
        ),
    ]


# --------------------------------------------------------------------------- market filter (P7-13c)


@dataclass(frozen=True, slots=True)
class MarketFilter:
    """Is the NEPSE index behind the setup? Decides full or reduced size, never whether to signal.

    Research over 2021-2026 (docs/planning/phase-7-expert-advisor.md, P7-13c): quick-trend trades
    taken while the index was up over 120 sessions averaged +0.34R (667 trades); those taken while
    it was down averaged -0.19R (212). On 2024-2026 the down-market trades lost -0.32R each. Month by
    month the difference is suggestive (t 1.5), not proven, so a weak market halves the size rather
    than blocking the signal, and the weekly re-test keeps measuring both sides.
    """

    status: MarketStatus
    index_as_of: date | None
    index_close: float | None
    index_return_pct: float | None
    sessions: int
    size_factor: float
    reason: str


def index_return(
    dates: Sequence[date],
    closes: Sequence[float],
    day: date,
    sessions: int,
    stale_days: int = 7,
) -> tuple[int, float] | None:
    """(position, return over `sessions`) of the last index close on or before `day`.

    None when there is no close within `stale_days` of `day` or too little history before it. Only
    closes up to `day` are read, so a backtest using it never looks ahead.
    """
    at = bisect.bisect_right(dates, day) - 1
    if at < sessions or (day - dates[at]).days > stale_days:
        return None
    before = closes[at - sessions]
    if before <= 0:
        return None
    return at, closes[at] / before - 1


def market_filter(
    dates: Sequence[date],
    closes: Sequence[float],
    as_of: date,
    settings: QuickTrendSettings | None = None,
) -> MarketFilter:
    """The index backdrop on the market's last close (`as_of`). Index series sorted oldest first."""
    s = settings or QuickTrendSettings()
    found = index_return(dates, closes, as_of, s.market_sessions, s.index_stale_days)
    if found is None:
        last = dates[-1] if dates else None
        why = (
            "No NEPSE index bars were sent."
            if last is None
            else f"The NEPSE index's last bar is {last.isoformat()}, too old or too short to read."
        )
        return MarketFilter(
            status="unknown",
            index_as_of=last,
            index_close=closes[-1] if closes else None,
            index_return_pct=None,
            sessions=s.market_sessions,
            size_factor=1.0,
            reason=f"{why} Size is not reduced, but check the market yourself before buying.",
        )
    at, change = found
    pct = round(change * 100, 2)
    if change > 0:
        return MarketFilter(
            status="strong",
            index_as_of=dates[at],
            index_close=closes[at],
            index_return_pct=pct,
            sessions=s.market_sessions,
            size_factor=1.0,
            reason=(
                f"NEPSE is up {pct:+.2f}% over {s.market_sessions} sessions. Quick-trend trades taken "
                f"in markets like this averaged +0.34R from 2021 to 2026: full size."
            ),
        )
    return MarketFilter(
        status="weak",
        index_as_of=dates[at],
        index_close=closes[at],
        index_return_pct=pct,
        sessions=s.market_sessions,
        size_factor=s.weak_size_factor,
        reason=(
            f"NEPSE is {pct:+.2f}% over {s.market_sessions} sessions. Quick-trend trades taken while "
            f"the index was down averaged -0.19R from 2021 to 2026 (-0.32R on 2024-2026): take new "
            f"signals at {s.weak_size_factor:g}× size, or skip them."
        ),
    )
