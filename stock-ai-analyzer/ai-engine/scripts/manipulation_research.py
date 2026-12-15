"""Phase 9 research: pump-and-dump patterns, early entry on broker accumulation, trading before news.

Standalone, like `broker_research.py`: exported CSVs in, a plain-text report out. Nothing in the
app reads it. A study's verdict decides whether its idea may become a signal (P9-05) or stays a
warning (everything else). Monthly verdicts throughout; pooling every share-day lets a few wild
months pass for an edge (P7-13c).

Inputs (psql \\copy exports; see docs/planning/phase-9-broker-intelligence.md):
  bars.csv    stock_id,session,open,high,low,close,volume     ordinary shares, full history
  index.csv   session,close                                   the NEPSE index
  flows.csv   stock_id,session,broker_no,buy_quantity,sell_quantity
  news.csv    stock_id,published_npt,tags                     linked items; published_npt is local
  trades.csv  stock_id,session,buyer,seller,quantity          raw floorsheet (optional)

Studies:
  pumps      P9-04  markup events on years of bars: what follows, and what riding them pays
  early      P9-05  buy quiet accumulation, sell when the accumulators turn sellers
  prenews    P9-06  abnormal return, volume and accumulation in the 10 sessions before news
  flags      P9-03  same-broker crossing, circular pairs, buyer HHI: the market's normal range,
                    and whether extreme values precede falls

Usage:
  python scripts/manipulation_research.py --bars bars.csv --index index.csv --flows flows.csv \\
      --news news.csv [--trades trades.csv] [--study pumps,early,prenews,flags]
"""

from __future__ import annotations

import argparse
import csv
import math
import sys
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

import numpy as np

# Run as `python scripts/manipulation_research.py` from ai-engine/: make `scripts` importable.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts import broker_research as br

# --------------------------------------------------------------------------------- constants

LIMIT_UP = 0.095
"""A near-limit-up day: NEPSE's daily band is ±10%."""
CORPORATE_ACTION = 0.12
"""A daily move beyond the band is a bonus or rights adjustment, not trading; windows holding one
are skipped (stored prices are unadjusted, 8.2)."""

MARKUP_RETURN = 0.25
MARKUP_LIMIT_DAYS = 3
MARKUP_WINDOW = 10
MARKUP_VOLUME = 3.0
VOLUME_BASE = 60
COLLAPSE = 0.20
AFTER = 20
"""Sessions watched after a markup for a collapse."""

ACCUM_NEAR_LOW = 0.10
ACCUM_MAX_VOLUME = 3.0
TREND_SESSIONS = 60
EXIT_SESSIONS = 10
TARGET_R = 3.0
FLIP_OF = 3
FLIP_NEED = 2

PRE_WINDOW = 10
MARKET_CLOSE_NPT = 15
CONTROL_GAP = 15

SETTLEMENT = 2
BUY_PCT = 0.4
SELL_PCT = 0.4
GAINS_TAX_PCT = 7.5
SLIPPAGE_PCT = 0.1
"""Per side: the spread a market order crosses (the 7.12 base). Impact is left out: the studies
assume a small order, which flatters thin shares slightly."""

HOLDOUT_MONTHS = 2


# ------------------------------------------------------------------------------------ inputs


@dataclass
class Series:
    sessions: list[str]
    open: np.ndarray
    high: np.ndarray
    low: np.ndarray
    close: np.ndarray
    volume: np.ndarray
    at: dict[str, int] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.at = {s: i for i, s in enumerate(self.sessions)}


def read_bars(path: Path) -> dict[int, Series]:
    raw: dict[int, list[tuple[str, float, float, float, float, float]]] = defaultdict(list)
    with path.open(newline="") as f:
        for r in csv.DictReader(f):
            c = float(r["close"])
            if c > 0:
                raw[int(r["stock_id"])].append(
                    (
                        r["session"][:10],
                        float(r["open"]),
                        float(r["high"]),
                        float(r["low"]),
                        c,
                        float(r["volume"] or 0),
                    )
                )
    out: dict[int, Series] = {}
    for stock, rows in raw.items():
        rows.sort()
        cols = list(zip(*rows, strict=True))
        o, h, lo, cl, v = (np.array(col, dtype=float) for col in cols[1:])
        out[stock] = Series(list(cols[0]), o, h, lo, cl, v)
    return out


