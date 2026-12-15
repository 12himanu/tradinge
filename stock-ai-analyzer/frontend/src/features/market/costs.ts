/**
 * NEPSE trade costs, the same model the engine's backtests use (ai_engine/backtest/simulate.py
 * `Costs`): 0.4% commission on each leg, capital-gains tax on a profit. Keeping one model
 * means the calculator's numbers and the tested win rates describe the same trade.
 *
 * The tax is the short-term rate in force today (config/gains_tax.yaml in the engine): a trade
 * planned here is sold within a year. 5% for individuals since 2026-09-22 (Nepal Gazette); it was
 * 10% from the 2026 budget and 7.5% before that.
 */

export const BUY_FEE_PCT = 0.4;
export const SELL_FEE_PCT = 0.4;
export const GAINS_TAX_PCT = 5;
export const LOT_SIZE = 10;

/** Net profit per share after both commissions and tax on a gain (mirrors `net_profit`). */
export function netPerShare(entry: number, exit: number): number {
  const fees = (entry * BUY_FEE_PCT) / 100 + (exit * SELL_FEE_PCT) / 100;
  const profit = exit - entry - fees;
  return profit > 0 ? profit * (1 - GAINS_TAX_PCT / 100) : profit;
}

/** The sell price at which the trade only covers its commissions. */
export function breakEven(entry: number): number {
  return (entry * (1 + BUY_FEE_PCT / 100)) / (1 - SELL_FEE_PCT / 100);
}

export type TradeMath = {
  shares: number;
  /** Money needed to buy, commission included. */
  cost: number;
  breakEven: number;
  /** Net loss if the stop fills exactly (a gap can make it worse). */
  lossAtStop: number;
  /** Net profit at the target, after tax; null without a target. */
  profitAtTarget: number | null;
  /** Net reward over net risk. */
  rewardRisk: number | null;
  /** Loss at the stop as a share of the account; null without an account size. */
  accountRiskPct: number | null;
  /** What capped the size, so the page can say why it is not larger. */
  limitedBy: "risk" | "position" | "cash" | "manual" | null;
};

export type TradeInput = {
  entry: number;
  stop: number;
  target?: number | null;
  account?: number | null;
  riskPct?: number | null;
  maxPositionPct?: number | null;
  /** Shares typed in by hand; overrides the risk-based size. */
  shares?: number | null;
};

/**
 * Size and price a long trade. Returns null when the inputs cannot describe a long trade (a stop at
 * or above the entry, or no way to size it).
 */
export function tradeMath(input: TradeInput): TradeMath | null {
  const { entry, stop } = input;
  if (!(entry > 0) || !(stop > 0) || stop >= entry) return null;
  const lossPerShare = -netPerShare(entry, stop);

  let shares: number;
  let limitedBy: TradeMath["limitedBy"] = null;
  if (input.shares && input.shares > 0) {
    shares = Math.floor(input.shares);
    limitedBy = "manual";
  } else {
    const account = input.account ?? 0;
    if (account <= 0) return null;
    const byRisk = (account * (input.riskPct ?? 1)) / 100 / lossPerShare;
    const byPosition = (account * (input.maxPositionPct ?? 25)) / 100 / entry;
    const byCash = account / (entry * (1 + BUY_FEE_PCT / 100));
    const smallest = Math.min(byRisk, byPosition, byCash);
    limitedBy = smallest === byRisk ? "risk" : smallest === byPosition ? "position" : "cash";
    shares = Math.floor(smallest / LOT_SIZE) * LOT_SIZE;
  }

  const target = input.target && input.target > entry ? input.target : null;
  const profitPerShare = target ? netPerShare(entry, target) : null;
  const lossAtStop = shares * lossPerShare;
  return {
    shares,
    cost: shares * entry * (1 + BUY_FEE_PCT / 100),
    breakEven: breakEven(entry),
    lossAtStop,
    profitAtTarget: profitPerShare === null ? null : shares * profitPerShare,
    rewardRisk: profitPerShare === null ? null : profitPerShare / lossPerShare,
    accountRiskPct: input.account && input.account > 0 ? (lossAtStop / input.account) * 100 : null,
    limitedBy,
  };
}
