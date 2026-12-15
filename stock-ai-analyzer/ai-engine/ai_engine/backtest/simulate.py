"""How one BUY signal would have played out on the bars that followed it.

Pure and deterministic, so every NEPSE rule it encodes is pinned by a test. It trades exactly the
way the report tells the user to:

- **No look-ahead.** The signal comes from a decision taken on the close of day `t`; the order is
  filled at the *open* of `t + 1`. A gap down through the stop means the trade is never taken.
- **The stop is on a daily close** ("the trade is wrong on a daily close below X"). A close at or
  below it is acted on at the next open — the first price a trader who saw that close can get.
  An intraday dip that closes back above the stop is not an exit.
- **The first target is a resting limit sell.** It fills at the target, or at the open if the
  stock gaps above it.
- **T+2 settlement.** Shares bought on day E arrive on E + 2 and cannot be sold before then. A
  stop close in the first two sessions is acted on at the E + 2 open; a target touched before the
  shares arrived is simply missed.
- **Costs.** Commission on both legs, plus capital-gains tax on a profit at the rate in force on
  the sale date (`config/gains_tax.yaml`: 7.5% short term until 2026-05-29, 10% under the
  FY 2083/84 budget from 2026-05-30, 5% from 2026-09-22; the lower long-term rate after 365 days held).
- **Slippage.** Each fill is worse than the printed price by `slippage_pct`, which the replay sets
  from the order's share of a typical day's turnover: a big order in a thin share pays more.
- **Break-even stop (optional).** Once a close reaches `breakeven_at_r` x risk above the entry,
  the stop moves up to the entry, so a trade that worked cannot turn into a full loss.
"""

from __future__ import annotations

import bisect
import math
from dataclasses import dataclass, field
from datetime import date, datetime
from functools import cache
from pathlib import Path
from typing import Any, Literal

import yaml

from ai_engine.schemas.analysis import Bar

ExitReason = Literal["stop", "target", "time"]

GAINS_TAX_FILE = Path(__file__).resolve().parents[2] / "config" / "gains_tax.yaml"


@dataclass(frozen=True, slots=True)
class TaxPeriod:
    start: date
    short_term_pct: float
    long_term_pct: float


@dataclass(frozen=True, slots=True)
class GainsTaxSchedule:
    """NEPSE capital gains tax by sale date. Long term means held *more than* `long_after_days`."""

    periods: tuple[TaxPeriod, ...]
    long_after_days: int = 365

    def rate_pct(self, sold_on: date | datetime | None = None, held_days: int | None = None) -> float:
        """The rate for a sale on `sold_on` (today if unknown) after `held_days` (short term if unknown)."""
        day = sold_on.date() if isinstance(sold_on, datetime) else sold_on or date.today()
        at = bisect.bisect_right([p.start for p in self.periods], day) - 1
        period = self.periods[max(at, 0)]
        long_term = held_days is not None and held_days > self.long_after_days
        return period.long_term_pct if long_term else period.short_term_pct


@cache
def gains_tax_schedule(path: Path = GAINS_TAX_FILE) -> GainsTaxSchedule:
    raw: Any = yaml.safe_load(path.read_text(encoding="utf-8"))
    periods = sorted(
        (
            TaxPeriod(
                start=p["from"],
                short_term_pct=float(p["short_term_pct"]),
                long_term_pct=float(p["long_term_pct"]),
            )
            for p in raw["periods"]
        ),
        key=lambda p: p.start,
    )
    if not periods:
        raise ValueError(f"{path} lists no tax periods")
    return GainsTaxSchedule(periods=tuple(periods), long_after_days=int(raw["long_after_days"]))