def read_index(path: Path) -> dict[str, float]:
    with path.open(newline="") as f:
        return {r["session"][:10]: float(r["close"]) for r in csv.DictReader(f) if float(r["close"]) > 0}


def read_news(path: Path) -> list[tuple[int, datetime, list[str]]]:
    out = []
    with path.open(newline="") as f:
        for r in csv.DictReader(f):
            tags = [t for t in r["tags"].strip("{}[]").replace('"', "").split(",") if t.strip()]
            out.append(
                (
                    int(r["stock_id"]),
                    datetime.fromisoformat(r["published_npt"][:19]),
                    [t.strip() for t in tags],
                )
            )
    return out


# ----------------------------------------------------------------------------------- helpers


def net_return(entry: float, exit_price: float) -> float:
    """After commission both legs, the spread both sides and 7.5% tax on a gain (no loss credit)."""
    paid = entry * (1 + SLIPPAGE_PCT / 100)
    got = exit_price * (1 - SLIPPAGE_PCT / 100)
    profit = got - paid - paid * BUY_PCT / 100 - got * SELL_PCT / 100
    if profit > 0:
        profit -= profit * GAINS_TAX_PCT / 100
    return profit / paid


def clean(s: Series, a: int, b: int) -> bool:
    """No corporate-action jump between bars a and b (inclusive)."""
    a = max(a, 1)
    if b < a:
        return True
    r = s.close[a : b + 1] / s.close[a - 1 : b] - 1
    return bool(np.all(np.abs(r) < CORPORATE_ACTION))


def median_volume(s: Series, end: int, n: int = VOLUME_BASE) -> float:
    lo = max(0, end - n)
    window = s.volume[lo:end]
    return float(np.median(window)) if len(window) >= n // 2 else math.nan


def monthly_line(values: dict[str, list[float]], label: str) -> tuple[str, list[float]]:
    months = [(m, float(np.mean(v)), len(v)) for m, v in sorted(values.items()) if v]
    means = [m[1] for m in months]
    line, _ = br.verdict(means)
    detail = ", ".join(f"{m} {v * 100:+.2f}% (n{n})" for m, v, n in months)
    return f"  {label}\n    by month: {detail or '-'}\n  {line.strip()}", means


def summary(values: list[float]) -> str:
    if not values:
        return "n0"
    a = np.array(values) * 100
    return f"n{len(a)}, mean {a.mean():+.2f}%, median {np.median(a):+.2f}%, win {np.mean(a > 0) * 100:.0f}%"


# ---------------------------------------------------------------------------- P9-04 pumps


def markup_at(s: Series, i: int) -> bool:
    """Exact markup rule at the close of bar i (see the phase doc)."""
    if i < VOLUME_BASE + MARKUP_WINDOW or not clean(s, i - MARKUP_WINDOW, i):
        return False
    run = s.close[i] / s.close[i - MARKUP_WINDOW] - 1
    daily = s.close[i - MARKUP_WINDOW + 1 : i + 1] / s.close[i - MARKUP_WINDOW : i] - 1
    limit_days = int(np.sum(daily >= LIMIT_UP))
    base = median_volume(s, i - MARKUP_WINDOW + 1)
    if not base or math.isnan(base):
        return False
    heavy = float(np.mean(s.volume[i - MARKUP_WINDOW + 1 : i + 1])) >= MARKUP_VOLUME * base
    return heavy and (run >= MARKUP_RETURN or limit_days >= MARKUP_LIMIT_DAYS)


