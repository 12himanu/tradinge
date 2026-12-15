import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { BrokerAccumulation } from "./api";
import { Accumulation } from "./broker-panel";

const base: BrokerAccumulation = {
  acc5_pct: 51.8,
  sessions: ["2026-11-24", "2026-11-30"],
  group: "liquid",
  rank: 9,
  of: 138,
  quintile: 5,
  research: {
    tested: "2026-12-01",
    sample: "2026-05-25 → 2026-11-13, 107 sessions, 7 months, one falling market",
    horizon_sessions: 10,
    baseline_pct: -1.34,
    quintiles_pct: [-2.08, -1.51, -0.94, -0.5, -0.1],
    monthly_spread_pct: 2.45,
    t: 4.4,
  },
};

describe("Accumulation", () => {
  it("places the share in its fifth and shows what each fifth did", () => {
    render(<Accumulation a={base} />);
    expect(screen.getByText(/rank 9 of 138 among the more liquid half/)).toBeInTheDocument();
    expect(screen.getByText("51.8%")).toBeInTheDocument();
    expect(screen.getByText("−0.10%")).toBeInTheDocument();
    expect(screen.getByText(/not a buy\s+signal/)).toBeInTheDocument();
  });

  it("says so when there are too few peers for a fifth", () => {
    render(<Accumulation a={{ ...base, group: "all", quintile: null, of: 30 }} />);
    expect(screen.getByText(/too few peers/)).toBeInTheDocument();
    expect(screen.getByText(/among all shares that traded/)).toBeInTheDocument();
  });
});
