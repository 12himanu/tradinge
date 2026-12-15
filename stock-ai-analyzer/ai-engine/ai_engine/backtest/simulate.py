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
- **Costs.** Commission on both legs, plus capital-gains tax on a profit.
- **Slippage.** Each fill is worse than the printed price by `slippage_pct`, which the replay sets
  from the order's share of a typical day's turnover: a big order in a thin share pays more.
- **Break-even stop (optional).** Once a close reaches `breakeven_at_r` x risk above the entry,
  the stop moves up to the entry, so a trade that worked cannot turn into a full loss.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Literal

from ai_engine.schemas.analysis import Bar

ExitReason = Literal["stop", "target", "time"]


@dataclass(frozen=True, slots=True)
class Costs:
    buy_pct: float = 0.4
    sell_pct: float = 0.4
    gains_tax_pct: float = 7.5
    slippage_base_pct: float = 0.0
    """Paid on every fill, each side: the bid-ask spread a market order crosses."""
    slippage_impact_pct: float = 0.0
    """Times the square root of participation (order value / median daily turnover)."""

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
            return _fill(entry_index, entry, index, bar.open, "stop", risk, costs, slippage_pct)
        if sellable and bar.open >= target:
            return _fill(entry_index, entry, index, bar.open, "target", risk, costs, slippage_pct)
        if sellable and bar.high >= target:
            return _fill(entry_index, entry, index, target, "target", risk, costs, slippage_pct)
        if bar.close <= stop:
            stop_closed = True
        if breakeven_at_r is not None and bar.close >= entry + breakeven_at_r * risk:
            stop = max(stop, entry)

    if last_index < first_sellable:
        return None
    # Horizon reached (or a stop close on the very last bar): out at that close.
    reason: ExitReason = "stop" if stop_closed else "time"
    return _fill(entry_index, entry, last_index, bars[last_index].close, reason, risk, costs, slippage_pct)


def _fill(
    entry_index: int,
    entry: float,
    exit_index: int,
    exit_price: float,
    reason: ExitReason,
    risk: float,
    costs: Costs,
    slippage_pct: float = 0.0,
) -> Fill:
    # Slippage moves both fills against the trader; R stays measured on the planned risk, so a
    # slipped stop costs more than 1R, as it does live.
    paid = entry * (1 + slippage_pct / 100)
    received = exit_price * (1 - slippage_pct / 100)
    profit = net_profit(paid, received, costs)
    return Fill(
        entry_index=entry_index,
        entry_price=round(entry, 4),
        exit_index=exit_index,
        exit_price=round(exit_price, 4),
        reason=reason,
        r_net=round(profit / risk, 4),
        return_pct=round(profit / paid * 100, 4),
    )


def net_profit(entry: float, exit_price: float, costs: Costs) -> float:
    """Profit per share after commission on both legs and capital-gains tax on a gain."""
    fees = entry * costs.buy_pct / 100 + exit_price * costs.sell_pct / 100
    profit = exit_price - entry - fees
    if profit > 0:
        profit -= profit * costs.gains_tax_pct / 100
    return profit
