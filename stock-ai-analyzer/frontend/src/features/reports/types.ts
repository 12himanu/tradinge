/** `GET /api/v1/reports/*` — report cards grading the hotlist, alpha portfolio and pulse. */

import type { DecisionAction } from "@/lib/api/types";

export type NextSession = {
  date: string;
  open: number;
  close: number;
  gap_pct: number;
  high_pct: number;
  low_pct: number;
  change_pct: number;
};

export type ToDate = {
  date: string;
  close: number;
  sessions: number;
  change_pct: number;
  best_pct: number;
  worst_pct: number;
};

export type MarketDay = {
  date: string;
  median_pct: number;
  average_pct: number;
  up_pct: number;
  stocks: number;
  partial: boolean;
};

export type PlanStatus = "not_triggered" | "open" | "stop" | "target" | "time";

export type PlanOutcome = {
  entry_type: string | null;
  entry: number;
  stop: number;
  target: number | null;
  status: PlanStatus;
  entry_date: string | null;
  exit_date: string | null;
  r: number | null;
};

export type HotlistPick = {
  symbol: string;
  name: string | null;
  sector: string | null;
  price: number;
  setup_score: number | null;
  bias: string | null;
  rationale: string | null;
  has_viable_plan: boolean;
  next: NextSession | null;
  to_date: ToDate | null;
  vs_market_pct: number | null;
  call_right: boolean | null;
  plan: PlanOutcome | null;
};

export type GroupSummary = {
  picks: number;
  graded: number;
  up: number;
  down: number;
  average_next_pct: number | null;
  average_to_date_pct: number | null;
  right_pct: number | null;
};

export type HotlistHistoryRow = {
  session: string;
  next_session: string;
  market_pct: number;
} & Record<DecisionAction, { picks: number; average_pct: number | null }>;

export type HotlistReport = {
  session: string;
  last_bar: string | null;
  sessions: { date: string; stocks: number; buys: number; partial: boolean }[];
  market_next: MarketDay | null;
  groups: Record<DecisionAction, { picks: HotlistPick[]; summary: GroupSummary }>;
  history: HotlistHistoryRow[];
  per_group: number;
};

export type PathPoint = { date: string; close: number; pct: number };

export type AlphaReportPosition = {
  id: number;
  symbol: string;
  name: string | null;
  sector: string | null;
  opened_on: string;
  closed_on: string | null;
  entry_price: number;
  entry_rank: number | null;
  entry_why: string | null;
  price: number;
  return_pct: number;
  net_return_pct: number | null;
  best_pct: number;
  worst_pct: number;
  sessions: number;
  exit_code: string | null;
  exit_why: string | null;
  stop_price: number | null;
  trail_price: number | null;
  status: string;
  note: string | null;
  path: PathPoint[];
};

export type AlphaBatch = {
  opened_on: string;
  count: number;
  still_held: number;
  average_pct: number | null;
  up: number;
  best: { symbol: string; return_pct: number } | null;
  worst: { symbol: string; return_pct: number } | null;
  symbols: string[];
};

export type AlphaReportData = {
  started_on: string;
  as_of: string;
  slots: number;
  positions: AlphaReportPosition[];
  batches: AlphaBatch[];
  sectors: { sector: string; positions: number; average_pct: number | null }[];
  daily: { date: string; portfolio: number; benchmark: number; held: number }[];
  weekly: { date: string; nav: number; benchmark_nav: number; entries: number; exits: number }[];
};

export type SignalStatus = PlanStatus | "pending" | "gapped_below_stop";

export type PulseSignal = {
  symbol: string;
  name: string | null;
  sector: string | null;
  reference_close: number;
  stop: number;
  target: number;
  entry: number | null;
  next: NextSession | null;
  to_date: ToDate | null;
  status: SignalStatus;
  entry_date: string | null;
  exit_date: string | null;
  r: number | null;
};

export type GradedRow = {
  symbol: string;
  name: string | null;
  sector: string | null;
  close: number;
  return_pct: number | null;
  month_pct: number | null;
  next: NextSession | null;
  to_date: ToDate | null;
};

export type GradedList = {
  rows: GradedRow[];
  summary: {
    count: number;
    graded: number;
    up: number;
    average_next_pct: number | null;
    average_to_date_pct: number | null;
    vs_market_pct: number | null;
  };
};

export type PulseHistoryRow = {
  session: string;
  breadth_pct: number | null;
  day_median_pct: number | null;
  next_session: string | null;
  market_next_pct: number | null;
  aligned: { count: number; average_pct: number | null };
  gainers: { count: number; average_pct: number | null };
  signals: { count: number; average_pct: number | null };
  track_total_r: number | null;
};

export type PulseReportData = {
  session: string;
  last_bar: string | null;
  sessions: { date: string; signals: number }[];
  market_next: MarketDay | null;
  windows: {
    key: "day" | "week" | "month";
    label: string;
    market: { breadth_pct: number; median_return_pct: number; advancers: number; stocks: number };
    sectors: { sector: string; stocks: number; advancers: number; median_return_pct: number }[];
  }[];
  signals: PulseSignal[];
  aligned: GradedList;
  gainers: GradedList;
  losers: GradedList;
  sectors_next: { sector: string; stocks: number; median_pct: number }[];
  history: PulseHistoryRow[];
};

export type OhlcBar = { date: string; open: number; high: number; low: number; close: number };

export type AlphaPositionDetail = {
  id: number;
  symbol: string;
  name: string | null;
  sector: string | null;
  opened_on: string;
  closed_on: string | null;
  entry_price: number;
  entry_rank: number | null;
  entry_percentile: number | null;
  entry_why: string | null;
  entry_reasons: { key: string; title: string; contribution: number }[];
  exit_price: number | null;
  exit_code: string | null;
  exit_why: string | null;
  price: number;
  return_pct: number;
  net_return_pct: number | null;
  weeks_held: number | null;
  sessions: number;
  high_since_entry: number;
  low_since_entry: number;
  best_pct: number;
  worst_pct: number;
  after_exit: {
    sessions: number;
    last_date: string;
    last_close: number;
    change_pct: number;
  } | null;
  weeks: {
    as_of: string;
    price: number | null;
    return_pct: number | null;
    net_return_pct: number | null;
    percentile: number | null;
    stop_price: number | null;
    trail_price: number | null;
    status: string;
    note: string | null;
  }[];
  bars: OhlcBar[];
};
