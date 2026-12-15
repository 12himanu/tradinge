import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { MarketContextView } from "@/lib/api/types";

import { MarketContextCard } from "./market-context-card";

const context: MarketContextView = {
  turnover_median: 850_000,
  turnover_sessions: 20,
  max_participation_pct: 10,
  max_position_value: 85_000,
  liquid: false,
  stock_return_20_pct: 4.1,
  stock_return_60_pct: 12.3,
  index_return_20_pct: 1.0,
  index_return_60_pct: 2.1,
  rs_20_pct: 3.1,
  rs_60_pct: 10.2,
  index_as_of: "2026-11-27",
  sector: { name: "Finance", return_20d_pct: -4.2, rank: 12, count: 13, as_of: "2026-11-27" },
  sector_band: "lagging",
  notes: ["Strong stock in a weak sector: it is beating the market while its sector is not."],
};

describe("MarketContextCard", () => {
  it("shows the thin-share warning, the sector rank and the engine notes", () => {
    render(<MarketContextCard context={context} />);

    expect(screen.getByText("Too thin to trade")).toBeInTheDocument();
    expect(screen.getByText("Finance: 12 of 13")).toBeInTheDocument();
    expect(screen.getByText("NPR 850K")).toBeInTheDocument();
    expect(screen.getByText("+10.2 pts")).toBeInTheDocument();
    expect(screen.getByText(/Strong stock in a weak sector/)).toBeInTheDocument();
  });

  it("renders nothing for a reading made before market context existed", () => {
    const { container } = render(<MarketContextCard context={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
