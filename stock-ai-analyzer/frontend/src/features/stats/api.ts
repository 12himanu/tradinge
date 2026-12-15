import { apiFetch } from "@/lib/api/client";
import type {
  Calibration,
  Envelope,
  JournalAnalytics,
  OddsDrift,
  PerformanceStats,
  PortfolioHeat,
  PricePath,
} from "@/lib/api/types";

export const GROUPINGS = [
  "overall",
  "source",
  "pattern",
  "style",
  "decision",
  "score_bucket",
  "data_tier",
] as const;
export type Grouping = (typeof GROUPINGS)[number];

/** `scan` = the scanner's daily BUYs (P7-47), `analysis` = charts you analysed. */
export type PredictionSource = "scan" | "analysis";

export type StatsFilters = {
  group_by?: Grouping;
  source?: PredictionSource;
  engine_version?: string;
  style?: string;
  tier?: string;
  from?: string;
  to?: string;
};

export async function getPerformance(
  filters: StatsFilters = {},
  signal?: AbortSignal,
): Promise<PerformanceStats> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  const query = params.toString();
  return (
    await apiFetch<Envelope<PerformanceStats>>(`/stats/performance${query ? `?${query}` : ""}`, {
      signal,
    })
  ).data;
}

export async function getCalibration(
  filters: { engine_version?: string; scope?: string } = {},
  signal?: AbortSignal,
): Promise<Calibration> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  const query = params.toString();
  return (
    await apiFetch<Envelope<Calibration>>(`/stats/calibration${query ? `?${query}` : ""}`, {
      signal,
    })
  ).data;
}

export async function getJournalAnalytics(signal?: AbortSignal): Promise<JournalAnalytics> {
  return (await apiFetch<Envelope<JournalAnalytics>>("/stats/journal", { signal })).data;
}

/** Portfolio heat (P7-15); `addRisk` previews the heat after a trade being considered. */
export async function getPortfolioHeat(addRisk = 0, signal?: AbortSignal): Promise<PortfolioHeat> {
  const query = addRisk > 0 ? `?add_risk=${encodeURIComponent(addRisk.toFixed(2))}` : "";
  return (await apiFetch<Envelope<PortfolioHeat>>(`/stats/heat${query}`, { signal })).data;
}

export async function getPricePath(analysisId: string, signal?: AbortSignal): Promise<PricePath> {
  return (await apiFetch<Envelope<PricePath>>(`/analysis/${analysisId}/price-path`, { signal }))
    .data;
}

/** Live scan BUYs against the backtest odds each was shown (accuracy plan, step 5). */
export async function getOddsDrift(signal?: AbortSignal): Promise<OddsDrift> {
  return (await apiFetch<Envelope<OddsDrift>>("/stats/odds-drift", { signal })).data;
}
