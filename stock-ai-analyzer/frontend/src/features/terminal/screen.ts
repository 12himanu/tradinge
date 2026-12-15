/**
 * The `EQS` screener and `RV` peer table (Phase 8.3), as pure functions over the universe rows.
 *
 * About 280 rows, so filtering happens in the browser as you type. The field list is mirrored in
 * backend SavedScreen::NUMBER_FIELDS / TEXT_FIELDS / BOOLEAN_FIELDS, which validates saved screens.
 */

import type { MonitorShare } from "./api";

export type ScreenRow = MonitorShare & {
  sma50: number | null;
  sma200: number | null;
  pe_ratio: number | null;
  pbv: number | null;
  eps: number | null;
  book_value: number | null;
  cash_dividend_pct: number | null;
  bonus_dividend_pct: number | null;
  dividend_yield_pct: number | null;
  fundamentals_as_of: string | null;
  rsi14: number | null;
  vs_sma50_pct: number | null;
  vs_sma200_pct: number | null;
  range_52w_pct: number | null;
  decision: string | null;
  setup_score: number | null;
  bias: string | null;
  quant_pct: number | null;
};

export type FieldKind = "number" | "text" | "boolean";

export type FieldDef = {
  key: keyof ScreenRow & string;
  label: string;
  kind: FieldKind;
  group: "Price" | "Fundamentals" | "Technicals" | "Signals";
  /** Unit shown beside a number. */
  unit?: string;
};

export const FIELDS: readonly FieldDef[] = [
  { key: "close", label: "Last price", kind: "number", group: "Price" },
  { key: "change_pct", label: "1D change", kind: "number", group: "Price", unit: "%" },
  { key: "return_1w_pct", label: "1W return", kind: "number", group: "Price", unit: "%" },
  { key: "return_1m_pct", label: "1M return", kind: "number", group: "Price", unit: "%" },
  { key: "return_3m_pct", label: "3M return", kind: "number", group: "Price", unit: "%" },
  { key: "turnover", label: "Turnover (NPR)", kind: "number", group: "Price" },
  { key: "volume_ratio", label: "Volume × median", kind: "number", group: "Price", unit: "×" },
  { key: "market_cap", label: "Market cap (NPR)", kind: "number", group: "Fundamentals" },
  { key: "pe_ratio", label: "P/E", kind: "number", group: "Fundamentals" },
  { key: "pbv", label: "P/BV", kind: "number", group: "Fundamentals" },
  { key: "eps", label: "EPS", kind: "number", group: "Fundamentals" },
  { key: "book_value", label: "Book value", kind: "number", group: "Fundamentals" },
  {
    key: "dividend_yield_pct",
    label: "Cash yield",
    kind: "number",
    group: "Fundamentals",
    unit: "%",
  },
  {
    key: "bonus_dividend_pct",
    label: "Bonus shares",
    kind: "number",
    group: "Fundamentals",
    unit: "%",
  },
  { key: "sector", label: "Sector", kind: "text", group: "Fundamentals" },
  { key: "rsi14", label: "RSI 14", kind: "number", group: "Technicals" },
  { key: "vs_sma50_pct", label: "vs 50-day avg", kind: "number", group: "Technicals", unit: "%" },
  { key: "vs_sma200_pct", label: "vs 200-day avg", kind: "number", group: "Technicals", unit: "%" },
  {
    key: "range_52w_pct",
    label: "52-week position",
    kind: "number",
    group: "Technicals",
    unit: "%",
  },
  { key: "above_sma50", label: "Above 50-day avg", kind: "boolean", group: "Technicals" },
  { key: "above_sma200", label: "Above 200-day avg", kind: "boolean", group: "Technicals" },
  { key: "new_high", label: "New 52-week high", kind: "boolean", group: "Technicals" },
  { key: "new_low", label: "New 52-week low", kind: "boolean", group: "Technicals" },
  { key: "traded", label: "Traded on the session", kind: "boolean", group: "Technicals" },
  { key: "decision", label: "Scanner decision", kind: "text", group: "Signals" },
  { key: "setup_score", label: "Setup score", kind: "number", group: "Signals" },
  { key: "bias", label: "Scanner bias", kind: "text", group: "Signals" },
  { key: "quant_pct", label: "Quant percentile", kind: "number", group: "Signals" },
];

const BY_KEY = new Map(FIELDS.map((f) => [f.key, f]));

export function fieldDef(key: string): FieldDef | undefined {
  return BY_KEY.get(key as FieldDef["key"]);
}

export type Op = "gte" | "lte" | "eq";

export type Filter = { field: string; op: Op; value: number | string | boolean };

export type Sort = { field: string; dir: "asc" | "desc" };

/** A share passes only if every filter holds. A missing value never passes a filter on it. */
export function matches(row: ScreenRow, filter: Filter): boolean {
  const def = fieldDef(filter.field);
  if (!def) return true;
  const value = row[def.key];
  if (value === null || value === undefined) return false;
  switch (def.kind) {
    case "number":
      if (typeof value !== "number" || typeof filter.value !== "number") return false;
      return filter.op === "gte"
        ? value >= filter.value
        : filter.op === "lte"
          ? value <= filter.value
          : value === filter.value;
    case "text":
      return String(value).toLowerCase() === String(filter.value).toLowerCase();
    case "boolean":
      return value === filter.value;
  }
}

