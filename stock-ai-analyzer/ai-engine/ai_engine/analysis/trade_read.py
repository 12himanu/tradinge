"""Opportunity or trap? A plain-language read of where a stock stands today (Phase 7.7).

A trader looking at a chart asks two questions before any price: *why would this go up from here*
and *how does this kind of picture usually fool people*. This module answers both with named
patterns, each defined by an exact rule on the daily bars, so the same rule can be counted over the
whole market's history.

Every pattern carries what happened after it in the past: how often the stock was higher ten
sessions later, bought at the next open and sold at the close, after commission and tax, across
281 NEPSE ordinary shares from 2021 to 2026 (`PATTERN_RECORD`, produced by `measure`). A pattern
that did not behave the way its name suggests is reported as such, not hidden.

Pure and deterministic: no I/O, no randomness.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Literal

import numpy as np

from ai_engine.analysis import quick_trend as qt
from ai_engine.analysis.indicators import ema, rsi
from ai_engine.analysis.series import FloatArray
from ai_engine.backtest.simulate import Costs, net_profit
from ai_engine.schemas.trade_read import PatternHit, PatternStats, TradeRead

Kind = Literal["opportunity", "trap"]
Verdict = Literal["opportunity", "mixed", "trap", "caution", "neutral", "avoid"]

FORWARD = 10
"""Sessions after the signal day over which a pattern's record is measured."""

LOOKBACK = 20
CIRCUIT_PCT = 9.0
"""NEPSE's daily limit is 10%; a close 9% up is effectively at the limit."""


@dataclass(frozen=True, slots=True)
class Pattern:
    key: str
    kind: Kind
    title: str
    why: str
    """What it means, in one or two sentences a new trader can follow."""
    action: str
    """What to do about it."""


PATTERNS: dict[str, Pattern] = {
    p.key: p
    for p in (
        Pattern(
            "early_turn",
            "opportunity",
            "Early trend turn",
            "The 9-day average just crossed above the 21-day with real volume, and the price is "
            "above where it was a month and three months ago. This is the first leg of a new swing, "
            "not the end of an old one.",
            "This is the quick-trend entry: buy at the next open with the stop on the ticket.",
        ),
        Pattern(
            "pullback_uptrend",
            "opportunity",
            "Pullback in an uptrend",
            "The long-run trend is up (above the 200-day, 50-day over 200-day) and the price has "
            "dipped back to its 21-day average and held. Buyers in a rising stock tend to defend "
            "this area, and the stop can sit just under it.",
            "Buy only once a day closes back up; put the stop under the dip's low.",
        ),
        Pattern(
            "volume_breakout",
            "opportunity",
            "Breakout with volume",
            "Today closed above the highest price of the last 20 sessions, near the day's high, on "
            "at least 1.5× normal volume. Sellers who were waiting at that level have been absorbed.",
            "A first pullback toward the old high is the safer entry; it should now act as a floor.",
        ),
        Pattern(
            "leader",
            "opportunity",
            "Market leader",
            "Within 10% of its 52-week high while in a long-run uptrend. Stocks making new highs "
            "have no trapped holders above them waiting to sell at break-even.",
            "Favour these when buying; size normally, stop under the last swing low.",
        ),
        Pattern(
            "weak_breakout",
            "trap",
            "Breakout without buyers",
            "The price is above its 20-session high, but on below-average volume. Without fresh "
            "buyers a breakout often slips back under the old high and traps whoever bought it.",
            "Wait for a day that holds above the high on strong volume before buying.",
        ),
        Pattern(
            "rejected_high",
            "trap",
            "Rejected at the high",
            "The day traded above the 20-session high but closed back below it, in the lower half "
            "of its range. Sellers were waiting up there and won the day.",
            "Do not buy the next morning on hope; let it prove itself with a close above the high.",
        ),
        Pattern(
            "stretched",
            "trap",
            "Stretched: late to the move",
            "The price is far above its 21-day average (more than 3 normal days' range) or RSI is "
            "75 or more. Moves like this often pause or pull back; buying now means a wide stop or "
            "buying near the top.",
            "If you hold it, tighten the stop. If you don't, wait for a pullback to the 21-day.",
        ),
        Pattern(
            "at_circuit",
            "trap",
            "Closed near the daily limit",
            "Up 9% or more today, close to NEPSE's 10% limit. The next open is often a gap up on "
            "excitement, which is exactly where late buyers get filled at the worst price.",
            "Don't place a market order for tomorrow's open. If you want in, use a limit near today's close.",
        ),
        Pattern(
            "falling_knife",
            "trap",
            "Falling knife",
            "In a long-run downtrend and down more than 10% in a month, still under the 21-day "
            "average. It looks cheap, but cheap stocks in downtrends usually get cheaper before they "
            "turn.",
            "Wait for a higher low and a close back above the 21-day average before buying.",
        ),
        Pattern(
            "dead_cat",
            "trap",
            "Bounce inside a downtrend",
            "Up 8% or more in a week, but still under a falling 50-day average in a long-run "
            "downtrend. These bounces usually stall where the last buyers are waiting to get out.",
            "Treat it as a chance for holders to sell, not a new trend, until it reclaims the 50-day.",
        ),
        Pattern(
            "long_downtrend",
            "trap",
            "Long-run downtrend",
            "Below its 200-day average, with the 50-day under it too. Every rally has to push "
            "through people who bought higher and want their money back.",
            "Only quick trades with a firm stop and a smaller size; the bigger move is still down "
            "until it reclaims the 200-day.",
        ),
        Pattern(
            "distribution",
            "trap",
            "Heavy selling near the top",
            "A down day on twice the normal volume within 5% of the 20-session high. Large holders "
            "may be selling into strength.",
            "Avoid new buys for a few sessions; if you hold, move the stop up under the recent low.",
        ),
        Pattern(
            "thin",
            "trap",
            "Thin trading",
            "Less than NPR 2 million a day changes hands, or several recent days had no trades. Easy "
            "to buy, hard to sell at your price, and the chart is easy to push around.",
            "Keep the position small, use limit orders, and expect the stop to fill worse than set.",
        ),
    )
}


