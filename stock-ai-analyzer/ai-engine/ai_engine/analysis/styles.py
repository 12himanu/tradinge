"""Investor-style screens: Buffett, Graham, Templeton, Simons and the momentum traders (Phase 7.8).

Each style is a short checklist of the rules its investor is known for, translated to the figures
NEPSE actually publishes. Nothing here forecasts: a share "fits" a style when it passes the rules
today. What each investor also did and no screen can (read the annual report, judge management,
wait years) is listed beside every style as "can't check".
"""

from __future__ import annotations

import math
import statistics
from collections.abc import Callable
from dataclasses import dataclass

import numpy as np
import numpy.typing as npt

from ai_engine.analysis import quant as q
from ai_engine.schemas.quant import FactorReport
from ai_engine.schemas.styles import (
    Evidence,
    FitLevel,
    Fundamentals,
    RuleCheck,
    StyleFit,
    StyleKey,
    StyleReport,
    StyleRow,
    StylesResult,
)

FACE_VALUE = 100.0
"""NEPSE ordinary shares are issued at NPR 100; dividends are quoted as a % of it."""
FITS_SHOWN = 25
SIMONS_TOP_PCT = 90.0


@dataclass(frozen=True, slots=True)
class Snapshot:
    """One share's figures on the last session: price-derived plus the fundamentals."""

    symbol: str
    name: str | None
    sector: str | None
    close: float
    tradeable: bool
    f: Fundamentals
    sma50: float | None
    sma150: float | None
    sma200: float | None
    sma200_before: float | None
    high_250: float | None
    low_250: float | None
    calm_pct: float | None
    """Percentile of 60-session volatility, calmest = 100."""
    strength_pct: float | None
    """Percentile of the 6-month return, strongest = 100."""
    quant_pct: float | None
    sector_pe: float | None
    sector_pb: float | None

    @property
    def eps(self) -> float | None:
        return self.f.eps

    @property
    def pe(self) -> float | None:
        return self.close / self.f.eps if self.f.eps and self.f.eps > 0 else None

    @property
    def pb(self) -> float | None:
        return self.close / self.f.book_value if self.f.book_value and self.f.book_value > 0 else None

    @property
    def roe(self) -> float | None:
        if self.f.eps is None or not self.f.book_value or self.f.book_value <= 0:
            return None
        return self.f.eps / self.f.book_value * 100

    @property
    def cash_yield(self) -> float | None:
        if self.f.cash_dividend_pct is None:
            return None
        return self.f.cash_dividend_pct * FACE_VALUE / 100 / self.close * 100

    @property
    def graham_number(self) -> float | None:
        if not self.f.eps or self.f.eps <= 0 or not self.f.book_value or self.f.book_value <= 0:
            return None
        return math.sqrt(22.5 * self.f.eps * self.f.book_value)

    @property
    def below_high_pct(self) -> float | None:
        return (1 - self.close / self.high_250) * 100 if self.high_250 else None


Rule = Callable[[Snapshot], RuleCheck]


def _check(key: str, label: str, passed: bool | None, value: str) -> RuleCheck:
    return RuleCheck(key=key, label=label, passed=passed, value=value)


def _pct(value: float) -> str:
    return f"{round(value, 1):g}%"


def _npr_bn(value: float) -> str:
    return f"NPR {value / 1e9:,.1f} bn"


# --- Buffett -------------------------------------------------------------------------------


def _roe(s: Snapshot) -> RuleCheck:
    roe = s.roe
    return _check(
        "roe",
        "Return on equity at least 15%",
        None if roe is None else roe >= 15,
        "book value missing" if roe is None else f"ROE {roe:.1f}%",
    )


def _profitable(s: Snapshot) -> RuleCheck:
    return _check(
        "profit",
        "Profitable (positive EPS)",
        None if s.eps is None else s.eps > 0,
        "EPS missing" if s.eps is None else f"EPS {s.eps:.2f}",
    )


def _fair_pe(s: Snapshot) -> RuleCheck:
    pe = s.pe
    return _check(
        "fair_pe",
        "Fair price: P/E 20 or less",
        None if s.eps is None else pe is not None and pe <= 20,
        "EPS missing" if s.eps is None else ("loss-making" if pe is None else f"P/E {pe:.1f}"),
    )