export function applyScreen(
  rows: readonly ScreenRow[],
  filters: readonly Filter[],
  sort: Sort | null,
): ScreenRow[] {
  const kept = rows.filter((row) => filters.every((f) => matches(row, f)));
  if (!sort) return kept;
  const dir = sort.dir === "asc" ? 1 : -1;
  return [...kept].sort((a, b) => {
    const x = a[sort.field as keyof ScreenRow];
    const y = b[sort.field as keyof ScreenRow];
    // Missing values sort last whichever way the column is sorted.
    if (x === null || x === undefined) return y === null || y === undefined ? 0 : 1;
    if (y === null || y === undefined) return -1;
    if (typeof x === "number" && typeof y === "number") return dir * (x - y);
    return dir * String(x).localeCompare(String(y));
  });
}

/** Ready-made screens to start from. Each is a plain filter list the user can edit. */
export const PRESETS: ReadonlyArray<{ name: string; hint: string; filters: Filter[]; sort: Sort }> =
  [
    {
      name: "Cheap and paying",
      hint: "P/E up to 15, P/BV up to 2, a cash dividend",
      filters: [
        { field: "pe_ratio", op: "lte", value: 15 },
        { field: "pe_ratio", op: "gte", value: 0.01 },
        { field: "pbv", op: "lte", value: 2 },
        { field: "dividend_yield_pct", op: "gte", value: 1 },
      ],
      sort: { field: "pe_ratio", dir: "asc" },
    },
    {
      name: "Leaders",
      hint: "Above the 200-day average, up over 3 months, quant top 30%",
      filters: [
        { field: "above_sma200", op: "eq", value: true },
        { field: "return_3m_pct", op: "gte", value: 5 },
        { field: "quant_pct", op: "gte", value: 70 },
      ],
      sort: { field: "return_3m_pct", dir: "desc" },
    },
    {
      name: "Scanner BUYs",
      hint: "Today's BUY decisions from the scanner",
      filters: [{ field: "decision", op: "eq", value: "buy" }],
      sort: { field: "setup_score", dir: "desc" },
    },
    {
      name: "Oversold in an uptrend",
      hint: "RSI under 40 while above the 200-day average",
      filters: [
        { field: "rsi14", op: "lte", value: 40 },
        { field: "above_sma200", op: "eq", value: true },
      ],
      sort: { field: "rsi14", dir: "asc" },
    },
  ];

// ---------------------------------------------------------------------------------------- CSV

const CSV_COLUMNS: Array<keyof ScreenRow & string> = [
  "symbol",
  "name",
  "sector",
  "close",
  "change_pct",
  "return_1m_pct",
  "return_3m_pct",
  "turnover",
  "market_cap",
  "pe_ratio",
  "pbv",
  "eps",
  "dividend_yield_pct",
  "rsi14",
  "vs_sma200_pct",
  "range_52w_pct",
  "decision",
  "setup_score",
  "quant_pct",
  "last_date",
];

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: readonly ScreenRow[]): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const row of rows) lines.push(CSV_COLUMNS.map((c) => csvCell(row[c])).join(","));
  return `${lines.join("\n")}\n`;
}

// ----------------------------------------------------------------------------------------- RV

/** Fewer peers with a value than this, and a z-score is not shown. */
export const MIN_PEERS = 5;

export type PeerMetric = "pe_ratio" | "pbv" | "dividend_yield_pct" | "return_3m_pct";

export const PEER_METRICS: ReadonlyArray<{
  key: PeerMetric;
  label: string;
  cheapIsLow: boolean | null;
}> = [
  { key: "pe_ratio", label: "P/E", cheapIsLow: true },
  { key: "pbv", label: "P/BV", cheapIsLow: true },
  { key: "dividend_yield_pct", label: "Cash yield", cheapIsLow: false },
  { key: "return_3m_pct", label: "3M return", cheapIsLow: null },
];

export type PeerStat = { median: number | null; n: number; z: Record<string, number | null> };

/**
 * Each metric's sector median and every peer's z-score against the sector. A loss-making share
 * (P/E at or below zero) is left out of the P/E figures, where it would read as "cheapest".
 */
export function peerStats(peers: readonly ScreenRow[], metric: PeerMetric): PeerStat {
  const usable = peers.filter((p) => {
    const v = p[metric];
    return typeof v === "number" && (metric !== "pe_ratio" || v > 0);
  });
  const values = usable.map((p) => p[metric] as number);
  const z: Record<string, number | null> = Object.fromEntries(peers.map((p) => [p.symbol, null]));
  if (values.length === 0) return { median: null, n: 0, z };
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  if (values.length >= MIN_PEERS) {
    const mean = values.reduce((s, v) => s + v, 0) / values.length;
    const sd = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / (values.length - 1));
    if (sd > 0)
      for (const p of usable)
        z[p.symbol] = Math.round((((p[metric] as number) - mean) / sd) * 100) / 100;
  }
  return { median, n: values.length, z };
}