# --------------------------------------------------------------------------- measured records

BASELINE = PatternStats(
    cases=430267, higher_pct=41.4, average_pct=-0.23, median_pct=-1.15, worst_decile_pct=-8.19
)
"""Every stock and every day: buying at random for 10 sessions lost money after costs."""

PATTERN_RECORD: dict[str, PatternStats] = {
    "early_turn": PatternStats(
        cases=1162, higher_pct=42.3, average_pct=0.36, median_pct=-1.21, worst_decile_pct=-7.74
    ),
    "pullback_uptrend": PatternStats(
        cases=39657, higher_pct=41.2, average_pct=-0.19, median_pct=-1.22, worst_decile_pct=-8.17
    ),
    "volume_breakout": PatternStats(
        cases=9712, higher_pct=45.1, average_pct=0.6, median_pct=-1.03, worst_decile_pct=-9.82
    ),
    "leader": PatternStats(
        cases=71045, higher_pct=48.0, average_pct=1.13, median_pct=-0.31, worst_decile_pct=-8.26
    ),
    "weak_breakout": PatternStats(
        cases=3129, higher_pct=50.0, average_pct=2.7, median_pct=0.0, worst_decile_pct=-8.77
    ),
    "rejected_high": PatternStats(
        cases=14143, higher_pct=43.5, average_pct=0.55, median_pct=-1.15, worst_decile_pct=-8.48
    ),
    "stretched": PatternStats(
        cases=18557, higher_pct=49.6, average_pct=1.6, median_pct=-0.09, worst_decile_pct=-10.24
    ),
    "at_circuit": PatternStats(
        cases=4032, higher_pct=39.9, average_pct=-0.52, median_pct=-3.11, worst_decile_pct=-15.2
    ),
    "falling_knife": PatternStats(
        cases=20658, higher_pct=43.3, average_pct=-0.6, median_pct=-1.13, worst_decile_pct=-9.81
    ),
    "dead_cat": PatternStats(
        cases=1749, higher_pct=38.9, average_pct=-0.02, median_pct=-2.26, worst_decile_pct=-9.46
    ),
    "long_downtrend": PatternStats(
        cases=152646, higher_pct=38.9, average_pct=-0.63, median_pct=-1.32, worst_decile_pct=-7.52
    ),
    "distribution": PatternStats(
        cases=7037, higher_pct=44.9, average_pct=0.9, median_pct=-0.68, worst_decile_pct=-7.23
    ),
    "thin": PatternStats(
        cases=149108, higher_pct=44.3, average_pct=0.43, median_pct=-0.8, worst_decile_pct=-7.26
    ),
}
"""From `measure` over 267 shares with 120+ bars, 2020-07 to 2026-11 (scripts: P7-30)."""


