"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { ApiError, apiFetch } from "@/lib/api/client";

import type { AlphaPortfolioResponse } from "./types";

/** Reviewed once a week (Friday evening), so a long stale time is fine. */
/** `asOf` opens an earlier weekly review as it stood then; omitted, the latest. */
export function useAlphaPortfolio(
  asOf?: string,
): UseQueryResult<AlphaPortfolioResponse | null, ApiError> {
  return useQuery({
    queryKey: ["alpha-portfolio", asOf ?? null] as const,
    queryFn: async ({ signal }) => {
      try {
        return await apiFetch<AlphaPortfolioResponse>(
          asOf ? `/alpha-portfolio?as_of=${asOf}` : "/alpha-portfolio",
          { signal },
        );
      } catch (error) {
        // Not reviewed yet is a state of the page, not an error.
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
    staleTime: 10 * 60_000,
  });
}
