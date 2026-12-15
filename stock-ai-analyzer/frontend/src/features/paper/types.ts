import type { Backtest } from "@/features/strategies/types";

/** `GET /paper/accounts` and `GET /paper/accounts/{key}` (backend app/Application/Services/Paper). */

export type AccountKey =
  | "alpha"
  | "quant"
  | "style-buffett"
  | "style-graham"
  | "style-templeton"
  | "style-simons"
  | "style-momentum";

export type FillMode = "next_open" | "signal_close";

export type Readiness = {
  level: "too_early" | "early" | "meaningful";
  label: string;
  note: string;
};

export type AccountMeta = {
  title: string;
  short: string;
  group: string;
  href: string;
  rules: string[];
  rebalance: string;
};

export type PaperSummary = {
  equity: number;
  cash: number;
  holdings_value: number;
  return_pct: number;
  market_equity: number;
  market_return_pct: number;
  index_return_pct: number | null;
  realised_pnl: number;
  unrealised_pnl: number;
  fees_paid: number;
  tax_paid: number;
  traded_value: number;
  trades: number;
  skipped: number;
  closed_trades: number;
  winning_trades: number;
  max_drawdown_pct: number;
};

export type ReturnStats = {
  total_pct: number;
  annualised_pct: number | null;
  market_pct: number;
  excess_pct: number;
  best_day_pct: number | null;
  worst_day_pct: number | null;
  up_days_pct: number | null;
  beat_market_days_pct: number | null;
};

export type RiskStats = {
  volatility_pct: number | null;
  market_volatility_pct: number | null;
  sharpe: number | null;
  sortino: number | null;
  max_drawdown_pct: number;
  max_drawdown_sessions: number;
  current_drawdown_pct: number;
  calmar: number | null;
};

export type VsMarketStats = {
  beta: number | null;
  alpha_annual_pct: number | null;
  correlation: number | null;
  tracking_error_pct: number | null;
  information_ratio: number | null;
  t_stat: number | null;
};

export type TradeStats = {
  closed: number;
  hit_rate_pct: number | null;
  average_win_pct: number | null;
  average_loss_pct: number | null;
  profit_factor: number | null;
  expectancy: number | null;
  average_days_held: number | null;
  best?: { symbol: string; pnl: number; pnl_pct: number | null } | null;
  worst?: { symbol: string; pnl: number; pnl_pct: number | null } | null;
};

export type ActivityStats = {
  exposure_pct: number;
  turnover_pct: number;
  fee_drag_pct: number;
  tax_drag_pct: number;
  orders: number;
  skipped: number;
};

export type Analytics = {
  sessions: number;
  readiness: Readiness;
  return: ReturnStats;
  risk: RiskStats;
  vs_market: VsMarketStats;
  trades: TradeStats;
  activity: ActivityStats;
  daily: { date: string; return_pct: number; market_pct: number; excess_pct: number }[];
  drawdown: { date: string; drawdown_pct: number }[];
  histogram: { from: number; to: number; days: number }[];
  monthly: { month: string; return_pct: number; market_pct: number }[];
  contribution: {
    symbol: string;
    sector: string | null;
    pnl: number;
    pts: number;
    open: boolean;
    trades: number;
  }[];
  sectors: { sector: string; weight_pct: number; holdings: number; pnl: number }[];
};

export type LedgerRow = {
  date: string;
  signal_date: string;
  side: "buy" | "sell" | "skip";
  symbol: string;
  qty: number;
  price: number;
  gross: number;
  fees: number;
  tax: number;
  net_cash: number;
  cash_after: number;
  note: string | null;
};

export type Holding = {
  key: string;
  position_id: number | null;
  symbol: string;
  name: string | null;
  sector: string | null;
  opened_on: string;
  days_held: number;
  qty: number;
  average_cost: number;
  cost: number;
  price: number;
  value: number;
  pnl: number;
  pnl_pct: number;
  weight_pct: number;
  reason: string | null;
};