def pumps(bars: dict[int, Series]) -> str:
    events: list[tuple[int, int]] = []
    for stock, s in bars.items():
        last = -10_000
        for i in range(len(s.sessions)):
            if i - last > AFTER and markup_at(s, i):
                events.append((stock, i))
                last = i

    collapsed = 0
    watched = 0
    path: dict[int, list[float]] = defaultdict(list)
    entries: dict[tuple[int, int], dict[str, list[float]]] = {
        (d, h): defaultdict(list) for d in (1, 3, 5) for h in (5, 10)
    }
    baseline: dict[str, list[float]] = defaultdict(list)
    for stock, i in events:
        s = bars[stock]
        if i + AFTER >= len(s.sessions) or not clean(s, i, i + AFTER):
            continue
        watched += 1
        peak = float(np.max(s.high[i - MARKUP_WINDOW : i + 1]))
        hit = False
        for k in range(1, AFTER + 1):
            peak = max(peak, float(s.high[i + k]))
            path[k].append(s.close[i + k] / s.close[i] - 1)
            hit = hit or s.close[i + k] <= (1 - COLLAPSE) * peak
        collapsed += int(hit)
        month = s.sessions[i][:7]
        for (d, h), bucket in entries.items():
            e, x = i + d, i + d + h - 1
            if x < len(s.sessions) and h >= SETTLEMENT:
                bucket[month].append(net_return(float(s.open[e]), float(s.close[x])))
    # Any-day baseline: buy the next open, hold 10, same costs, on every 5th session (keeps it fast).
    # The same collapse test on those days says whether a markup really raises the odds of a crash.
    base_collapsed = 0
    base_watched = 0
    for s in bars.values():
        for i in range(VOLUME_BASE, len(s.sessions) - AFTER - 1, 5):
            if clean(s, i - MARKUP_WINDOW, i + AFTER):
                baseline[s.sessions[i][:7]].append(net_return(float(s.open[i + 1]), float(s.close[i + 10])))
                base_watched += 1
                running = np.maximum.accumulate(s.high[i + 1 : i + AFTER + 1])
                running = np.maximum(running, float(np.max(s.high[i - MARKUP_WINDOW : i + 1])))
                if np.any(s.close[i + 1 : i + AFTER + 1] <= (1 - COLLAPSE) * running):
                    base_collapsed += 1

    lines = [
        "[pumps] P9-04: markup events on the full bar history",
        f"  rule: {MARKUP_WINDOW}-session return >= {MARKUP_RETURN:.0%} or >= {MARKUP_LIMIT_DAYS} days up >= "
        f"{LIMIT_UP:.1%}, with volume >= {MARKUP_VOLUME:.0f}x the {VOLUME_BASE}-session median; "
        f"one event per share per {AFTER} sessions",
        f"  events {len(events):,}; with {AFTER} clean sessions after: {watched:,}",
        f"  collapse (a close >= {COLLAPSE:.0%} under the run's high within {AFTER} sessions): "
        f"{collapsed:,} = {collapsed / watched * 100:.0f}%"
        if watched
        else "  no events",
        f"  same test on any day: {base_collapsed / base_watched * 100:.0f}% of {base_watched:,}"
        if base_watched
        else "",
        "  median close vs the signal close: "
        + ", ".join(f"+{k}: {np.median(path[k]) * 100:+.1f}%" for k in (1, 3, 5, 10, 20) if path[k]),
    ]
    base_all = [v for vals in baseline.values() for v in vals]
    lines.append(f"  any-day baseline (buy next open, hold 10, after costs): {summary(base_all)}")
    for (d, h), bucket in entries.items():
        allv = [v for vals in bucket.values() for v in vals]
        lines.append(f"  enter day {d} of the run, hold {h}: {summary(allv)}")
    line, _ = monthly_line(entries[(1, 10)], "enter day 1, hold 10, per calendar month:")
    lines.append(line)
    lines.append("")
    return "\n".join(lines)


# ----------------------------------------------------------------------------- P9-05 early


@dataclass(frozen=True)
class Trade:
    stock: int
    session: str
    net: float
    reason: str
    held: int
    liquid: bool


def leaders_of(window: list[dict[int, tuple[float, float]]]) -> list[int]:
    net: dict[int, float] = defaultdict(float)
    for day in window:
        for broker, (b, sl) in day.items():
            net[broker] += b - sl
    return [b for b in sorted(net, key=lambda x: net[x], reverse=True)[: br.TOP] if net[b] > 0]


def leaders_net(day: dict[int, tuple[float, float]], leaders: list[int]) -> float:
    return sum(day.get(b, (0.0, 0.0))[0] - day.get(b, (0.0, 0.0))[1] for b in leaders)


def atr(s: Series, i: int, n: int = 14) -> float:
    lo = max(1, i - n + 1)
    tr = np.maximum(s.high[lo : i + 1] - s.low[lo : i + 1], np.abs(s.high[lo : i + 1] - s.close[lo - 1 : i]))
    tr = np.maximum(tr, np.abs(s.low[lo : i + 1] - s.close[lo - 1 : i]))
    return float(np.mean(tr)) if len(tr) else math.nan