def _cash_dividend(s: Snapshot) -> RuleCheck:
    pct = s.f.cash_dividend_pct
    y = s.cash_yield
    return _check(
        "cash_div",
        "Pays a cash dividend",
        None if pct is None else pct > 0,
        "dividend missing" if pct is None or y is None else f"{_pct(pct)} cash ({y:.1f}% yield)",
    )


def _large(minimum: float) -> Rule:
    def rule(s: Snapshot) -> RuleCheck:
        cap = s.f.market_cap
        return _check(
            "size",
            f"Established: market value at least {_npr_bn(minimum)}",
            None if cap is None else cap >= minimum,
            "market value missing" if cap is None else _npr_bn(cap),
        )

    return rule


def _calm(s: Snapshot) -> RuleCheck:
    pct = s.calm_pct
    return _check(
        "calm",
        "Steady share: calmer than half the market",
        None if pct is None else pct >= 50,
        "too little history" if pct is None else f"calmer than {pct:.0f}% of shares",
    )


# --- Graham --------------------------------------------------------------------------------


def _graham_pe(s: Snapshot) -> RuleCheck:
    pe = s.pe
    return _check(
        "pe15",
        "P/E 15 or less",
        None if s.eps is None else pe is not None and pe <= 15,
        "EPS missing" if s.eps is None else ("loss-making" if pe is None else f"P/E {pe:.1f}"),
    )


def _graham_pb(s: Snapshot) -> RuleCheck:
    pb = s.pb
    return _check(
        "pb15",
        "Price at most 1.5× book value",
        None if pb is None else pb <= 1.5,
        "book value missing" if pb is None else f"P/B {pb:.2f}",
    )


def _graham_product(s: Snapshot) -> RuleCheck:
    pe, pb = s.pe, s.pb
    if pb is None or s.eps is None:
        return _check("pexpb", "P/E x P/B 22.5 or less", None, "EPS or book value missing")
    product = pe * pb if pe is not None else None
    return _check(
        "pexpb",
        "P/E x P/B 22.5 or less",
        product is not None and product <= 22.5,
        "loss-making" if product is None else f"{product:.1f}",
    )


def _graham_number(s: Snapshot) -> RuleCheck:
    g = s.graham_number
    if g is None:
        return _check("graham_no", "Price below the Graham number", None, "EPS or book value missing")
    margin = (1 - s.close / g) * 100
    return _check(
        "graham_no",
        "Price below the Graham number",
        s.close < g,
        f"Graham number {g:,.0f}: {abs(margin):.0f}% {'below' if margin >= 0 else 'above'} it",
    )


def _any_dividend(s: Snapshot) -> RuleCheck:
    cash, bonus = s.f.cash_dividend_pct, s.f.bonus_dividend_pct
    if cash is None and bonus is None:
        return _check("dividend", "Pays a dividend (cash or bonus)", None, "dividend missing")
    paid = (cash or 0) > 0 or (bonus or 0) > 0
    return _check(
        "dividend",
        "Pays a dividend (cash or bonus)",
        paid,
        f"{_pct(cash or 0)} cash, {_pct(bonus or 0)} bonus",
    )


# --- Templeton -----------------------------------------------------------------------------


def _beaten_down(s: Snapshot) -> RuleCheck:
    below = s.below_high_pct
    return _check(
        "beaten",
        "At least 40% below its 52-week high",
        None if below is None else below >= 40,
        "too little history" if below is None else f"{below:.0f}% below the high",
    )


def _near_low(s: Snapshot) -> RuleCheck:
    if not s.low_250:
        return _check("near_low", "Within 20% of its 52-week low", None, "too little history")
    above = (s.close / s.low_250 - 1) * 100
    return _check("near_low", "Within 20% of its 52-week low", above <= 20, f"{above:.0f}% above the low")


def _cheap_vs_sector(s: Snapshot) -> RuleCheck:
    pe = s.pe
    label = "Cheap: P/E under 25 and below its sector's median"
    if s.eps is None or s.sector_pe is None:
        return _check("pe_sector", label, None, "EPS or sector missing")
    return _check(
        "pe_sector",
        label,
        pe is not None and pe < min(25.0, s.sector_pe),
        "loss-making" if pe is None else f"P/E {pe:.1f} vs sector {s.sector_pe:.1f}",
    )


