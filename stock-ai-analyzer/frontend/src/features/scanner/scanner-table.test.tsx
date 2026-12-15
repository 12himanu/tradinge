import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MarketScan, MarketScanPage } from "@/lib/api/types";

import { ScannerTable } from "./scanner-table";

const { useMarketScanMock } = vi.hoisted(() => ({ useMarketScanMock: vi.fn() }));

vi.mock("./queries", () => ({ useMarketScan: useMarketScanMock }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const ROW: MarketScan = {
  id: 1,
  stock: { id: 5, symbol: "PCBL", name: "Prime Commercial Bank Ltd.", sector: "Banking" },
  scanned_on: "2026-09-18",
  as_of: "2026-09-18T00:00:00Z",
  timeframe: "1D",
  trading_style: "swing",
  last_price: 259,
  bias: "bullish",
  setup_score: 83,
  decision: "wait",
  decision_rationale: "Good chart, poor price.",
  structure: "bullish",
  last_event: null,
  range_zone: "premium",
  range_position: 0.9,
  trap_count: 1,
  opportunity_count: 2,
  has_viable_plan: false,
  bar_count: 250,
  data_quality: 1,
  engine_version: "test",
  error_code: null,
  error_message: null,
  calibrated_probability: null,
  next_day_history: { sample: 1240, up_rate: 0.512, down_rate: 0.478, flat_rate: 0.01 },
};

const PAGE: MarketScanPage = {
  data: [ROW],
  meta: {
    current_page: 1,
    last_page: 1,
    per_page: 50,
    total: 1,
    scanned_on: "2026-09-18",
    last_scanned_at: "2026-09-18T16:00:00Z",
    summary: {
      scanned: 1,
      unreadable: 0,
      bullish: 1,
      bearish: 0,
      neutral: 0,
      with_traps: 1,
      with_opportunities: 1,
      viable_plans: 0,
    },
    score_note: "The score is a rank, not a probability.",
  },
};

describe("ScannerTable historical outcome column", () => {
  beforeEach(() => {
    useMarketScanMock.mockReturnValue({ data: PAGE, isError: false, isPending: false });
  });

  it("shows one-day higher, lower, and unchanged rates with their sample size", () => {
    render(<ScannerTable />);

    expect(
      screen.getByRole("columnheader", { name: "Next day, historically" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Higher 51%")).toBeInTheDocument();
    expect(screen.getByText("Lower 48%")).toBeInTheDocument();
    expect(screen.getByText("Flat 1% · n=1,240")).toBeInTheDocument();
    expect(screen.getByText(/not a promise of profit/)).toBeInTheDocument();
  });
});
