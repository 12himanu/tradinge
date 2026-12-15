"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { meQueryKey, useMe } from "@/features/auth/queries";
import { getPriceBars, getStockBySymbol } from "@/features/market/stock-api";
import { ApiError, apiFetch } from "@/lib/api/client";
import type { Envelope, Stock, User } from "@/lib/api/types";

import { DEFAULT_STATE, sanitizeState, type TerminalState } from "./layout";

/** `GET /api/v1/terminal/stocks/{id}/description` — backend Terminal\StockDescription. */
export type StockDescription = {
  stock: {
    id: number;
    symbol: string;
    name: string;
    sector: string | null;
    instrument_type: string;
  };
  quote: {
    as_of: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number | null;
    previous_close: number | null;
    change: number | null;
    change_pct: number | null;
    range_sessions: number;
    high_52w: number;
    low_52w: number;
    range_position_pct: number | null;
  } | null;
  fundamentals: Record<string, number | string | null>;
  fundamentals_as_of: string | null;
  fundamentals_stale: boolean;
};

/** Resolve a ticker once and share it across every panel that follows it. */
export function useStockBySymbol(symbol: string | null) {
  return useQuery<Stock, ApiError>({
    queryKey: ["stocks", "symbol", symbol ?? ""],
    queryFn: ({ signal }) => getStockBySymbol(symbol as string, signal),
    enabled: symbol !== null,
    staleTime: 60 * 60_000,
    retry: (count, error) => error.status !== 404 && count < 2,
  });
}

export function useStockDescription(stockId: number | undefined) {
  return useQuery<StockDescription, ApiError>({
    queryKey: ["terminal", "description", stockId ?? 0],
    queryFn: async ({ signal }) =>
      (
        await apiFetch<Envelope<StockDescription>>(`/terminal/stocks/${stockId}/description`, {
          signal,
        })
      ).data,
    enabled: stockId !== undefined,
    // Moves once a day, when the evening's bar lands.
    staleTime: 10 * 60_000,
  });
}

/** Two years of daily bars: enough for EMA 50 to settle and for the 1Y range button. */
export const CHART_BARS = 500;

export function useDailyBars(stockId: number | undefined) {
  return useQuery({
    queryKey: ["terminal", "bars", stockId ?? 0, CHART_BARS],
    queryFn: ({ signal }) =>
      getPriceBars(stockId as number, { timeframe: "1D", limit: CHART_BARS }, signal),
    enabled: stockId !== undefined,
    staleTime: 10 * 60_000,
  });
}

const SAVE_DELAY_MS = 800;

/**
 * The terminal's layout, read from `settings.terminal` and saved back a moment after each change
 * (P8-01). Saving is quiet: a failed save keeps the layout on screen and retries on the next change.
 */