def accumulation_candidates(
    flows: dict[int, dict[str, dict[int, tuple[float, float]]]],
    bars: dict[int, Series],
    sessions: list[str],
) -> dict[str, list[tuple[int, float, float]]]:
    """Per session: (stock, acc5, turnover) for shares passing the price/volume/trend rules."""
    out: dict[str, list[tuple[int, float, float]]] = defaultdict(list)
    for stock, by_session in flows.items():
        s = bars.get(stock)
        if s is None:
            continue
        for k in range(br.WINDOW - 1, len(sessions)):
            t = sessions[k]
            i = s.at.get(t)
            if i is None or i < TREND_SESSIONS + 20:
                continue
            f = br.features([by_session.get(x, {}) for x in sessions[k - br.WINDOW + 1 : k + 1]])
            if f is None or not clean(s, i - 20, i):
                continue
            base = median_volume(s, i - 4)
            recent = float(np.mean(s.volume[i - 4 : i + 1]))
            low20 = float(np.min(s.low[i - 19 : i + 1]))
            turnover = float(np.median(s.close[i - 19 : i + 1] * s.volume[i - 19 : i + 1]))
            ok = (
                s.close[i] <= (1 + ACCUM_NEAR_LOW) * low20
                and not math.isnan(base)
                and base > 0
                and recent < ACCUM_MAX_VOLUME * base
                and s.close[i] > s.close[i - TREND_SESSIONS]
            )
            # Every share goes into the cross-section (for its quintile); `ok` marks a candidate.
            out[t].append((stock if ok else -stock, f["acc5"], turnover))
    return out


def early(flows: dict[int, dict[str, dict[int, tuple[float, float]]]], bars: dict[int, Series]) -> str:
    sessions = sorted({s for by in flows.values() for s in by})
    cands = accumulation_candidates(flows, bars, sessions)
    trades: list[Trade] = []
    for t, group in cands.items():
        if len(group) < br.MIN_CROSS:
            continue
        cut_turn = float(np.median([g[2] for g in group]))
        for liquid in (True, False):
            peers = [g for g in group if (g[2] >= cut_turn) == liquid]
            if len(peers) < br.MIN_CROSS // 2:
                continue
            top = float(np.quantile([g[1] for g in peers], 0.8))
            for signed, acc, _ in peers:
                if signed <= 0 or acc < top:
                    continue
                res = follow_trade(flows[signed], bars[signed], sessions, t)
                if res is not None:
                    trades.append(Trade(signed, t, res[0], res[1], res[2], liquid))

    months_all: dict[str, list[float]] = defaultdict(list)
    months_liq: dict[str, list[float]] = defaultdict(list)
    for tr in trades:
        months_all[tr.session[:7]].append(tr.net)
        if tr.liquid:
            months_liq[tr.session[:7]].append(tr.net)
    reasons: dict[str, int] = defaultdict(int)
    for tr in trades:
        reasons[tr.reason] += 1
    la, all_means = monthly_line(months_all, "all shares, mean net return per trade by entry month:")
    ll, liq_means = monthly_line(months_liq, "liquid half:")
    ordered = sorted(months_all)
    holdout = ordered[-HOLDOUT_MONTHS:]
    hold = [v for m in holdout for v in months_all[m]]
    _, edge_all = br.verdict(all_means)
    _, edge_liq = br.verdict(liq_means)
    passed = edge_all and edge_liq and bool(hold) and float(np.mean(hold)) > 0
    return "\n".join(
        [
            "[early] P9-05: buy quiet accumulation, sell when the accumulators turn sellers",
            "  entry: acc5 in the top fifth of its half (liquid / thin), close within "
            f"{ACCUM_NEAR_LOW:.0%} of the "
            f"20-session low, 5-session volume < {ACCUM_MAX_VOLUME:.0f}x the 60-session median, close above "
            f"{TREND_SESSIONS} sessions ago; buy the next open",
            f"  exit: the window's top buyers net sellers on {FLIP_NEED} of {FLIP_OF} sessions (out "
            "at the next close), "
            f"stop on a close under min(signal low, close - 1 ATR) - 0.1 ATR, {TARGET_R:.0f}R "
            "limit, stop to entry at "
            f"+1R, {EXIT_SESSIONS} sessions; T+2; costs and tax included",
            f"  trades: {summary([t.net for t in trades])}; exits: "
            + ", ".join(f"{k} {v}" for k, v in sorted(reasons.items())),
            la,
            ll,
            f"  held-out last {HOLDOUT_MONTHS} months ({', '.join(holdout)}): {summary(hold)}",
            f"  VERDICT P9-05: {'PASSES the gate' if passed else 'not shown (stays unbuilt as a signal)'}",
            "",
        ]
    )