export type ClosedTrade = {
  key: string;
  position_id: number | null;
  symbol: string;
  sector: string | null;
  opened_on: string;
  closed_on: string;
  days_held: number;
  qty: number;
  entry_price: number;
  exit_price: number;
  cost: number;
  proceeds: number;
  fees: number;
  tax: number;
  pnl: number;
  pnl_pct: number | null;
  reason: string | null;
};

export type PendingOrder = {
  signal_date: string;
  side: "buy" | "sell";
  symbol: string;
  qty: number | null;
  note: string | null;
};

export type CurvePoint = {
  date: string;
  equity: number;
  cash: number;
  invested: number;
  market: number;
  index: number | null;
};

export type PaperAccount = {
  key: AccountKey;
  meta: AccountMeta;
  capital: number;
  fill: FillMode;
  slippage_bps: number;
  as_of: string;
  started_on: string;
  gains_tax_pct: number;
  fee_note: string;
  summary: PaperSummary;
  holdings: Holding[];
  closed: ClosedTrade[];
  ledger: LedgerRow[];
  pending: PendingOrder[];
  curve: CurvePoint[];
  extras: {
    backtest?: Backtest | null;
    thresholds?: { buy_at: number; sell_below: number; max_holdings: number };
  };
  analytics: Analytics;
};

export type DeskRow = {
  key: AccountKey;
  meta: AccountMeta;
  started_on: string;
  as_of: string;
  summary: PaperSummary;
  holdings: number;
  pending: number;
  readiness: Readiness;
  sessions: number;
  return: ReturnStats;
  risk: RiskStats;
  vs_market: VsMarketStats;
  trades: TradeStats;
  activity: ActivityStats;
  spark: { date: string; equity: number }[];
};

export type PaperDesk = {
  capital: number;
  fill: FillMode;
  as_of: string | null;
  fee_note: string | null;
  accounts: DeskRow[];
  comparison: ({ date: string } & Partial<
    Record<AccountKey | "market" | "index", number | null>
  >)[];
  correlation: { keys: AccountKey[]; values: (number | null)[][] };
  consensus: {
    symbol: string;
    name: string | null;
    sector: string | null;
    price: number;
    accounts: AccountKey[];
    count: number;
    average_pnl_pct: number;
  }[];
  method: string;
};

export type EvidenceLine = { text: string; source: string };

export type PaperStockAccount = {
  key: AccountKey;
  meta: AccountMeta;
  status: "holding" | "pending" | "closed" | "never";
  qty: number;
  average_cost: number | null;
  price: number | null;
  value: number | null;
  weight_pct: number | null;
  opened_on: string | null;
  days_held: number | null;
  pnl: number;
  pnl_pct: number | null;
  pts: number;
  closed_trades: number;
  why_bought: string | null;
  why_sold: string | null;
  pending: PendingOrder[];
  account_return_pct: number;
};

export type PaperTradePath = {
  account: AccountKey;
  open: boolean;
  opened_on: string;
  closed_on: string | null;
  days_held: number;
  entry_price: number;
  last_price: number;
  move_pct: number;
  market_pct: number;
  excess_pct: number;
  mfe_pct: number;
  mae_pct: number;
  pnl: number;
  pnl_pct: number | null;
};

export type ProspectHorizon = {
  sessions: number;
  label: string;
  windows: number;
  enough: boolean;
  up_pct?: number;
  p10_pct?: number;
  p25_pct?: number;
  median_pct?: number;
  p75_pct?: number;
  p90_pct?: number;
  bear_price?: number;
  base_price?: number;
  bull_price?: number;
};

export type StyleView = {
  key: string;
  account: AccountKey;
  investor: string;
  idea: string;
  score_pct: number | null;
  first_score_pct: number | null;
  checks: { key: string; label: string; passed: boolean | null; value: string }[];
  in_list: boolean;
};

