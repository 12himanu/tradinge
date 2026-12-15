"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { ApiError, apiFetch } from "@/lib/api/client";

import type { MarketFilter, PulseResponse } from "./types";

/** The pulse is rebuilt once a day; a slow refresh only matters on the evening it lands. */
export const PULSE_REFRESH_INTERVAL_MS = 5 * 60_000;

export function usePulse(): UseQueryResult<PulseResponse | null, ApiError> {
  return useQuery({
    queryKey: ["market-pulse"] as const,
    queryFn: async ({ signal }) => {
      try {
        return await apiFetch<PulseResponse>("/market-pulse", { signal });
      } catch (error) {
        // Not built yet is a state of the page, not an error.
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
    refetchInterval: PULSE_REFRESH_INTERVAL_MS,
    refetchIntervalInBackground: false,
  });
}

/** NEPSE's board lot. */
export const LOT_SIZE = 10;

/**
 * The quick-trend setup's worst run of losses in the backtest was 88R, so it is sized at no more
 * than half a percent of the account per trade, whatever the general setting says.
 */
export const QUICK_TREND_MAX_RISK_PCT = 0.5;

/**
 * The quick-trend risk cap after the market filter: half of QUICK_TREND_MAX_RISK_PCT while the
 * NEPSE index is down over 120 sessions (P7-13c), the full cap otherwise or when it is unknown.
 */
export function quickTrendCap(filter: MarketFilter | null | undefined): number {
  const factor = filter?.size_factor ?? 1;
  return Math.round(QUICK_TREND_MAX_RISK_PCT * factor * 100) / 100;
}

export type Sizing = { shares: number; atRisk: number; value: number; riskPct: number };

/**
 * Shares for one trade: the risk budget, capped by the position limit, in board lots. Quick-trend
 * trades are capped at QUICK_TREND_MAX_RISK_PCT; pass `cap: null` for the swing plan.
 */
export function sizePosition(
  riskPerShare: number,
  price: number,
  account: number | null | undefined,
  riskPct: number | undefined,
  maxPositionPct: number | undefined,
  cap: number | null = QUICK_TREND_MAX_RISK_PCT,
  /** Liquidity cap (rule 12): the order may not be worth more than this. */
  maxValue: number | null = null,
): Sizing | null {
  if (!account || account <= 0 || riskPerShare <= 0 || price <= 0) return null;
  const pct = cap === null ? (riskPct ?? 1) : Math.min(riskPct ?? 1, cap);
  const byRisk = (account * pct) / 100 / riskPerShare;
  const byValue = (account * (maxPositionPct ?? 25)) / 100 / price;
  const byLiquidity = maxValue !== null && maxValue > 0 ? maxValue / price : Infinity;
  const shares = Math.floor(Math.min(byRisk, byValue, byLiquidity) / LOT_SIZE) * LOT_SIZE;
  return { shares, atRisk: shares * riskPerShare, value: shares * price, riskPct: pct };
}