def follow_trade(
    by_session: dict[str, dict[int, tuple[float, float]]],
    s: Series,
    sessions: list[str],
    t: str,
) -> tuple[float, str, int] | None:
    i = s.at[t]
    e = i + 1
    if e >= len(s.sessions):
        return None
    a = atr(s, i)
    if not a or math.isnan(a):
        return None
    stop = min(float(s.low[i]), float(s.close[i]) - a) - 0.1 * a
    entry = float(s.open[e])
    if entry <= stop or (entry - stop) / entry > 0.08:
        return None
    risk = entry - stop
    target = entry + TARGET_R * risk
    k = sessions.index(t)
    leaders = leaders_of([by_session.get(x, {}) for x in sessions[k - br.WINDOW + 1 : k + 1]])
    flips: list[bool] = []
    stop_closed = False
    last = min(e + EXIT_SESSIONS - 1, len(s.sessions) - 1)
    for j in range(e, last + 1):
        sellable = j >= e + SETTLEMENT
        if sellable and stop_closed:
            return net_return(entry, float(s.open[j])), "stop", j - e
        if sellable and s.open[j] >= target:
            return net_return(entry, float(s.open[j])), "target", j - e
        if sellable and s.high[j] >= target:
            return net_return(entry, target), "target", j - e
        if s.close[j] <= stop:
            stop_closed = True
        if s.close[j] >= entry + risk:
            stop = max(stop, entry)
        day = by_session.get(s.sessions[j])
        if day is not None and leaders:
            flips.append(leaders_net(day, leaders) < 0)
            if (
                sum(flips[-FLIP_OF:]) >= FLIP_NEED
                and j + 1 <= len(s.sessions) - 1
                and j + 1 >= e + SETTLEMENT
            ):
                return net_return(entry, float(s.close[j + 1])), "leaders_sell", j + 1 - e
    if last < e + SETTLEMENT:
        return None
    return net_return(entry, float(s.close[last])), "stop" if stop_closed else "time", last - e


# --------------------------------------------------------------------------- P9-06 prenews


def day_zero(s: Series, published: datetime) -> int | None:
    """The first session that could react: the publication day if before the close, else the next."""
    day = published.date().isoformat()
    for i, session in enumerate(s.sessions):
        if session > day or (session == day and published.hour < MARKET_CLOSE_NPT):
            return i
    return None


def pre_measures(s: Series, index: dict[str, float], z: int) -> tuple[float, float, float] | None:
    """Abnormal return over sessions -10..-1 (vs NEPSE), abnormal volume, and the 0..+5 reaction."""
    a, b = z - PRE_WINDOW - 1, z - 1
    if a < VOLUME_BASE or z + 5 >= len(s.sessions) or not clean(s, a, z + 5):
        return None
    ia, ib, iz, i5 = (index.get(s.sessions[x]) for x in (a, b, z - 1, z + 5))
    if not (ia and ib and iz and i5):
        return None
    pre = (s.close[b] / s.close[a] - 1) - (ib / ia - 1)
    base = median_volume(s, a)
    if not base or math.isnan(base):
        return None
    vol = float(np.mean(s.volume[a + 1 : b + 1])) / base
    post = (s.close[z + 5] / s.close[z - 1] - 1) - (i5 / iz - 1)
    return float(pre), vol, float(post)


