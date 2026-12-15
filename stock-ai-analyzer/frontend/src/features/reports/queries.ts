"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { ApiError, apiFetch } from "@/lib/api/client";

import type { AlphaPositionDetail, AlphaReportData, HotlistReport, PulseReportData } from "./types";

async function orNull<T>(path: string, signal: AbortSignal): Promise<T | null> {
  try {
    return (await apiFetch<{ data: T }>(path, { signal })).data;
  } catch (error) {
    // Nothing built yet is a state of the page, not an error.
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export function useHotlistReport(
  on: string | null,
): UseQueryResult<HotlistReport | null, ApiError> {
  return useQuery({
    queryKey: ["reports", "hotlist", on] as const,
    queryFn: ({ signal }) =>
      orNull<HotlistReport>(`/reports/hotlist${on ? `?on=${on}` : ""}`, signal),
    staleTime: 5 * 60_000,
  });
}

export function useAlphaReport(): UseQueryResult<AlphaReportData | null, ApiError> {
  return useQuery({
    queryKey: ["reports", "alpha"] as const,
    queryFn: ({ signal }) => orNull<AlphaReportData>("/reports/alpha", signal),
    staleTime: 5 * 60_000,
  });
}

export function usePulseReport(
  on: string | null,
): UseQueryResult<PulseReportData | null, ApiError> {
  return useQuery({
    queryKey: ["reports", "pulse", on] as const,
    queryFn: ({ signal }) =>
      orNull<PulseReportData>(`/reports/pulse${on ? `?on=${on}` : ""}`, signal),
    staleTime: 5 * 60_000,
  });
}

/** Signed percentage with a glyph, so direction never relies on colour alone. */
export function signed(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined) return "—";
  const sign = value > 0 ? "▲ +" : value < 0 ? "▼ " : "";
  return `${sign}${value.toFixed(digits)}%`;
}

export function tone(value: number | null | undefined): string {
  if (value === null || value === undefined || value === 0) return "text-muted-foreground";
  return value > 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300";
}

export function useAlphaPosition(id: string): UseQueryResult<AlphaPositionDetail | null, ApiError> {
  return useQuery({
    queryKey: ["reports", "alpha-position", id] as const,
    queryFn: ({ signal }) => orNull<AlphaPositionDetail>(`/reports/alpha/positions/${id}`, signal),
    staleTime: 5 * 60_000,
  });
}

const rupees = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const rupees2 = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "NPR 1,00,000" in the Nepali/Indian grouping NEPSE traders read. */
export function npr(value: number, decimals = false): string {
  return `NPR ${(decimals ? rupees2 : rupees).format(value)}`;
}
