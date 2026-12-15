/** `GET /strategies`: the engine's `StrategiesResult` (ai-engine/ai_engine/schemas/quant.py, styles.py). */

export type FactorReport = {
  key: string;
  title: string;
  idea: string;
  mean_ic: number;
  ic_t_stat: number;
  hit_rate_pct: number;
  decile_returns_pct: number[];
  spread_pct: number;
  weight: number;
  verdict: "Works on NEPSE" | "Works in reverse" | "No edge" | string;
};

export type EquityPoint = {
  date: string;
  strategy: number;
  gross: number;
  filtered: number;
  benchmark: number;
};

export type YearRow = {
  year: number;
  strategy_pct: number;
  gross_pct: number;
  filtered_pct: number;
  benchmark_pct: number;
};

export type VariantKey = "model" | "gross" | "filtered" | "benchmark";

export type VariantStats = {
  key: VariantKey | string;
  label: string;
  total_return_pct: number;
  cagr_pct: number;
  sharpe: number;
  max_drawdown_pct: number;
  beat_benchmark_pct: number;
  average_holdings: number;
  turnover_pct: number;
  exposure_pct: number;
};

export type GridRow = {
  holding_sessions: number;
  top_n: number;
  cagr_pct: number;
  gross_cagr_pct: number;
  benchmark_cagr_pct: number;
  max_drawdown_pct: number;
  composite_ic_t_stat: number;
};

export type Backtest = {
  start: string;
  end: string;
  periods: number;
  holding_sessions: number;
  top_n: number;
  variants: VariantStats[];
  equity: EquityPoint[];
  years: YearRow[];
  composite_ic: number;
  composite_ic_t_stat: number;
  decile_returns_pct: number[];
  top_minus_bottom_pct: number;
  robustness: GridRow[];
};

export type QuantPick = {
  rank: number;
  symbol: string;
  name: string | null;
  sector: string | null;
  close: number;
  score: number;
  percentile: number;
  reasons: { key: string; title: string; contribution: number }[];
};

export type QuantResult = {
  as_of: string;
  universe: number;
  stocks: number;
  factors: FactorReport[];
  backtest: Backtest | null;
  picks: QuantPick[];
  scores: Record<string, number>;
  method: string;
  caveats: string[];
};

export type StyleKey = "buffett" | "graham" | "templeton" | "simons" | "momentum";
export type FitLevel = "strong" | "partial" | "weak";

export type RuleCheck = { key: string; label: string; passed: boolean | null; value: string };

export type StyleFit = {
  symbol: string;
  name: string | null;
  sector: string | null;
  close: number;
  level: FitLevel;
  score_pct: number;
  checks: RuleCheck[];
};

export type Evidence = {
  factor: string;
  title: string;
  side: "high" | "low";
  side_return_pct: number;
  market_return_pct: number;
  t_stat: number;
  summary: string;
};

export type StyleReport = {
  key: StyleKey;
  investor: string;
  approach: string;
  philosophy: string;
  nepse_note: string;
  rules: string[];
  cannot_check: string[];
  evidence: Evidence[];
  fits: StyleFit[];
  strong: number;
  partial: number;
};

export type StyleRow = {
  symbol: string;
  name: string | null;
  sector: string | null;
  close: number;
  tradeable: boolean;
  scores: Partial<Record<StyleKey, number>>;
};

export type StylesResult = {
  as_of: string;
  styles: StyleReport[];
  rows: StyleRow[];
  coverage: Record<string, number>;
  notes: string[];
};

export type StrategiesResponse = {
  data: { quant: QuantResult; styles: StylesResult };
  meta: { as_of: string; built_at: string | null; stocks: number };
};