export function useTerminalState() {
  const me = useMe();
  const queryClient = useQueryClient();
  const [state, setState] = useState<TerminalState>(DEFAULT_STATE);
  const loaded = useRef(false);
  const dirty = useRef(false);

  useEffect(() => {
    if (loaded.current || !me.data) return;
    loaded.current = true;
    // Seeded once from the account; after that the screen is the source of truth.
    setState(sanitizeState(me.data.settings?.terminal));
  }, [me.data]);

  const save = useMutation({
    mutationFn: async (terminal: TerminalState) =>
      (await apiFetch<Envelope<User>>("/me/settings", { method: "PATCH", json: { terminal } }))
        .data,
    onSuccess: (user) => queryClient.setQueryData(meQueryKey, user),
  });
  const { mutate } = save;

  useEffect(() => {
    if (!dirty.current) return;
    const timer = window.setTimeout(() => mutate(state), SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [state, mutate]);

  function update(next: (current: TerminalState) => TerminalState) {
    dirty.current = true;
    setState(next);
  }

  return { state, update, saving: save.isPending, saveFailed: save.isError };
}

// ------------------------------------------------------------------------- market monitor (8.1)

/** One share in `GET /api/v1/terminal/monitor` — backend Terminal\MarketMonitor. */
export type MonitorShare = {
  symbol: string;
  name: string;
  sector: string | null;
  last_date: string;
  /** False when the share had no bar on the session (it then shows no move). */
  traded: boolean;
  /** A one-day move of 50% or more: a corporate action or a bad print, kept out of aggregates. */
  suspect: boolean;
  close: number;
  change_pct: number | null;
  return_1w_pct: number | null;
  return_1m_pct: number | null;
  return_3m_pct: number | null;
  volume: number | null;
  /** Close × volume: merolagani's bars carry no traded amount. */
  turnover: number;
  volume_ratio: number | null;
  market_cap: number | null;
  above_sma50: boolean | null;
  above_sma200: boolean | null;
  high_52w: number | null;
  low_52w: number | null;
  new_high: boolean | null;
  new_low: boolean | null;
  sessions: number;
};

export type ShareOf = { count: number; of: number; pct: number };

export type MonitorSector = {
  sector: string;
  shares: number;
  market_cap: number;
  advancers: number;
  decliners: number;
} & Record<
  `return_${"1d" | "1w" | "1m" | "3m"}_pct` | `rs_${"1d" | "1w" | "1m" | "3m"}_pct`,
  number | null
>;

export type MarketMonitor = {
  as_of: string;
  /** A newer session the evening sync had only partly filled, left out. */
  skipped_partial: string | null;
  index:
    | ({ as_of: string; close: number } & Record<
        `return_${"1d" | "1w" | "1m" | "3m"}_pct`,
        number | null
      >)
    | null;
  shares: MonitorShare[];
  breadth: {
    shares: number;
    traded: number;
    advancers: number;
    decliners: number;
    unchanged: number;
    above_sma50: ShareOf | null;
    above_sma200: ShareOf | null;
    new_highs: number;
    new_lows: number;
  };
  breadth_history: Array<{
    date: string;
    advancers: number;
    decliners: number;
    ad_line: number;
    index_close: number | null;
  }>;
  sectors: MonitorSector[];
};

/** One reading shared by MOST, IMAP, BRDTH and SECT: react-query fetches it once for all four. */
export function useMarketMonitor() {
  return useQuery<MarketMonitor, ApiError>({
    queryKey: ["terminal", "monitor"],
    queryFn: async ({ signal }) =>
      (await apiFetch<Envelope<MarketMonitor>>("/terminal/monitor", { signal })).data,
    staleTime: 10 * 60_000,
    retry: (count, error) => error.status !== 404 && count < 2,
  });
}

// ------------------------------------------------------------------------ compare & stats (8.2)

/** `GET /api/v1/terminal/stats` — engine ai_engine/schemas/stats.py `StatsResult`. */
export type PeriodReturn = { label: string; sessions: number; return_pct: number | null };
export type YearReturn = { year: number; return_pct: number; sessions: number; partial: boolean };
export type MonthSeason = {
  month: number;
  average_pct: number | null;
  median_pct: number | null;
  up_pct: number | null;
  years: number;
};

export type SeriesStats = {
  key: string;
  label: string;
  sessions: number;
  first_date: string;
  last_date: string;
  last_close: number;
  returns: PeriodReturn[];
  years: YearReturn[];
  seasonality: MonthSeason[];
  annual_volatility_pct: number | null;
  sessions_per_year: number;
  drawdown: { max_pct: number; peak: string; trough: string; recovered: string | null } | null;
  beta: number | null;
  correlation: number | null;
  benchmark_sessions: number;
  rolling_beta: Array<{ date: string; value: number }>;
};

export type TerminalStats = {
  as_of: string;
  benchmark: string | null;
  series: SeriesStats[];
  correlation: { keys: string[]; matrix: Array<Array<number | null>>; sessions: number };
  compare: Array<{ date: string; values: Record<string, number> }>;
};

export type StatsQuery = { symbols?: string[]; sector?: string; window?: number };

export function useTerminalStats(query: StatsQuery | null) {
  const params = new URLSearchParams();
  if (query?.symbols && query.symbols.length > 0) params.set("symbols", query.symbols.join(","));
  if (query?.sector) params.set("sector", query.sector);
  if (query?.window) params.set("window", String(query.window));
  const qs = params.toString();
  return useQuery<{ data: TerminalStats; meta: { unknown: string[] } }, ApiError>({
    queryKey: ["terminal", "stats", qs],
    queryFn: ({ signal }) =>
      apiFetch<{ data: TerminalStats; meta: { unknown: string[] } }>(`/terminal/stats?${qs}`, {
        signal,
      }),
    enabled: query !== null && (Boolean(query.sector) || (query.symbols?.length ?? 0) > 0),
    // Statistics move once a day, with the evening's bars.
    staleTime: 30 * 60_000,
    retry: (count, error) => error.status !== 404 && error.status !== 422 && count < 1,
  });
}

// ----------------------------------------------------------------------- screener & RV (8.3)

export type ScreenUniverse = {
  as_of: string;
  scan_as_of: string | null;
  quant_as_of: string | null;
  rows: import("./screen").ScreenRow[];
};

export type SavedScreen = {
  id: number;
  name: string;
  filters: import("./screen").Filter[];
  sort: import("./screen").Sort | null;
  updated_at: string;
};

export function useScreenUniverse() {
  return useQuery<ScreenUniverse, ApiError>({
    queryKey: ["terminal", "screen"],
    queryFn: async ({ signal }) =>
      (await apiFetch<Envelope<ScreenUniverse>>("/terminal/screen", { signal })).data,
    staleTime: 10 * 60_000,
    retry: (count, error) => error.status !== 404 && count < 2,
  });
}

const screensKey = ["terminal", "screens"] as const;

export function useSavedScreens() {
  return useQuery<SavedScreen[], ApiError>({
    queryKey: screensKey,
    queryFn: async ({ signal }) =>
      (await apiFetch<Envelope<SavedScreen[]>>("/terminal/screens", { signal })).data,
    staleTime: 5 * 60_000,
  });
}

export function useSaveScreen() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (screen: Omit<SavedScreen, "id" | "updated_at">) =>
      (await apiFetch<Envelope<SavedScreen>>("/terminal/screens", { json: screen })).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: screensKey }),
  });
}

