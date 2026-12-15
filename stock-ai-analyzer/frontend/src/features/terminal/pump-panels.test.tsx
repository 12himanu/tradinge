import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { PumpMarket, PumpStock } from "./api";

const research = {
  tested: "2026-12-01",
  markup_events: 1043,
  collapse_after_markup_pct: 25,
  collapse_any_day_pct: 13,
  ride_markup: "Riding runs lost money.",
  buy_accumulation: "Quiet buying lost after costs.",
};

const market: PumpMarket = {
  session: "2026-11-27",
  research,
  rows: [
    {
      symbol: "PUMPY",
      name: "Pumpy Hydro",
      sector: "Hydro Power",
      stage: "distribution",
      evidence: { run_pct: 34.4, from_high_pct: -3.1, leaders_selling_days: 4, leaders_of: 5 },
      flags: {},
      leaders: [58],
      thin: true,
      turnover_median: 3_000_000,
      news_since_run: 0,
    },
    {
      symbol: "CROSSY",
      name: null,
      sector: null,
      stage: null,
      evidence: {},
      flags: { crossing: { value_pct: 100, market_p99_pct: 40 } },
      leaders: [],
      thin: false,
      turnover_median: 9_000_000,
    },
  ],
};

const share: PumpStock = {
  symbol: "PUMPY",
  session: "2026-11-27",
  current: market.rows[0],
  history: [{ session: "2026-11-27", stage: "distribution" }],
  research,
};

vi.mock("./api", () => ({
  usePump: (symbol: string | null) => ({
    isPending: false,
    error: null,
    data: symbol ? share : market,
  }),
  usePreNews: () => ({ isPending: true, error: null, data: undefined }),
}));

const { PumpCheck, PumpPanel } = await import("./pump-panels");

describe("PumpPanel", () => {
  it("groups shares by stage in plain words, with evidence and the caveat", () => {
    const picked: string[] = [];
    render(<PumpPanel onPick={(s) => picked.push(s)} />);
    expect(screen.getByText("Early buyers selling · 1")).toBeInTheDocument();
    expect(screen.getByText("early buyers sold 4 of 5 days")).toBeInTheDocument();
    expect(screen.getByText("no company news during the run")).toBeInTheDocument();
    expect(screen.getByText("Odd trading only · 1")).toBeInTheDocument();
    expect(screen.getByText(/Patterns, not proof/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "PUMPY" }));
    expect(picked).toEqual(["PUMPY"]);
  });
});

describe("PumpCheck", () => {
  it("explains the share's stage and its history", () => {
    render(<PumpCheck symbol="PUMPY" />);
    expect(screen.getByText("Early buyers selling.")).toBeInTheDocument();
    expect(screen.getByText(/Recent stages: 2026-11-27 early buyers selling/)).toBeInTheDocument();
  });
});