def prenews(
    bars: dict[int, Series],
    index: dict[str, float],
    news: list[tuple[int, datetime, list[str]]],
    flows: dict[int, dict[str, dict[int, tuple[float, float]]]],
) -> str:
    by_tag: dict[str, list[tuple[float, float, float]]] = defaultdict(list)
    controls: list[tuple[float, float, float]] = []
    acc_pct: list[float] = []
    notable: list[tuple[float, int, str, str]] = []
    rng = np.random.default_rng(7)
    seen: set[tuple[int, int]] = set()
    event_days: dict[int, set[int]] = defaultdict(set)
    for stock, published, _ in news:
        s = bars.get(stock)
        if s is not None and (z := day_zero(s, published)) is not None:
            event_days[stock].add(z)
    flow_sessions = sorted({x for by in flows.values() for x in by})

    for stock, published, tags in news:
        s = bars.get(stock)
        if s is None:
            continue
        z = day_zero(s, published)
        if z is None or (stock, z) in seen:
            continue
        seen.add((stock, z))
        m = pre_measures(s, index, z)
        if m is None:
            continue
        for tag in tags or ["untagged"]:
            by_tag[tag].append(m)
        by_tag["(all)"].append(m)
        # A control: the same share, a session at least CONTROL_GAP away from any of its news.
        for _ in range(20):
            c = int(rng.integers(VOLUME_BASE + PRE_WINDOW + 1, len(s.sessions) - 6))
            if all(abs(c - d) > CONTROL_GAP for d in event_days[stock]):
                cm = pre_measures(s, index, c)
                if cm is not None:
                    controls.append(cm)
                break
        # Accumulation the session before, against the share's own acc5 history.
        by = flows.get(stock)
        prev = s.sessions[z - 1]
        if by and prev in flow_sessions:
            k = flow_sessions.index(prev)
            if k >= br.WINDOW - 1:
                history = []
                for j in range(br.WINDOW - 1, len(flow_sessions)):
                    f = br.features([by.get(x, {}) for x in flow_sessions[j - br.WINDOW + 1 : j + 1]])
                    if f is not None:
                        history.append((flow_sessions[j], f["acc5"]))
                mine = next((v for d, v in history if d == prev), None)
                if mine is not None and len(history) >= 20:
                    acc_pct.append(float(np.mean([v <= mine for _, v in history])))
        notable.append((m[0], stock, s.sessions[z], ",".join(tags) or "untagged"))

    def row(label: str, ms: list[tuple[float, float, float]]) -> str:
        if not ms:
            return f"  {label}: n0"
        pre = np.array([x[0] for x in ms]) * 100
        vol = np.array([x[1] for x in ms])
        post = np.array([x[2] for x in ms]) * 100
        return (
            f"  {label:<12} n{len(ms):<4} pre-10 abnormal {pre.mean():+.2f}% (median {np.median(pre):+.2f}%, "
            f"> +5%: {np.mean(pre > 5) * 100:.0f}%), volume {np.median(vol):.2f}x, reaction 0..+5 "
            f"{post.mean():+.2f}%"
        )

    lines = ["[prenews] P9-06: what price and volume did in the 10 sessions before linked news"]
    lines.append(row("control", controls))
    for tag, ms in sorted(by_tag.items(), key=lambda x: -len(x[1])):
        lines.append(row(tag, ms))
    if by_tag["(all)"] and controls:
        ev = np.array([x[0] for x in by_tag["(all)"]])
        co = np.array([x[0] for x in controls])
        se = math.sqrt(ev.var(ddof=1) / len(ev) + co.var(ddof=1) / len(co))
        lines.append(
            f"  events vs control, pre-10 abnormal return: diff {(ev.mean() - co.mean()) * 100:+.2f}%, "
            f"Welch t {(ev.mean() - co.mean()) / se:.2f}"
            if se > 0
            else "  (no variance)"
        )
    if acc_pct:
        lines.append(
            "  acc5 the session before news, percentile in the share's own history: median "
            f"{np.median(acc_pct) * 100:.0f} "
            f"(50 = ordinary), top-fifth share {np.mean(np.array(acc_pct) >= 0.8) * 100:.0f}% (20% "
            f"= chance), n{len(acc_pct)}"
        )
    lines.append(
        "  largest pre-news abnormal runs (stock_id, day 0, tags): "
        + "; ".join(f"{sid} {d} {tg} {v * 100:+.1f}%" for v, sid, d, tg in sorted(notable, reverse=True)[:8])
    )
    lines.append(
        "  Reading: a run before news is consistent with leaked information but also with rumour, "
        "sector moves or chance; it is evidence to look at, never proof of insider trading."
    )
    lines.append("")
    return "\n".join(lines)