@dataclass(frozen=True, slots=True)
class Costs:
    buy_pct: float = 0.4
    sell_pct: float = 0.4
    gains_tax_pct: float | None = None
    """A fixed rate for every sale (the gross book uses 0). None follows the dated schedule."""
    tax_schedule: GainsTaxSchedule = field(default_factory=gains_tax_schedule)
    slippage_base_pct: float = 0.0
    """Paid on every fill, each side: the bid-ask spread a market order crosses."""
    slippage_impact_pct: float = 0.0
    """Times the square root of participation (order value / median daily turnover)."""

    def tax_pct(self, sold_on: date | datetime | None = None, held_days: int | None = None) -> float:
        """Capital gains tax (%) on a profitable sale on `sold_on` after `held_days`."""
        if self.gains_tax_pct is not None:
            return self.gains_tax_pct
        return self.tax_schedule.rate_pct(sold_on, held_days)

    def slippage_pct(self, participation: float | None) -> float:
        """Per-side slippage for an order this size; unknown turnover pays the base only."""
        share = 0.0 if participation is None or participation <= 0 else participation
        return self.slippage_base_pct + self.slippage_impact_pct * math.sqrt(share)


@dataclass(frozen=True, slots=True)
class Fill:
    entry_index: int
    entry_price: float
    exit_index: int
    exit_price: float
    reason: ExitReason
    r_net: float
    return_pct: float


def simulate(
    bars: list[Bar],
    signal_index: int,
    *,
    stop: float,
    target: float,
    horizon: int,
    costs: Costs,
    settlement_days: int = 2,
    breakeven_at_r: float | None = None,
    slippage_pct: float = 0.0,
) -> Fill | None:
    """Fill at the next open, then walk forward until stop, target or the horizon ends."""
    entry_index = signal_index + 1
    if entry_index >= len(bars):
        return None
    entry = bars[entry_index].open
    if entry <= stop or entry >= target:
        # Gapped through the stop (or straight to the target): no trade a trader would place.
        return None
    risk = entry - stop

    last_index = min(entry_index + horizon - 1, len(bars) - 1)
    first_sellable = entry_index + settlement_days
    stop_closed = False

    for index in range(entry_index, last_index + 1):
        bar = bars[index]
        sellable = index >= first_sellable
        if sellable and stop_closed:
            return _fill(entry_index, entry, index, bar.open, "stop", risk, costs, slippage_pct, bars)
        if sellable and bar.open >= target:
            return _fill(entry_index, entry, index, bar.open, "target", risk, costs, slippage_pct, bars)
        if sellable and bar.high >= target:
            return _fill(entry_index, entry, index, target, "target", risk, costs, slippage_pct, bars)
        if bar.close <= stop:
            stop_closed = True
        if breakeven_at_r is not None and bar.close >= entry + breakeven_at_r * risk:
            stop = max(stop, entry)

    if last_index < first_sellable:
        return None
    # Horizon reached (or a stop close on the very last bar): out at that close.
    reason: ExitReason = "stop" if stop_closed else "time"
    close = bars[last_index].close
    return _fill(entry_index, entry, last_index, close, reason, risk, costs, slippage_pct, bars)


def _fill(
    entry_index: int,
    entry: float,
    exit_index: int,
    exit_price: float,
    reason: ExitReason,
    risk: float,
    costs: Costs,
    slippage_pct: float = 0.0,
    bars: list[Bar] | None = None,
) -> Fill:
    # Slippage moves both fills against the trader; R stays measured on the planned risk, so a
    # slipped stop costs more than 1R, as it does live.
    paid = entry * (1 + slippage_pct / 100)
    received = exit_price * (1 - slippage_pct / 100)
    sold_on = bars[exit_index].date if bars else None
    held = (bars[exit_index].date - bars[entry_index].date).days if bars else None
    profit = net_profit(paid, received, costs, sold_on=sold_on, held_days=held)
    return Fill(
        entry_index=entry_index,
        entry_price=round(entry, 4),
        exit_index=exit_index,
        exit_price=round(exit_price, 4),
        reason=reason,
        r_net=round(profit / risk, 4),
        return_pct=round(profit / paid * 100, 4),
    )


def net_profit(
    entry: float,
    exit_price: float,
    costs: Costs,
    *,
    sold_on: date | datetime | None = None,
    held_days: int | None = None,
) -> float:
    """Profit per share after commission on both legs and capital-gains tax on a gain.

    The tax is the rate in force on `sold_on` (today's when unknown), short term unless
    `held_days` says the shares were held more than a year.
    """
    fees = entry * costs.buy_pct / 100 + exit_price * costs.sell_pct / 100
    profit = exit_price - entry - fees
    if profit > 0:
        profit -= profit * costs.tax_pct(sold_on, held_days) / 100
    return profit
