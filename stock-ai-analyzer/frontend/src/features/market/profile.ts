"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { ApiError, apiFetch } from "@/lib/api/client";
import type {
  ClosedTrade,
  MarketFilter,
  QuickTrade,
  ReadVerdict,
  Scorecard,
} from "@/features/pulse/types";

/** `GET /api/v1/stocks/{id}/profile` — mirrors ai-engine/contracts/stock_profile.schema.json. */

export type Performance = { label: string; sessions: number; return_pct: number | null };

export type Range52 = {
  high: number;
  low: number;
  position_pct: number;
  from_high_pct: number;
  from_low_pct: number;
};

export type Volatility = {
  atr: number | null;
  atr_pct: number | null;
  daily_move_pct: number | null;
  max_drawdown_1y_pct: number | null;
};

export type Liquidity = {
  average_volume: number;
  average_turnover: number;
  volume_ratio: number | null;
  sessions_without_trade: number;
};

export type TrendRead = {
  ema9: number | null;
  ema21: number | null;
  ema50: number | null;
  ema200: number | null;
  rsi14: number | null;
  above_ema21: boolean | null;
  above_ema50: boolean | null;
  above_ema200: boolean | null;
  golden_alignment: boolean | null;
  summary: string;
};

export type RuleCheck = { rule: string; met: boolean; detail: string };

export type Probability = {
  estimate_pct: number;
  low_pct: number;
  high_pct: number;
  expected_r: number;
  stock_trades: number;
  stock_wins: number;
  prior_trades: number;
  prior_win_rate: number;
  method: string;
};

export type QuickTrendView = {
  state: "signal" | "running" | "exit" | "none";
  headline: string;
  trade: QuickTrade | null;
  checklist: RuleCheck[];
  probability: Probability;
  record: Scorecard;
  history: ClosedTrade[];
};

/** What followed a pattern on NEPSE: next open to the close 10 sessions later, net of costs. */
export type PatternStats = {
  cases: number;
  higher_pct: number;
  average_pct: number;
  median_pct: number;
  worst_decile_pct: number;
};

export type PatternEffect = "tailwind" | "headwind" | "no_edge";

export type PatternHit = {
  key: string;
  /** What the textbook calls it. */
  kind: "opportunity" | "trap";
  /** What it actually did on NEPSE against an average day. */
  effect: PatternEffect;
  title: string;
  why: string;
  action: string;
  lesson: string | null;
  risk_note: string | null;
  record: PatternStats | null;
};

export type TradeRead = {
  verdict: ReadVerdict;
  headline: string;
  hits: PatternHit[];
  baseline: PatternStats | null;
  forward_sessions: number;
  method: string;
};

export type PolicyRecord = {
  trades: number;
  win_rate: number;
  average_r: number;
  period: string;
  note: string;
};

export type ChartBar = {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
  ema21: number | null;
  ema50: number | null;
};

export type StockProfile = {
  symbol: string;
  as_of: string;
  last_close: number;
  change_pct: number | null;
  performance: Performance[];
  range_52w: Range52 | null;
  volatility: Volatility;
  liquidity: Liquidity;
  trend: TrendRead;
  read: TradeRead;
  quick_trend: QuickTrendView;
  /** The NEPSE backdrop for quick-trend sizing; absent on profiles cached before it existed. */
  market_filter?: MarketFilter;
  policy_record: PolicyRecord;
  chart: ChartBar[];
};

export function useStockProfile(stockId: number | null): UseQueryResult<StockProfile, ApiError> {
  return useQuery({
    queryKey: ["stock-profile", stockId ?? 0] as const,
    queryFn: async ({ signal }) =>
      (await apiFetch<{ data: StockProfile }>(`/stocks/${stockId}/profile`, { signal })).data,
    enabled: stockId !== null,
    // Changes once a day, when the evening's bar lands.
    staleTime: 10 * 60_000,
    retry: (count, error) => error.status !== 404 && count < 2,
  });
}

// --------------------------------------------------------------------------- formatting

const twoDp = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
});
const whole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export function npr(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : twoDp.format(value);
}

export function count(value: number): string {
  return whole.format(value);
}

/** Signed percentage, with a glyph so direction never relies on colour alone. */
export function signed(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  const sign = value > 0 ? "▲ +" : value < 0 ? "▼ " : "";
  return `${sign}${value.toFixed(2)}%`;
}

export function toneOf(value: number | null | undefined): string {
  if (value === null || value === undefined || value === 0) return "text-muted-foreground";
  return value > 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300";
}

export function rMultiple(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}R`;
}

export function millions(value: number): string {
  return `NPR ${(value / 1e6).toFixed(1)}M`;
}