# ----------------------------------------------------------------------------- P9-03 flags


def flags(path: Path, bars: dict[int, Series]) -> str:
    per: dict[tuple[int, str], dict[str, float]] = {}
    pairs: dict[tuple[int, str], dict[tuple[int, int], float]] = defaultdict(lambda: defaultdict(float))
    buys: dict[tuple[int, str], dict[int, float]] = defaultdict(lambda: defaultdict(float))
    total: dict[tuple[int, str], float] = defaultdict(float)
    cross: dict[tuple[int, str], float] = defaultdict(float)
    with path.open(newline="") as f:
        for r in csv.DictReader(f):
            if not r["stock_id"]:
                continue
            key = (int(r["stock_id"]), r["session"][:10])
            q = float(r["quantity"])
            b, sl = int(r["buyer"]), int(r["seller"])
            total[key] += q
            buys[key][b] += q
            if b == sl:
                cross[key] += q
            else:
                pairs[key][(sl, b)] += q
    for key, tot in total.items():
        if tot <= 0:
            continue
        circ = 0.0
        pd = pairs[key]
        for (a, b), q in pd.items():
            if a < b:
                circ = max(circ, 2 * min(q, pd.get((b, a), 0.0)) / tot)
        shares = np.array(list(buys[key].values())) / tot
        per[key] = {"cross": cross[key] / tot, "circular": circ, "hhi": float(np.sum(shares**2))}

    lines = [
        f"[flags] P9-03: raw-trade red flags over {len({k[1] for k in per})} sessions, {len(per):,} "
        "share-sessions"
    ]
    for name in ("cross", "circular", "hhi"):
        v = np.array([x[name] for x in per.values()])
        if len(v):
            lines.append(
                f"  {name:<8} median {np.median(v):.3f}, p90 {np.quantile(v, 0.9):.3f}, p99 "
                f"{np.quantile(v, 0.99):.3f}"
            )
    # Does an extreme value precede a fall? 10-session forward return, top tenth vs the rest.
    for name in ("cross", "circular", "hhi"):
        by_session: dict[str, list[tuple[float, float]]] = defaultdict(list)
        for (stock, session), x in per.items():
            s = bars.get(stock)
            i = s.at.get(session) if s else None
            if s is None or i is None or i + 10 >= len(s.sessions) or not clean(s, i, i + 10):
                continue
            by_session[session].append((x[name], float(s.close[i + 10] / s.close[i] - 1)))
        months: dict[str, list[float]] = defaultdict(list)
        for session, g in by_session.items():
            if len(g) < br.MIN_CROSS:
                continue
            cut = float(np.quantile([v for v, _ in g], 0.9))
            hi = [r for v, r in g if v >= cut]
            lo = [r for v, r in g if v < cut]
            if hi and lo:
                months[session[:7]].append(float(np.mean(hi) - np.mean(lo)))
        line, _ = monthly_line(months, f"{name}: top tenth minus the rest, 10-session return (gross)")
        lines.append(line)
    lines.append("")
    return "\n".join(lines)


# -------------------------------------------------------------------------------------- main


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("--bars", type=Path, required=True)
    parser.add_argument("--index", type=Path, required=True)
    parser.add_argument("--flows", type=Path)
    parser.add_argument("--news", type=Path)
    parser.add_argument("--trades", type=Path)
    parser.add_argument("--study", default="pumps,early,prenews,flags")
    args = parser.parse_args(argv)
    studies = set(args.study.split(","))

    bars = read_bars(args.bars)
    index = read_index(args.index)
    flows = br.read_flows(args.flows) if args.flows else {}
    out = [f"Phase 9 research, {len(bars)} shares, bars to {max(s.sessions[-1] for s in bars.values())}.", ""]
    if "pumps" in studies:
        out.append(pumps(bars))
    if "early" in studies and flows:
        out.append(early(flows, bars))
    if "prenews" in studies and args.news:
        out.append(prenews(bars, index, read_news(args.news), flows))
    if "flags" in studies and args.trades:
        out.append(flags(args.trades, bars))
    print("\n".join(out))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
