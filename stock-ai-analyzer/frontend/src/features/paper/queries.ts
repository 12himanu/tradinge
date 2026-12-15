"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";

import { ApiError, apiFetch } from "@/lib/api/client";

import type { AccountKey, FillMode, PaperAccount, PaperDesk, PaperStock } from "./types";

export type PaperSettings = { capital: number | null; fill: FillMode };

const STORAGE_KEY = "paper-desk-settings";
const DEFAULT: PaperSettings = { capital: null, fill: "next_open" };
const listeners = new Set<() => void>();
let cached: { raw: string | null; value: PaperSettings } = { raw: null, value: DEFAULT };

function read(): PaperSettings {
  const raw = typeof window === "undefined" ? null : window.localStorage.getItem(STORAGE_KEY);
  if (raw === cached.raw) return cached.value;
  let value = DEFAULT;
  try {
    const parsed = raw ? (JSON.parse(raw) as Partial<PaperSettings>) : {};
    value = {
      capital:
        typeof parsed.capital === "number" && parsed.capital >= 10_000 ? parsed.capital : null,
      fill: parsed.fill === "signal_close" ? "signal_close" : "next_open",
    };
  } catch {
    value = DEFAULT;
  }
  cached = { raw, value };
  return value;
}

/**
 * The desk's capital and fill mode, shared by the hub and every account page (kept in local
 * storage, so a capital set on the leaderboard carries into the account it links to).
 */
export function usePaperSettings(): [PaperSettings, (next: Partial<PaperSettings>) => void] {
  const settings = useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    read,
    () => DEFAULT,
  );
  const update = useCallback((next: Partial<PaperSettings>) => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...read(), ...next }));
    listeners.forEach((l) => l());
  }, []);
  return [settings, update];
}

function query({ capital, fill }: PaperSettings): string {
  const params = new URLSearchParams();
  if (capital) params.set("capital", String(capital));
  if (fill !== "next_open") params.set("fill", fill);
  const s = params.toString();
  return s ? `?${s}` : "";
}

async function orNull<T>(path: string, signal: AbortSignal): Promise<T | null> {
  try {
    return (await apiFetch<{ data: T }>(path, { signal })).data;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export function usePaperDesk(settings: PaperSettings): UseQueryResult<PaperDesk | null, ApiError> {
  return useQuery({
    queryKey: ["paper", "desk", settings.capital, settings.fill] as const,
    queryFn: ({ signal }) => orNull<PaperDesk>(`/paper/accounts${query(settings)}`, signal),
    staleTime: 5 * 60_000,
  });
}

export function usePaperAccount(
  key: AccountKey | string,
  settings: PaperSettings,
): UseQueryResult<PaperAccount | null, ApiError> {
  return useQuery({
    queryKey: ["paper", "account", key, settings.capital, settings.fill] as const,
    queryFn: ({ signal }) =>
      orNull<PaperAccount>(`/paper/accounts/${key}${query(settings)}`, signal),
    staleTime: 5 * 60_000,
  });
}

export function usePaperStock(
  symbol: string,
  settings: PaperSettings,
): UseQueryResult<PaperStock | null, ApiError> {
  return useQuery({
    queryKey: ["paper", "stock", symbol, settings.capital, settings.fill] as const,
    queryFn: ({ signal }) =>
      orNull<PaperStock>(`/paper/stocks/${encodeURIComponent(symbol)}${query(settings)}`, signal),
    staleTime: 5 * 60_000,
  });
}

/** "1.23" with a sign, or a dash. */
export function ratio(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined) return "—";
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(digits)}`;
}
