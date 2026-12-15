/** `GET /api/v1/alpha-portfolio` (Phase 7.9). Mirrors ai-engine/contracts/alpha_portfolio_result. */

export type FactorContribution = { key: string; title: string; contribution: number };

export type AlphaEntry = {
  symbol: string;
  name: string | null;
  sector: string | null;
  price: number;
  rank: number;
  percentile: number;
  stop_price: number;
  term_ends_on: string;
  reasons: FactorContribution[];
  why: string;
};

export type ExitCode = "stop" | "trail" | "illiquid" | "decay" | "term" | "delisted";

export type AlphaExit = {
  symbol: string;
  name: string | null;
  sector: string | null;
  opened_on: string;
  entry_price: number;
  price: number;
  weeks_held: number;
  return_pct: number;
  net_return_pct: number;
  percentile: number | null;
  code: ExitCode;
  why: string;
};

export type PositionStatus = "new" | "holding" | "renewed" | "watch";

export type AlphaPosition = {
  symbol: string;
  name: string | null;
  sector: string | null;
  opened_on: string;
  entry_price: number;
  price: number;
  weeks_held: number;
  term_ends_on: string;
  return_pct: number;
  net_return_pct: number;
  high_since_entry: number;
  stop_price: number;
  trail_price: number | null;
  percentile: number | null;
  status: PositionStatus;
  note: string;
};

export type AlphaCandidate = {
  symbol: string;
  name: string | null;
  sector: string | null;
  price: number;
  rank: number;
  percentile: number;
  why_not: string;
};

export type AlphaEquityPoint = {
  date: string;
  portfolio: number;
  gross: number;
  benchmark: number;
};

export type AlphaBacktest = {
  start: string;
  end: string;
  weeks: number;
  cagr_pct: number;
  gross_cagr_pct: number;
  benchmark_cagr_pct: number;
  max_drawdown_pct: number;
  benchmark_max_drawdown_pct: number;
  sharpe: number;
  trades: number;
  win_rate_pct: number;
  average_trade_pct: number;
  average_weeks_held: number;
  turnover_pct: number;
  beat_benchmark_years: number;
  years_count: number;
  exits: Partial<Record<ExitCode, number>>;
  equity: AlphaEquityPoint[];
  years: { year: number; portfolio_pct: number; gross_pct: number; benchmark_pct: number }[];
  robustness: {
    term_weeks: number;
    stops: boolean;
    cagr_pct: number;
    max_drawdown_pct: number;
    trades: number;
  }[];
};

export type AlphaReview = {
  as_of: string;
  next_review_on: string;
  universe: number;
  slots: number;
  entries: AlphaEntry[];
  exits: AlphaExit[];
  holdings: AlphaPosition[];
  watchlist: AlphaCandidate[];
  week: { return_pct: number; benchmark_pct: number } | null;
  backtest: AlphaBacktest | null;
  rules: string[];
  caveats: string[];
};

export type AlphaChangeWeek = {
  as_of: string;
  entries: {
    symbol: string;
    name: string | null;
    sector: string | null;
    price: number;
    rank: number | null;
    why: string | null;
    still_held: boolean;
  }[];
  exits: {
    symbol: string;
    name: string | null;
    sector: string | null;
    opened_on: string;
    entry_price: number;
    price: number | null;
    net_return_pct: number | null;
    weeks_held: number | null;
    code: ExitCode | null;
    why: string | null;
  }[];
};

export type AlphaRecord = {
  started_on: string | null;
  reviews: number;
  nav: number;
  benchmark_nav: number;
  return_pct: number;
  benchmark_return_pct: number;
  open_positions: number;
  closed_trades: number;
  win_rate_pct: number | null;
  average_net_pct: number | null;
};

export type AlphaPortfolioResponse = {
  data: {
    review: AlphaReview;
    record: AlphaRecord;
    nav: {
      as_of: string;
      nav: number;
      benchmark_nav: number;
      week_return_pct: number | null;
      benchmark_week_pct: number | null;
    }[];
    changes: AlphaChangeWeek[];
  };
  meta: { as_of: string; built_at: string | null; stocks: number };
};