@dataclass(frozen=True, slots=True)
class Context:
    """Every array the rules need, computed once per stock."""

    f: qt.Features
    ema50: FloatArray
    ema200: FloatArray
    rsi14: FloatArray
    high_prior: FloatArray
    """Highest high of the LOOKBACK sessions before each bar."""
    high_year: FloatArray
    zero_days: FloatArray
    """Sessions with no volume among the last LOOKBACK, including today."""


def context(f: qt.Features) -> Context:
    n = f.close.size
    high_prior = np.full(n, np.nan)
    high_year = np.full(n, np.nan)
    zero = (f.volume <= 0).astype(np.float64)
    zero_days = np.full(n, np.nan)
    cum = np.concatenate(([0.0], np.cumsum(zero)))
    for i in range(n):
        if i >= LOOKBACK:
            high_prior[i] = f.high[i - LOOKBACK : i].max()
        high_year[i] = f.high[max(0, i - 249) : i + 1].max()
        lo = max(0, i - LOOKBACK + 1)
        zero_days[i] = cum[i + 1] - cum[lo]
    return Context(
        f=f,
        ema50=ema(f.close, 50),
        ema200=ema(f.close, 200),
        rsi14=rsi(f.close, 14),
        high_prior=high_prior,
        high_year=high_year,
        zero_days=zero_days,
    )


def detect(ctx: Context, i: int, settings: qt.QuickTrendSettings | None = None) -> list[str]:
    """The pattern keys that hold on the close of bar `i`."""
    s = settings or qt.QuickTrendSettings()
    f = ctx.f
    if i < 60 or i >= f.close.size:
        return []
    c, h, lo = f.close[i], f.high[i], f.low[i]
    prev = f.close[i - 1]
    a = f.atr[i]
    e21, e50, e200 = f.ema_slow[i], ctx.ema50[i], ctx.ema200[i]
    r = ctx.rsi14[i]
    vavg = f.volume_avg[i]
    vol_ratio = f.volume[i] / vavg if np.isfinite(vavg) and vavg > 0 else math.nan
    hi20 = ctx.high_prior[i]
    span = h - lo
    upper = (c - lo) / span if span > 0 else 0.5
    day_pct = (c / prev - 1) * 100 if prev > 0 else 0.0
    month = (c / f.close[i - 20] - 1) * 100 if f.close[i - 20] > 0 else 0.0
    week = (c / f.close[i - 5] - 1) * 100 if f.close[i - 5] > 0 else 0.0
    long_ok = i >= 200 and np.isfinite(e200)
    uptrend = long_ok and c > e200 and e50 > e200
    downtrend = long_ok and c < e200 and e50 < e200
    finite = np.isfinite(a) and a > 0 and np.isfinite(e21)

    hits: list[str] = []
    if qt.signal_at(f, i, s) is not None:
        hits.append("early_turn")
    if uptrend and finite and lo <= e21 + 0.25 * a and c > e21 and np.isfinite(r) and 40 <= r <= 60:
        hits.append("pullback_uptrend")
    circuit = day_pct >= CIRCUIT_PCT
    # A day at the limit is read as that alone: it is the more specific, measured pattern.
    if np.isfinite(hi20) and c > hi20 and not circuit:
        if np.isfinite(vol_ratio) and vol_ratio >= 1.5 and upper >= 0.7:
            hits.append("volume_breakout")
        elif np.isfinite(vol_ratio) and vol_ratio < 1.0:
            hits.append("weak_breakout")
    if np.isfinite(hi20) and h > hi20 and c < hi20 and upper < 0.5:
        hits.append("rejected_high")
    if uptrend and np.isfinite(ctx.high_year[i]) and c >= 0.9 * ctx.high_year[i]:
        hits.append("leader")
    if not circuit and ((finite and c > e21 + 3 * a) or (np.isfinite(r) and r >= 75)):
        hits.append("stretched")
    if circuit:
        hits.append("at_circuit")
    if downtrend:
        hits.append("long_downtrend")
    if downtrend and month <= -10 and np.isfinite(e21) and c < e21:
        hits.append("falling_knife")
    if downtrend and week >= 8 and c < e50 and e50 < ctx.ema50[i - 5]:
        hits.append("dead_cat")
    if c < prev and np.isfinite(vol_ratio) and vol_ratio >= 2.0 and np.isfinite(hi20) and c >= 0.95 * hi20:
        hits.append("distribution")
    turnover = f.turnover_avg[i]
    if (np.isfinite(turnover) and turnover < s.min_turnover) or ctx.zero_days[i] >= 3:
        hits.append("thin")
    return hits