def _pb_vs_sector(s: Snapshot) -> RuleCheck:
    pb = s.pb
    if pb is None or s.sector_pb is None:
        return _check("pb_sector", "P/B below its sector's median", None, "book value missing")
    return _check(
        "pb_sector",
        "P/B below its sector's median",
        pb < s.sector_pb,
        f"P/B {pb:.2f} vs sector {s.sector_pb:.2f}",
    )


# --- Simons --------------------------------------------------------------------------------


def _quant_top(s: Snapshot) -> RuleCheck:
    pct = s.quant_pct
    return _check(
        "quant",
        "Top 10% of the quant model's ranking today",
        None if pct is None else pct >= SIMONS_TOP_PCT,
        "not ranked (thin or new)" if pct is None else f"top {max(100 - pct, 1):.0f}% of the ranking",
    )


def _liquid(s: Snapshot) -> RuleCheck:
    return _check(
        "liquid",
        "Trades at least NPR 2 million a day",
        s.tradeable,
        "liquid enough" if s.tradeable else "too thin to trade in size",
    )


# --- Momentum (O'Neil / Minervini) ---------------------------------------------------------


def _stacked(s: Snapshot) -> RuleCheck:
    if s.sma50 is None or s.sma150 is None or s.sma200 is None:
        return _check("stacked", "Price > 50-day > 150-day > 200-day average", None, "too little history")
    ok = s.close > s.sma50 > s.sma150 > s.sma200
    return _check(
        "stacked",
        "Price > 50-day > 150-day > 200-day average",
        ok,
        "averages stacked up" if ok else "averages not in order",
    )


def _rising_200(s: Snapshot) -> RuleCheck:
    if s.sma200 is None or s.sma200_before is None:
        return _check("rising200", "200-day average rising for a month", None, "too little history")
    change = (s.sma200 / s.sma200_before - 1) * 100
    return _check(
        "rising200", "200-day average rising for a month", change > 0, f"{change:+.1f}% in 20 sessions"
    )


def _near_high(s: Snapshot) -> RuleCheck:
    below = s.below_high_pct
    return _check(
        "near_high",
        "Within 25% of its 52-week high",
        None if below is None else below <= 25,
        "too little history" if below is None else f"{below:.0f}% below the high",
    )


def _off_low(s: Snapshot) -> RuleCheck:
    if not s.low_250:
        return _check("off_low", "At least 30% above its 52-week low", None, "too little history")
    above = (s.close / s.low_250 - 1) * 100
    return _check("off_low", "At least 30% above its 52-week low", above >= 30, f"{above:.0f}% above the low")


def _strong(s: Snapshot) -> RuleCheck:
    pct = s.strength_pct
    return _check(
        "rs",
        "6-month return in the top 30% of the market",
        None if pct is None else pct >= 70,
        "too little history" if pct is None else f"stronger than {pct:.0f}% of shares",
    )


@dataclass(frozen=True, slots=True)
class Style:
    key: StyleKey
    investor: str
    approach: str
    philosophy: str
    nepse_note: str
    rules: tuple[Rule, ...]
    cannot_check: tuple[str, ...]
    evidence: tuple[tuple[str, str], ...]
    """(factor key, side) pairs from the quant record."""
    order: Callable[[Snapshot], float]
    """Tie-break among equal scores: higher first."""


