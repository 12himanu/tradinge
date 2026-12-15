import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { StockDescription } from "./api";
import { DescriptionView } from "./panels";

const base: StockDescription = {
  stock: {
    id: 1,
    symbol: "NABIL",
    name: "Nabil Bank Limited",
    sector: "Commercial Banks",
    instrument_type: "equity",
  },
  quote: {
    as_of: "2026-11-30",
    open: 510,
    high: 515,
    low: 500,
    close: 507,
    volume: 12345,
    previous_close: 520,
    change: -13,
    change_pct: -2.5,
    range_sessions: 250,
    high_52w: 600,
    low_52w: 450,
    range_position_pct: 38,
  },
  fundamentals: {
    market_cap: 150_000_000_000,
    pe_ratio: 18.2,
    eps: 30.5,
    eps_fiscal_year: "082-083",
    eps_quarter: "1",
  },
  fundamentals_as_of: "2026-11-27",
  fundamentals_stale: false,
};

describe("DescriptionView", () => {
  it("shows the end-of-day quote, the range and the fundamentals", () => {
    render(<DescriptionView data={base} />);

    expect(screen.getByText("End of day, as of 2026-11-30")).toBeInTheDocument();
    expect(screen.getByText(/-2\.50%/)).toBeInTheDocument();
    expect(screen.getByText(/52-week range · 38% of the way up/)).toBeInTheDocument();
    expect(screen.getByText("15,000.00 Cr")).toBeInTheDocument();
    expect(screen.getByText("EPS (082-083 Q1)")).toBeInTheDocument();
    expect(screen.queryByText("(stale)")).not.toBeInTheDocument();
  });

  it("says when there are no bars and when fundamentals are stale", () => {
    render(<DescriptionView data={{ ...base, quote: null, fundamentals_stale: true }} />);

    expect(screen.getByText("No daily bars stored for NABIL yet.")).toBeInTheDocument();
    expect(screen.getByText("(stale)")).toBeInTheDocument();
  });
});
