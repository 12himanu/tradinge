import { describe, expect, it } from "vitest";

import { applyScreen, matches, peerStats, toCsv, type ScreenRow } from "./screen";

function row(symbol: string, over: Partial<ScreenRow> = {}): ScreenRow {
  return {
    symbol,
    name: `${symbol} Ltd`,
    sector: "Banks",
    last_date: "2026-11-27",
    traded: true,
    suspect: false,
    close: 100,
    change_pct: 0,
    return_1w_pct: 0,
    return_1m_pct: 0,
    return_3m_pct: 0,
    volume: 1,
    turnover: 1,
    volume_ratio: 1,
    market_cap: 1,
    above_sma50: true,
    above_sma200: true,
    high_52w: null,
    low_52w: null,
    new_high: null,
    new_low: null,
    sessions: 250,
    sma50: null,
    sma200: null,
    pe_ratio: 10,
    pbv: 1,
    eps: 1,
    book_value: 1,
    cash_dividend_pct: null,
    bonus_dividend_pct: null,
    dividend_yield_pct: null,
    fundamentals_as_of: "2026-11-29",
    rsi14: 50,
    vs_sma50_pct: null,
    vs_sma200_pct: null,
    range_52w_pct: null,
    decision: "wait",
    setup_score: 50,
    bias: "neutral",
    quant_pct: null,
    ...over,
  };
}

describe("matches", () => {
  it("compares numbers, text without case, and yes/no", () => {
    const r = row("A", { pe_ratio: 12, decision: "buy", new_high: true });
    expect(matches(r, { field: "pe_ratio", op: "lte", value: 12 })).toBe(true);
    expect(matches(r, { field: "pe_ratio", op: "gte", value: 12.01 })).toBe(false);
    expect(matches(r, { field: "decision", op: "eq", value: "BUY" })).toBe(true);
    expect(matches(r, { field: "new_high", op: "eq", value: true })).toBe(true);
    expect(matches(r, { field: "new_high", op: "eq", value: false })).toBe(false);
  });

  it("never passes a share with no value for the field", () => {
    expect(
      matches(row("A", { quant_pct: null }), { field: "quant_pct", op: "lte", value: 100 }),
    ).toBe(false);
  });
});

describe("applyScreen", () => {
  const rows = [
    row("A", { pe_ratio: 20 }),
    row("B", { pe_ratio: 8 }),
    row("C", { pe_ratio: null }),
    row("D", { pe_ratio: 12 }),
  ];

  it("keeps rows passing every filter, sorted, with missing values last both ways", () => {
    expect(
      applyScreen(rows, [{ field: "pe_ratio", op: "lte", value: 15 }], {
        field: "pe_ratio",
        dir: "asc",
      }).map((r) => r.symbol),
    ).toEqual(["B", "D"]);
    expect(applyScreen(rows, [], { field: "pe_ratio", dir: "desc" }).map((r) => r.symbol)).toEqual([
      "A",
      "D",
      "B",
      "C",
    ]);
    expect(applyScreen(rows, [], { field: "pe_ratio", dir: "asc" }).map((r) => r.symbol)).toEqual([
      "B",
      "D",
      "A",
      "C",
    ]);
  });
});

describe("toCsv", () => {
  it("writes a header and quotes cells with commas or quotes", () => {
    const csv = toCsv([row("A", { name: 'Bank, "The"', pe_ratio: null })]);
    const [header, line] = csv.trim().split("\n");
    expect(header.startsWith("symbol,name,sector,close")).toBe(true);
    expect(line.startsWith('A,"Bank, ""The""",Banks,100')).toBe(true);
    expect(line).toContain(",,"); // the missing P/E is an empty cell
  });
});

describe("peerStats", () => {
  it("gives the median, and z-scores once five peers have a value", () => {
    const peers = [10, 12, 14, 16, 18].map((pe, i) => row(`S${i}`, { pe_ratio: pe }));
    const stats = peerStats(peers, "pe_ratio");
    expect(stats.median).toBe(14);
    expect(stats.n).toBe(5);
    // mean 14, sample sd √10 ≈ 3.162 → (10 − 14) / 3.162 = −1.26
    expect(stats.z.S0).toBe(-1.26);
    expect(stats.z.S2).toBe(0);
  });

  it("leaves loss-making shares out of P/E, and withholds z under five peers", () => {
    const peers = [
      row("LOSS", { pe_ratio: -5 }),
      row("A", { pe_ratio: 10 }),
      row("B", { pe_ratio: 20 }),
    ];
    const stats = peerStats(peers, "pe_ratio");
    expect(stats.n).toBe(2);
    expect(stats.median).toBe(15);
    expect(Object.values(stats.z).every((z) => z === null)).toBe(true);
  });
});