STYLES: tuple[Style, ...] = (
    Style(
        key="buffett",
        investor="Warren Buffett",
        approach="Wonderful businesses at a fair price, held for years",
        philosophy=(
            "Buy a share as if buying the whole business: one that earns a high return on its "
            "capital year after year, is run honestly, pays its owners, and is bought at a price "
            "that leaves room for error. Then hold it while the business keeps compounding."
        ),
        nepse_note=(
            "On NEPSE the closest matches are usually the large banks, a few insurers and the "
            "handful of manufacturers and NTC-type companies with steady profits. Bank returns on "
            "equity are capped by regulation and bonus shares dilute, so a 15% ROE here is a high "
            "bar. Buffett held for years: judge these on the dividend and the business, not on the "
            "next month's price."
        ),
        rules=(_roe, _profitable, _fair_pe, _cash_dividend, _large(10e9), _calm),
        cannot_check=(
            "Ten years of steady earnings growth (we have the latest year only)",
            "A durable moat: brand, licence or cost advantage competitors cannot copy",
            "Honest, owner-minded management and sensible use of retained profit",
            "Low debt (banks and insurers are judged on capital adequacy instead)",
        ),
        evidence=(("low_vol", "high"), ("liquidity", "high")),
        order=lambda s: s.roe or 0.0,
    ),
    Style(
        key="graham",
        investor="Benjamin Graham",
        approach="Defensive value: buy below what the assets and earnings are worth",
        philosophy=(
            "Buffett's teacher. Ignore stories and buy only when the price is low against both "
            "earnings and book value, so that even a disappointing business leaves you with a "
            "margin of safety. Spread the money over many such shares."
        ),
        nepse_note=(
            "Book value on NEPSE is mostly reported by banks, finance companies and insurers, so "
            "this screen leans to financials. A low P/B on a bank can mean bad loans the book "
            "value has not yet admitted: check its non-performing loan ratio before buying."
        ),
        rules=(_graham_pe, _graham_pb, _graham_product, _graham_number, _any_dividend, _large(5e9)),
        cannot_check=(
            "Earnings positive in each of the last ten years",
            "Dividends paid without a break for twenty years",
            "Current assets at least twice current liabilities (for non-financial companies)",
        ),
        evidence=(),
        order=lambda s: (1 - s.close / s.graham_number) if s.graham_number else -9.0,
    ),
    Style(
        key="templeton",
        investor="John Templeton",
        approach="Maximum pessimism: buy what everyone else is selling",
        philosophy=(
            '"The time of maximum pessimism is the best time to buy." Look where prices have '
            "collapsed, find the companies still earning money, and buy them cheap against their "
            "peers while others are too frightened to."
        ),
        nepse_note=(
            "On NEPSE beaten-down shares can keep falling for a long time, and in our price record "
            "the shares furthest below their 52-week high have not beaten the average share over "
            "the next two weeks (see below). Templeton held for years, not weeks. Treat these "
            "as a patient, staged buy (a third now, more if the business holds up), never as a trade."
        ),
        rules=(_beaten_down, _near_low, _profitable, _cheap_vs_sector, _pb_vs_sector),
        cannot_check=(
            "Why the price collapsed: a temporary scare, or a business that is really broken",
            "Whether earnings will recover (we see the latest year only)",
        ),
        evidence=(("near_high", "low"), ("momentum_120", "low")),
        order=lambda s: s.below_high_pct or 0.0,
    ),
    Style(
        key="simons",
        investor="Jim Simons",
        approach="Quantitative: let the statistics decide, trade the ranking",
        philosophy=(
            "No opinions about companies. Find many small statistical patterns in prices and "
            "volume, combine them, test everything on data the model has not seen, and trade "
            "the top of the ranking mechanically with strict risk control."
        ),
        nepse_note=(
            "See the Quant model page for the full NEPSE test. In short: the ranking is real "
            "(the top tenth beats the bottom tenth), but NEPSE's commission and tax on every "
            "winning sale take most of the edge, so trade it slowly or not at all."
        ),
        rules=(_quant_top, _liquid),
        cannot_check=("Renaissance's real signals, which are secret",),
        evidence=(),
        order=lambda s: s.quant_pct or 0.0,
    ),
    Style(
        key="momentum",
        investor="William O'Neil and Mark Minervini",
        approach="Momentum: buy leaders in strong uptrends near their highs",
        philosophy=(
            "Strength attracts strength. Buy shares already in a confirmed uptrend, near their "
            "highs and stronger than the market, and cut any loss quickly (7-8%). Never buy a "
            "share because it looks cheap after a fall."
        ),
        nepse_note=(
            "This fits NEPSE's character best of the five: our trade-read record found that "
            "leaders near their high kept outperforming, and shares far below their high lagged. "
            "In the ranking test below the edge is real but small and not statistically solid on "
            "its own, so treat a fit as a shortlist, not a signal. The rule that makes it work is "
            "the stop: momentum on NEPSE reverses fast when the whole market turns."
        ),
        rules=(_stacked, _rising_200, _near_high, _off_low, _strong, _profitable),
        cannot_check=(
            "Quarterly earnings growth of 25% or more (we see the latest figure only)",
            "Institutional buying and a new product or management (the N and I of CAN SLIM)",
        ),
        evidence=(("near_high", "high"), ("momentum_120", "high"), ("trend_200", "high")),
        order=lambda s: s.strength_pct or 0.0,
    ),
)