export type PaperStock = {
  symbol: string;
  name: string | null;
  sector: string | null;
  stock_id: number;
  as_of: string | null;
  last_close: number | null;
  change_pct: number | null;
  capital: number;
  fill: FillMode;
  paper: {
    traded: boolean;
    first_buy: string | null;
    holding_accounts: number;
    accounts: PaperStockAccount[];
    position: {
      qty: number;
      cost: number;
      value: number;
      average_cost: number;
      pnl: number;
      pnl_pct: number | null;
    } | null;
    realised_pnl: number;
    total_pnl: number;
    costs_paid: number;
    ledger: (LedgerRow & { account: AccountKey; account_title: string })[];
    pending: (PendingOrder & { account: AccountKey; account_title: string })[];
  };
  trade_analytics: PaperTradePath[];
  relative: { date: string; stock: number; market: number }[];
  technicals: {
    available: boolean;
    close?: number;
    ema21?: number | null;
    ema50?: number | null;
    ema200?: number | null;
    rsi14?: number | null;
    atr14?: number | null;
    atr_pct?: number | null;
    high_52w?: number;
    low_52w?: number;
    range_position_pct?: number | null;
    from_high_pct?: number;
    returns?: { label: string; pct: number | null }[];
    average_volume_20?: number;
    average_turnover_20?: number;
    volume_ratio?: number | null;
  };
  risk: {
    sessions: number;
    volatility_pct: number | null;
    beta: number | null;
    correlation: number | null;
    var95_pct: number | null;
    var95_npr: number | null;
    max_drawdown_1y_pct: number;
    from_peak_pct: number;
    days_to_exit: number | null;
    no_trade_days_60: number;
  };
  models: {
    history: ({ date: string; quant: number | null } & Record<string, number | null | string>)[];
    quant: {
      percentile: number | null;
      first_percentile: number | null;
      rank: number | null;
      reasons: { key: string; title: string; contribution: number }[];
    };
    styles: StyleView[];
  };
  alpha: {
    id: number;
    opened_on: string;
    entry_price: number;
    entry_rank: number | null;
    entry_why: string | null;
    closed_on: string | null;
    exit_price: number | null;
    exit_code: string | null;
    exit_why: string | null;
    stop_price: number | null;
    trail_price: number | null;
    term_ends_on: string | null;
  }[];
  scan: {
    scanned_on: string;
    decision: string | null;
    rationale: string | null;
    setup_score: number | null;
    bias: string | null;
    structure: string | null;
    last_event: string | null;
    range_zone: string | null;
    warnings: string[];
    outlook: {
      bars: number;
      label: string;
      sample: number;
      up_rate: number | null;
      median_move_pct: number | null;
      low_move_pct: number | null;
      high_move_pct: number | null;
      band_low: number | null;
      band_high: number | null;
    }[];
    levels: {
      type: string;
      price_low: number;
      price_high: number;
      strength: number;
      touches: number | null;
    }[];
    plans: {
      direction: "long" | "short";
      entry_type: string;
      entry_price: number;
      stop_price: number;
      targets: number[];
      rr_net: number;
      risk_pct: number;
      reward_pct: number;
    }[];
  } | null;
  profile: {
    trend: { summary: string; golden_alignment: boolean | null } | null;
    read: {
      verdict: string;
      headline: string;
      hits: { key: string; title: string; why: string; effect: string; kind: string }[];
    } | null;
    quick_trend: {
      state: string;
      headline: string;
      probability?: {
        estimate_pct: number;
        low_pct: number;
        high_pct: number;
        expected_r: number;
        method: string;
      };
    } | null;
    performance: { label: string; sessions: number; return_pct: number | null }[];
    liquidity: { average_turnover: number; sessions_without_trade: number } | null;
  } | null;
  prospects: { from: string | null; sessions: number; horizons: ProspectHorizon[]; note: string };
  working: EvidenceLine[];
  not_working: EvidenceLine[];
  balance: { label: string; tone: "good" | "bad" | "neutral"; for: number; against: number };
  bars: { date: string; open: number; high: number; low: number; close: number; volume: number }[];
};