export function useDeleteScreen() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiFetch<void>(`/terminal/screens/${id}`, { method: "DELETE" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: screensKey }),
  });
}

// --------------------------------------------------------------- watchlists, book, alerts (8.4)

export type Watchlist = { id: number; name: string; symbols: string[] };

const watchlistsKey = ["terminal", "watchlists"] as const;

export function useWatchlists() {
  return useQuery<Watchlist[], ApiError>({
    queryKey: watchlistsKey,
    queryFn: async ({ signal }) =>
      (await apiFetch<Envelope<Watchlist[]>>("/terminal/watchlists", { signal })).data,
    staleTime: 5 * 60_000,
  });
}

/** One mutation for every watchlist change; each returns the list as the server now has it. */
export function useWatchlistAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      action:
        | { type: "create"; name: string }
        | { type: "delete"; id: number }
        | { type: "add"; id: number; symbol: string }
        | { type: "remove"; id: number; symbol: string },
    ) => {
      switch (action.type) {
        case "create":
          return apiFetch("/terminal/watchlists", { json: { name: action.name } });
        case "delete":
          return apiFetch(`/terminal/watchlists/${action.id}`, { method: "DELETE" });
        case "add":
          return apiFetch(`/terminal/watchlists/${action.id}/items`, {
            json: { symbol: action.symbol },
          });
        case "remove":
          return apiFetch(
            `/terminal/watchlists/${action.id}/items/${encodeURIComponent(action.symbol)}`,
            {
              method: "DELETE",
            },
          );
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: watchlistsKey }),
  });
}

export type BookPosition = {
  key: string;
  symbol: string;
  name: string;
  sector: string | null;
  side: "long" | "short";
  trades: number;
  quantity: number;
  average_entry: number;
  last_close: number;
  last_date: string;
  market_value: number;
  unrealised_pnl: number;
  unrealised_pct: number;
  exit_costs: number;
};

export type BookRisk = {
  as_of: string;
  gross_value: number;
  net_value: number;
  holdings: Array<{
    key: string;
    value: number;
    weight_pct: number;
    annual_volatility_pct: number | null;
    beta: number | null;
    benchmark_sessions: number;
  }>;
  largest_weight_pct: number;
  effective_holdings: number;
  sessions: number;
  var_95_pct: number | null;
  var_95_value: number | null;
  cvar_95_pct: number | null;
  cvar_95_value: number | null;
  worst_day_pct: number | null;
  annual_volatility_pct: number | null;
  beta: number | null;
  benchmark_sessions: number;
  drawdown: { max_pct: number; peak: string; trough: string; recovered: string | null } | null;
  correlation: { keys: string[]; matrix: Array<Array<number | null>>; sessions: number };
};

export type Book = {
  positions: BookPosition[];
  unpriced: string[];
  risk: BookRisk | null;
  sectors: Array<{ sector: string; value: number; weight_pct: number }>;
  heat: {
    account_size: number | null;
    limit_pct: number;
    total_risk: number;
    heat_pct: number | null;
    status: string;
    incomplete: boolean;
    note: string;
  };
  totals: { market_value: number; cost: number; unrealised_pnl: number; exit_costs: number } | null;
};