def _percentile(values: dict[int, float], higher_is_better: bool = True) -> dict[int, float]:
    if len(values) < 2:
        return {}
    ordered = sorted(values, key=lambda j: values[j])
    n = len(ordered)
    out = {j: i / (n - 1) * 100 for i, j in enumerate(ordered)}
    return out if higher_is_better else {j: 100 - v for j, v in out.items()}


def snapshots(
    p: q.Panel, fundamentals: list[Fundamentals | None], quant_scores: dict[str, float]
) -> list[Snapshot]:
    t = p.close.shape[0] - 1
    c = p.close
    sma50, sma150, sma200 = (q._rolling_mean(c, w)[t] for w in (50, 150, 200))
    sma200_before = q._rolling_mean(c, 200)[t - 20] if t >= 20 else np.full(c.shape[1], np.nan)
    history = np.cumsum(p.traded, axis=0)[t]
    recent = p.traded[max(0, t - 19) : t + 1].any(axis=0)
    window = np.where(p.traded[max(0, t - 249) : t + 1], c[max(0, t - 249) : t + 1], np.nan)
    high, low = np.fmax.reduce(window, axis=0), np.fmin.reduce(window, axis=0)
    with np.errstate(invalid="ignore", divide="ignore"):
        ret = c / q._lag(c, 1) - 1.0
        vol = np.sqrt(np.maximum(q._rolling_mean(ret**2, 60)[t] - q._rolling_mean(ret, 60)[t] ** 2, 0.0))
        ret120 = c[t] / c[t - 120] - 1.0 if t >= 120 else np.full(c.shape[1], np.nan)
    turnover = q._rolling_mean(c * p.volume, 60)[t]

    live = [j for j in range(c.shape[1]) if recent[j] and history[j] >= 60 and np.isfinite(c[t, j])]
    calm = _percentile({j: float(vol[j]) for j in live if np.isfinite(vol[j])}, higher_is_better=False)
    strength = _percentile({j: float(ret120[j]) for j in live if np.isfinite(ret120[j])})

    def ratio(j: int, field: str) -> float | None:
        f = fundamentals[j]
        if f is None:
            return None
        base = f.eps if field == "pe" else f.book_value
        return float(c[t, j]) / base if base and base > 0 else None

    by_sector: dict[str, dict[str, list[float]]] = {}
    for j in live:
        sector = p.sectors[j]
        if sector:
            for field in ("pe", "pb"):
                r = ratio(j, field)
                if r is not None:
                    by_sector.setdefault(sector, {}).setdefault(field, []).append(r)

    def sector_median(j: int, field: str) -> float | None:
        values = by_sector.get(p.sectors[j] or "", {}).get(field, [])
        return statistics.median(values) if len(values) >= 3 else None

    def num(x: npt.NDArray[np.float64], j: int) -> float | None:
        v = float(x[j])
        return v if math.isfinite(v) else None

    return [
        Snapshot(
            symbol=p.symbols[j],
            name=p.names[j],
            sector=p.sectors[j],
            close=round(float(c[t, j]), 2),
            tradeable=bool(np.isfinite(turnover[j]) and turnover[j] >= q.MIN_TURNOVER),
            f=fundamentals[j] or Fundamentals(),
            sma50=num(sma50, j),
            sma150=num(sma150, j),
            sma200=num(sma200, j),
            sma200_before=num(sma200_before, j),
            high_250=num(high, j) if history[j] >= q.MIN_HISTORY else None,
            low_250=num(low, j) if history[j] >= q.MIN_HISTORY else None,
            calm_pct=calm.get(j),
            strength_pct=strength.get(j),
            quant_pct=quant_scores.get(p.symbols[j]),
            sector_pe=sector_median(j, "pe"),
            sector_pb=sector_median(j, "pb"),
        )
        for j in live
    ]


