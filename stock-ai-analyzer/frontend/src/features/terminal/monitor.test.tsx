import { describe, expect, it } from "vitest";

import type { MonitorShare } from "./api";
import { pickSymbol, type TerminalState } from "./layout";
import { mostRows } from "./monitor-panels";

function share(symbol: string, over: Partial<MonitorShare> = {}): MonitorShare {
  return {
    symbol,
    name: symbol,
    sector: "Banks",
    last_date: "2026-11-27",
    traded: true,
    suspect: false,
    close: 100,
    change_pct: 0,
    return_1w_pct: 0,
    return_1m_pct: 0,
    return_3m_pct: 0,
    volume: 1000,
    turnover: 100_000,
    volume_ratio: 1,
    market_cap: 1e9,
    above_sma50: true,
    above_sma200: true,
    high_52w: null,
    low_52w: null,
    new_high: null,
    new_low: null,
    sessions: 250,
    ...over,
  };
}

describe("mostRows", () => {
  const shares = [
    share("UP5", { change_pct: 5, turnover: 10 }),
    share("UP9", { change_pct: 9, turnover: 30, volume_ratio: 4 }),
    share("DN3", { change_pct: -3, turnover: 500_000, sector: "Hydro" }),
    share("FLAT", { change_pct: 0 }),
    share("BONUS", { change_pct: -60, suspect: true, turnover: 999 }),
    share("IDLE", { change_pct: 0, traded: false, turnover: 0 }),
  ];

  it("ranks gainers and losers, leaving out flat, idle and suspect shares", () => {
    expect(mostRows(shares, "gainers", "").map((s) => s.symbol)).toEqual(["UP9", "UP5"]);
    expect(mostRows(shares, "losers", "").map((s) => s.symbol)).toEqual(["DN3"]);
  });

  it("ranks turnover and volume surge, and filters by sector", () => {
    expect(mostRows(shares, "turnover", "")[0].symbol).toBe("DN3");
    expect(mostRows(shares, "surge", "")[0].symbol).toBe("UP9");
    expect(mostRows(shares, "turnover", "Hydro").map((s) => s.symbol)).toEqual(["DN3"]);
  });
});

describe("pickSymbol", () => {
  const state: TerminalState = {
    layout: "quad",
    panels: [
      { fn: "MOST", symbol: null, link: "none" },
      { fn: "SECT", symbol: null, link: "none" },
      { fn: "GP", symbol: "NABIL", link: "blue" },
      { fn: "DES", symbol: "NABIL", link: "blue" },
    ],
  };

  it("sends an unlinked panel's pick to the first per-share panel and its group", () => {
    const next = pickSymbol(state, 0, "HDL");
    expect(next.panels.map((p) => p.symbol)).toEqual([null, null, "HDL", "HDL"]);
  });

  it("sends a linked panel's pick to its own group", () => {
    const linked: TerminalState = {
      ...state,
      panels: state.panels.map((p, i) => (i === 0 ? { ...p, link: "blue" } : p)),
    };
    expect(pickSymbol(linked, 0, "HDL").panels.map((p) => p.symbol)).toEqual([
      "HDL",
      null,
      "HDL",
      "HDL",
    ]);
  });
});