export function useBook() {
  return useQuery<Book, ApiError>({
    queryKey: ["terminal", "portfolio"],
    queryFn: async ({ signal }) =>
      (await apiFetch<Envelope<Book>>("/terminal/portfolio", { signal })).data,
    staleTime: 5 * 60_000,
  });
}

export type AlertKind = "price_above" | "price_below" | "move_pct" | "volume_surge" | "scanner_buy";

export type TerminalAlert = {
  id: number;
  symbol: string | null;
  kind: AlertKind;
  threshold: number | null;
  active: boolean;
  last_triggered_on: string | null;
};

export type AlertNotice = {
  id: number;
  kind: string;
  symbol: string | null;
  session: string;
  message: string;
  read: boolean;
  created_at: string;
};

export type AlertsPayload = {
  alerts: TerminalAlert[];
  notifications: AlertNotice[];
  unread: number;
};

const alertsKey = ["terminal", "alerts"] as const;

export function useAlerts() {
  return useQuery<AlertsPayload, ApiError>({
    queryKey: alertsKey,
    queryFn: async ({ signal }) =>
      (await apiFetch<Envelope<AlertsPayload>>("/terminal/alerts", { signal })).data,
    // Checked each evening; a few minutes is plenty to notice the evening's batch.
    refetchInterval: 5 * 60_000,
    staleTime: 60_000,
  });
}

export function useAlertAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      action:
        | { type: "create"; symbol: string; kind: AlertKind; threshold: number | null }
        | { type: "delete"; id: number }
        | { type: "read" },
    ) => {
      switch (action.type) {
        case "create":
          return apiFetch("/terminal/alerts", {
            json: { symbol: action.symbol, kind: action.kind, threshold: action.threshold },
          });
        case "delete":
          return apiFetch(`/terminal/alerts/${action.id}`, { method: "DELETE" });
        case "read":
          return apiFetch("/terminal/alerts/read", { method: "POST" });
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: alertsKey }),
  });
}

// ------------------------------------------------------------------------- broker flows (8.5)

export type BrokerRow = {
  broker_no: number;
  name: string | null;
  buy_quantity: number;
  sell_quantity: number;
  net_quantity: number;
  net_amount: number;
  average_buy: number | null;
  average_sell: number | null;
};

export type FloorsheetCoverage = {
  latest: string;
  first: string;
  sessions: number;
  partial: number;
};

export type StockBrokers = {
  symbol: string;
  window: number;
  sessions: string[];
  session_count: number;
  coverage: FloorsheetCoverage;
  volume: number;
  brokers_active: number;
  top_buyers: BrokerRow[];
  top_sellers: BrokerRow[];
  buy_concentration_pct: number | null;
  sell_concentration_pct: number | null;
  leaders: number[];
  series: Array<{
    session: string;
    volume: number;
    leaders_net: number;
    leaders_cumulative: number;
  }>;
  /** P8-22's acc5 on the latest session; null when the share did not trade then. */
  accumulation: BrokerAccumulation | null;
};

export type BrokerAccumulation = {
  acc5_pct: number;
  sessions: [string, string];
  /** Ranked among the liquid half (at or above the median 20-session turnover) or all shares. */
  group: "liquid" | "all";
  rank: number;
  of: number;
  /** 1 = lowest fifth; null with fewer than 50 peers. */
  quintile: number | null;
  research: {
    tested: string;
    sample: string;
    horizon_sessions: number;
    baseline_pct: number;
    quintiles_pct: number[];
    monthly_spread_pct: number;
    t: number;
  };
};

export type MarketBrokers = {
  window: number;
  sessions: string[];
  session_count: number;
  coverage: FloorsheetCoverage;
  turnover: number;
  brokers: Array<{
    broker_no: number;
    name: string | null;
    buy_amount: number;
    sell_amount: number;
    net_amount: number;
    share_pct: number | null;
  }>;
};

export function useBrokers<T extends StockBrokers | MarketBrokers>(
  symbol: string | null,
  window: number,
) {
  const params = new URLSearchParams({ window: String(window) });
  if (symbol) params.set("symbol", symbol);
  return useQuery<T, ApiError>({
    queryKey: ["terminal", "brokers", symbol ?? "", window],
    queryFn: async ({ signal }) =>
      (await apiFetch<Envelope<T>>(`/terminal/brokers?${params}`, { signal })).data,
    staleTime: 10 * 60_000,
    retry: (count, error) => error.status !== 404 && count < 2,
  });
}