def _level(score: float) -> FitLevel:
    return "strong" if score >= 99.9 else "partial" if score >= 66 else "weak"


def _evidence(style: Style, factors: dict[str, FactorReport]) -> list[Evidence]:
    out = []
    for key, side in style.evidence:
        f = factors.get(key)
        if f is None or len(f.decile_returns_pct) != 10:
            continue
        side_return = f.decile_returns_pct[-1] if side == "high" else f.decile_returns_pct[0]
        market = sum(f.decile_returns_pct) / 10
        # A factor's t-stat is for the high side; the low side's evidence has the opposite sign.
        t_stat = f.ic_t_stat if side == "high" else -f.ic_t_stat
        if t_stat >= 2:
            lean = "Across the whole market the signal reliably favours this side"
        elif t_stat <= -2:
            lean = "Across the whole market the signal reliably works against this side"
        else:
            lean = "Across the whole market there is no reliable lean either way"
        out.append(
            Evidence(
                factor=key,
                title=f.title,
                side=side,
                side_return_pct=round(side_return, 2),
                market_return_pct=round(market, 2),
                t_stat=round(t_stat, 2),
                summary=(
                    f"{'Highest' if side == 'high' else 'Lowest'} tenth on {f.title.lower()}: "
                    f"{side_return:+.2f}% per 10 sessions against {market:+.2f}% for the average share. "
                    f"{lean} (t = {t_stat:+.1f})."
                ),
            )
        )
    return out


def build_styles(
    p: q.Panel,
    fundamentals: list[Fundamentals | None],
    quant_scores: dict[str, float],
    factors: list[FactorReport],
) -> StylesResult:
    snaps = snapshots(p, fundamentals, quant_scores)
    by_factor = {f.key: f for f in factors}
    reports = []
    scores: dict[str, dict[str, float]] = {s.symbol: {} for s in snaps}
    for style in STYLES:
        fits = []
        for snap in snaps:
            checks = [rule(snap) for rule in style.rules]
            score = sum(1 for c in checks if c.passed) / len(checks) * 100
            scores[snap.symbol][style.key] = round(score, 1)
            if snap.tradeable:
                fits.append((score, style.order(snap), snap, checks))
        fits.sort(key=lambda x: (-x[0], -x[1]))
        reports.append(
            StyleReport(
                key=style.key,
                investor=style.investor,
                approach=style.approach,
                philosophy=style.philosophy,
                nepse_note=style.nepse_note,
                rules=[rule(snaps[0]).label for rule in style.rules] if snaps else [],
                cannot_check=list(style.cannot_check),
                evidence=_evidence(style, by_factor),
                fits=[
                    StyleFit(
                        symbol=s.symbol,
                        name=s.name,
                        sector=s.sector,
                        close=s.close,
                        level=_level(score),
                        score_pct=round(score, 1),
                        checks=checks,
                    )
                    for score, _, s, checks in fits[:FITS_SHOWN]
                    if score >= 50
                ],
                strong=sum(1 for score, *_ in fits if _level(score) == "strong"),
                partial=sum(1 for score, *_ in fits if _level(score) == "partial"),
            )
        )
    coverage = {
        "shares": len(snaps),
        "eps": sum(1 for s in snaps if s.f.eps is not None),
        "book_value": sum(1 for s in snaps if s.f.book_value is not None),
        "dividend": sum(1 for s in snaps if s.f.cash_dividend_pct is not None),
        "market_cap": sum(1 for s in snaps if s.f.market_cap is not None),
    }
    return StylesResult(
        as_of=p.dates[-1],
        styles=reports,
        rows=[
            StyleRow(
                symbol=s.symbol,
                name=s.name,
                sector=s.sector,
                close=s.close,
                tradeable=s.tradeable,
                scores=scores[s.symbol],
            )
            for s in snaps
        ],
        coverage=coverage,
        notes=[
            "Fundamentals are merolagani's latest snapshot: EPS is annualised from the latest "
            "quarter, dividends are the last declared, and P/E and P/B use today's close.",
            "Only shares trading at least NPR 2 million a day are listed as fits; thinner ones "
            "still get a score in the full table.",
            "A fit is a starting list for your own research, not a buy signal: each investor also "
            'did the work listed under "can\'t check".',
        ],
    )