def forward_return(f: qt.Features, i: int, costs: Costs, sessions: int = FORWARD) -> float | None:
    """Buy at the next open, sell at the close `sessions` later, net of commission and tax (%)."""
    entry_index, exit_index = i + 1, i + sessions
    if exit_index >= f.close.size:
        return None
    entry = float(f.open[entry_index])
    if entry <= 0:
        return None
    sold_on = f.dates[exit_index] if exit_index < len(f.dates) else None
    return net_profit(entry, float(f.close[exit_index]), costs, sold_on=sold_on) / entry * 100


# --------------------------------------------------------------------------- today's read

Effect = Literal["tailwind", "headwind", "no_edge"]

EDGE_PCT = 0.3
"""How far a pattern's average must sit from an average day's before it counts as an edge."""


def effect(pattern: Pattern, stats: PatternStats | None, baseline: PatternStats | None) -> Effect:
    """What the pattern actually did on NEPSE, against an average day, whatever its name says.

    Thin trading is always a headwind: its measured record assumes a fill at the close, which a
    thinly traded stock rarely gives, so the number flatters it.
    """
    if pattern.key == "thin":
        return "headwind"
    if stats is None or baseline is None:
        return "headwind" if pattern.kind == "trap" else "no_edge"
    edge = stats.average_pct - baseline.average_pct
    if edge <= -EDGE_PCT or stats.median_pct - baseline.median_pct <= -0.75:
        return "headwind"
    if edge >= EDGE_PCT and stats.higher_pct >= baseline.higher_pct:
        return "tailwind"
    return "no_edge"


def _lesson(pattern: Pattern, measured: Effect) -> str | None:
    if pattern.key == "thin":
        return (
            "Its past returns look fine only because they assume you sold at the closing price. In "
            "thin stocks you usually can't, so treat the number as better than you would get."
        )
    if pattern.kind == "trap" and measured == "tailwind":
        return (
            "Textbooks call this a trap, but on NEPSE it has more often kept going: strength tends "
            "to carry on here. Don't fight it; just keep a stop."
        )
    if pattern.kind == "opportunity" and measured == "no_edge":
        return (
            "A textbook favourite, but on NEPSE it has not beaten an average day on its own. Treat "
            "it as a reason to look, not a reason to buy."
        )
    if pattern.kind == "opportunity" and measured == "headwind":
        return "On NEPSE this has done worse than an average day. Don't rely on it."
    return None


def _risk_note(stats: PatternStats | None, baseline: PatternStats | None) -> str | None:
    if stats is None or baseline is None:
        return None
    if stats.worst_decile_pct - baseline.worst_decile_pct <= -2:
        return (
            f"Bigger swings: one case in ten lost {abs(stats.worst_decile_pct):.1f}% or more in "
            f"{FORWARD} sessions (an average day: {abs(baseline.worst_decile_pct):.1f}%). Size down "
            "and use the stop."
        )
    return None