// --------------------------------------------------------------------------------- news (8.6)

export type NewsTag = "dividend" | "agm" | "issue" | "results" | "regulator" | "merger";

export type NewsItem = {
  id: number;
  title: string;
  teaser: string | null;
  url: string;
  published_at: string;
  tags: NewsTag[];
  symbols: string[];
};

export type NewsPayload = {
  data: NewsItem[];
  meta: { symbol: string | null; stale: boolean; source: string };
};

const newsKey = ["terminal", "news"] as const;

export function useNews(symbol: string | null, tag: NewsTag | null) {
  const params = new URLSearchParams({ limit: "60" });
  if (symbol) params.set("symbol", symbol);
  if (tag) params.set("tag", tag);
  return useQuery<NewsPayload, ApiError>({
    queryKey: [...newsKey, symbol ?? "", tag ?? ""],
    queryFn: ({ signal }) => apiFetch<NewsPayload>(`/terminal/news?${params}`, { signal }),
    staleTime: 5 * 60_000,
    refetchInterval: 15 * 60_000,
  });
}

export function useRefreshNews() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<Envelope<{ pages: number; seen: number; new: number }>>("/terminal/news/refresh", {
        method: "POST",
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: newsKey }),
  });
}

// ------------------------------------------------------------------------ Phase 9: pump watch

export type PumpStageKey = "accumulation" | "markup" | "distribution" | "collapse";

export type PumpFlag = { value_pct: number; market_p99_pct: number; pair?: [number, number] };

/** One share's pump-watch reading (`broker_signals.details` plus its stage). */
export type PumpReading = {
  stage: PumpStageKey | null;
  evidence: {
    run_pct?: number;
    from_high_pct?: number;
    markup_session_offset?: number;
    leaders_selling_days?: number | null;
    leaders_of?: number;
    above_low_pct?: number;
    volume_ratio?: number;
  };
  flags: Partial<Record<"crossing" | "circular" | "hhi", PumpFlag>>;
  leaders: number[];
  thin: boolean;
  turnover_median: number;
  markup_date?: string;
  news_since_run?: number;
};

export type PumpResearch = {
  tested: string;
  markup_events: number;
  collapse_after_markup_pct: number;
  collapse_any_day_pct: number;
  ride_markup: string;
  buy_accumulation: string;
};

export type PumpMarket = {
  session: string;
  research: PumpResearch;
  rows: Array<PumpReading & { symbol: string; name: string | null; sector: string | null }>;
};

export type PumpStock = {
  symbol: string;
  session: string | null;
  current: PumpReading | null;
  history: Array<{ session: string; stage: PumpStageKey | null }>;
  research: PumpResearch;
};

export function usePump<T extends PumpMarket | PumpStock>(symbol: string | null) {
  const qs = symbol ? `?symbol=${encodeURIComponent(symbol)}` : "";
  return useQuery<T, ApiError>({
    queryKey: ["terminal", "pump", symbol ?? ""],
    queryFn: async ({ signal }) =>
      (await apiFetch<Envelope<T>>(`/terminal/pump${qs}`, { signal })).data,
    staleTime: 10 * 60_000,
    retry: (count, error) => error.status !== 404 && count < 2,
  });
}

export type PreNewsEvent = {
  id: number;
  symbol: string;
  title: string;
  url: string;
  published_at: string;
  tags: string[];
  day0: string | null;
  pre_abnormal_pct: number | null;
  volume_ratio: number | null;
  reaction_pct: number | null;
  top_buyers: Array<{ broker_no: number; name: string | null; net_quantity: number }>;
  worth_a_look: boolean;
};

export type PreNews = {
  events: PreNewsEvent[];
  research: { tested: string; events: number; summary: string };
};

export function usePreNews(symbol: string | null) {
  const qs = symbol ? `?symbol=${encodeURIComponent(symbol)}` : "";
  return useQuery<PreNews, ApiError>({
    queryKey: ["terminal", "pre-news", symbol ?? ""],
    queryFn: async ({ signal }) =>
      (await apiFetch<Envelope<PreNews>>(`/terminal/pre-news${qs}`, { signal })).data,
    staleTime: 30 * 60_000,
    retry: (count, error) => error.status !== 404 && count < 2,
  });
}
