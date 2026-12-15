/** `GET /api/v1/market-pulse` — mirrors ai-engine/contracts/pulse_result.schema.json (Phase 7.5). */

export type WindowKey = "day" | "week" | "month";
export type TradeAction = "buy_next_open" | "hold" | "sell_next_open";

export type MarketMove = {
  stocks: number;
  advancers: number;
  decliners: number;
  unchanged: number;
  breadth_pct: number;
  median_return_pct: number;
  average_return_pct: number;
};

export type SectorMove = {
  sector: string;
  stocks: number;
  advancers: number;
  median_return_pct: number;
};

export type Mover = {
  symbol: string;
  name: string | null;
  sector: string | null;
  close: number;
  return_pct: number;
  turnover: number;
};

export type Scorecard = {
  trades: number;
  wins: number;
  win_rate: number | null;
  average_r: number | null;
  total_r: number;
};

export type PulseWindow = {
  key: WindowKey;
  label: string;
  sessions: number;
  start: string;
  market: MarketMove;
  sectors: SectorMove[];
  gainers: Mover[];
  losers: Mover[];
  scorecard: Scorecard;
};

export type AlignedStock = {
  symbol: string;
  name: string | null;
  sector: string | null;
  close: number;
  day_pct: number;
  week_pct: number;
  month_pct: number;
  quarter_pct: number;
  turnover: number;
};

export type QuickTrade = {
  symbol: string;
  name: string | null;
  sector: string | null;
  action: TradeAction;
  advice: string;
  signal_date: string;
  entry_date: string | null;
  entry: number | null;
  reference_close: number;
  stop: number;
  initial_stop: number;
  target: number;
  risk_pct: number;
  risk_per_share: number;
  last_close: number;
  r_now: number | null;
  sessions_held: number;
  sessions_left: number;
  breakeven: boolean;
  volume_ratio: number;
  month_return_pct: number;
  quarter_return_pct: number;
  /** Opportunity-or-trap verdict on the last close (Phase 7.7). */
  read_verdict?: ReadVerdict | null;
  read_headline?: string | null;
};

export type ReadVerdict = "opportunity" | "mixed" | "trap" | "caution" | "neutral" | "avoid";

export type ClosedTrade = {
  symbol: string;
  name: string | null;
  signal_date: string;
  entry_date: string;
  exit_date: string;
  entry: number;
  exit: number;
  reason: "stop" | "target" | "time";
  r_net: number;
  return_pct: number;
};

export type SetupRules = { name: string; summary: string; rules: string[]; tested: string };

/**
 * The NEPSE index backdrop (P7-13c): new quick-trend signals take full size while the index is up
 * over 120 sessions and half size while it is down. Unknown (no current index bar) keeps full size.
 */
export type MarketFilter = {
  status: "strong" | "weak" | "unknown";
  index_as_of: string | null;
  index_close: number | null;
  index_return_pct: number | null;
  sessions: number;
  size_factor: number;
  reason: string;
};

export type Pulse = {
  as_of: string;
  stocks: number;
  windows: PulseWindow[];
  aligned: AlignedStock[];
  signals: QuickTrade[];
  open_trades: QuickTrade[];
  closed_trades: ClosedTrade[];
  track_record: Scorecard;
  setup: SetupRules;
  /** Absent on pulses filed before the market filter existed. */
  market_filter?: MarketFilter;
};

export type PeriodStats = {
  period: string;
  trades: number;
  win_rate: number | null;
  average_r: number | null;
  total_r: number;
};

/** One scheduled re-test of the setup (weekly: last 12 months; monthly: last 3 years). */
export type ReviewStats = {
  period: "weekly" | "monthly";
  label: string;
  as_of: string;
  starts_on: string;
  tested_at: string | null;
  stocks: number;
  /** The engine summary's own window, same as starts_on / as_of. */
  start: string;
  end: string;
  trades: number;
  win_rate: number | null;
  average_r: number | null;
  total_r: number;
  median_r: number | null;
  profit_factor: number | null;
  max_drawdown_r: number;
  average_win_r: number | null;
  average_loss_r: number | null;
  months: number;
  months_positive: number;
  exits: Record<string, number>;
  by_year: PeriodStats[];
  by_month: PeriodStats[];
  /** Trades by the NEPSE backdrop on the signal day ("strong", "weak", "unknown"); absent on
   * re-tests filed before the market filter (P7-13c). */
  by_market?: PeriodStats[];
};

export type SetupHealth = {
  status: "active" | "paused" | "unreviewed";
  reason: string;
  weekly: ReviewStats | null;
  monthly: ReviewStats | null;
};

export type PulseResponse = {
  data: Pulse;
  meta: { as_of: string; built_at: string | null; health?: SetupHealth };
};