def read(
    f: qt.Features,
    settings: qt.QuickTrendSettings | None = None,
    record: dict[str, PatternStats] | None = None,
    baseline: PatternStats | None = None,
) -> TradeRead:
    """Today's patterns, what each has meant on NEPSE, and a verdict, for the last bar."""
    ctx = context(f)
    i = f.close.size - 1
    record = PATTERN_RECORD if record is None else record
    baseline = BASELINE if baseline is None else baseline
    hits: list[PatternHit] = []
    for key in detect(ctx, i, settings):
        pattern = PATTERNS[key]
        stats = record.get(key)
        measured = effect(pattern, stats, baseline)
        hits.append(
            PatternHit(
                key=key,
                kind=pattern.kind,
                effect=measured,
                title=pattern.title,
                why=pattern.why,
                action=(
                    "Don't skip it for this alone: buy only on your own setup and keep the stop."
                    if pattern.kind == "trap" and measured == "tailwind"
                    else pattern.action
                ),
                lesson=_lesson(pattern, measured),
                risk_note=_risk_note(stats, baseline),
                record=stats,
            )
        )
    order = {"headwind": 0, "tailwind": 1, "no_edge": 2}
    hits.sort(key=lambda hit: (order[hit.effect], hit.key in BACKGROUND))
    verdict, headline = _verdict(hits)
    return TradeRead(
        verdict=verdict,
        headline=headline,
        hits=hits,
        baseline=baseline,
        forward_sessions=FORWARD,
        method=(
            "Each pattern is an exact rule on the daily bars. Its record counts every day that rule "
            f"held on 267 NEPSE shares from mid-2020 to 2026: bought at the next open, sold at the "
            f"close {FORWARD} sessions later, after 0.4% commission each way and the gains tax "
            "in force on the sale date (7.5% for most of the history, 5% since 22 Sep 2026), "
            "with no stop. Neighbouring days overlap, so the counts overstate how independent the "
            "cases are. A pattern only matters if it beats the 'any day' line."
        ),
    )


BACKGROUND = frozenset({"long_downtrend", "thin"})
"""Headwinds that describe the stock's condition rather than a trap sprung today."""


def _verdict(hits: list[PatternHit]) -> tuple[Verdict, str]:
    tail = [hit for hit in hits if hit.effect == "tailwind"]
    head = [hit for hit in hits if hit.effect == "headwind"]
    acute = [hit for hit in head if hit.key not in BACKGROUND]
    if acute and not tail:
        return "trap", f"Trap risk: {acute[0].title.lower()}. {acute[0].action}"
    if tail and head:
        worst = (acute or head)[0]
        return (
            "mixed",
            f"Mixed: {tail[0].title.lower()}, but {worst.title.lower()}. If you take it, use the "
            "stop and a smaller size.",
        )
    if tail:
        names = " and ".join(hit.title.lower() for hit in tail[:2])
        return "opportunity", f"Opportunity: {names}. Nothing that has trapped buyers on NEPSE is showing."
    if any(hit.key == "thin" for hit in head):
        return "avoid", "Too thinly traded: getting out at your price is the real risk here."
    if head:
        return (
            "caution",
            f"Caution: {head[0].title.lower()}. Rallies in this condition have tended to fade; "
            "wait for a clear turn before buying.",
        )
    if hits:
        return "neutral", "Nothing with a real edge: the patterns showing have not beaten an average day."
    return "neutral", "No clear edge today: none of the patterns is showing."


# --------------------------------------------------------------------------- measurement


def measure(
    stocks: list[qt.Features], settings: qt.QuickTrendSettings | None = None, costs: Costs | None = None
) -> tuple[PatternStats, dict[str, PatternStats]]:
    """Count every pattern over every stock and day, with the 10-session forward result."""
    costs = costs or Costs()
    every: list[float] = []
    by_key: dict[str, list[float]] = {key: [] for key in PATTERNS}
    for f in stocks:
        ctx = context(f)
        for i in range(60, f.close.size - FORWARD):
            result = forward_return(f, i, costs)
            if result is None:
                continue
            every.append(result)
            for key in detect(ctx, i, settings):
                by_key[key].append(result)
    return _stats(every), {key: _stats(values) for key, values in by_key.items() if values}


def _stats(values: list[float]) -> PatternStats:
    a = np.array(values, dtype=np.float64)
    return PatternStats(
        cases=int(a.size),
        higher_pct=round(float((a > 0).mean()) * 100, 1),
        average_pct=round(float(a.mean()), 2),
        median_pct=round(float(np.median(a)), 2),
        worst_decile_pct=round(float(np.percentile(a, 10)), 2),
    )
