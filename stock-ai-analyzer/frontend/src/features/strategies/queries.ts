"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { ApiError, apiFetch } from "@/lib/api/client";

import type { StrategiesResponse } from "./types";

/** Rebuilt once a day after the sync; both the quant and the investor pages read it. */
export function useStrategies(): UseQueryResult<StrategiesResponse | null, ApiError> {
  return useQuery({
    queryKey: ["strategies"] as const,
    queryFn: async ({ signal }) => {
      try {
        return await apiFetch<StrategiesResponse>("/strategies", { signal });
      } catch (error) {
        // Not built yet is a state of the page, not an error.
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
    staleTime: 10 * 60_000,
  });
}

export function pct(value: number, digits = 1): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(digits)}%`;
}

export function toneOf(value: number): string {
  if (value > 0) return "text-emerald-700 dark:text-emerald-300";
  if (value < 0) return "text-rose-700 dark:text-rose-300";
  return "text-muted-foreground";
}
