import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { GroupMetrics, PerformanceStats } from "@/lib/api/types";

import { PerformanceView } from "./performance-view";

const getPerformance = vi.hoisted(() => vi.fn());
vi.mock("./api", () => ({ getPerformance }));

function metrics(overrides: Partial<GroupMetrics> = {}): GroupMetrics {
  return {
    predictions: 3,
    triggered: 2,
    trigger_rate: 0.67,
    resolved: 2,
    wins: 1,
    hit_rate: 0.5,
    hit_rate_interval: { low: 0.09, high: 0.91 },
    expectancy_r: 0.4,
    median_r: 0.4,
    profit_factor: 1.8,
    mfe_pct_median: 3.1,
    mae_pct_median: -1.2,
    ambiguous_bars: 0,
    sufficient_sample: false,
    ...overrides,
  };
}

function stats(): PerformanceStats {
  return {
    group_by: "source",
    filters: {},
    overall: {
      ...metrics(),
      brier_score: null,
      directional_accuracy: { correct: 0, total: 0, rate: null, interval: null },
      engine_versions: ["0.1.0+cfg.abc"],
    },
    groups: [metrics({ group: "scan" }), metrics({ group: "analysis", predictions: 1 })],
    r_histogram: [],
  };
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PerformanceView />
    </QueryClientProvider>,
  );
}

describe("PerformanceView", () => {
  it("splits the record by source by default, naming scanner BUYs and Analyze runs", async () => {
    getPerformance.mockResolvedValue(stats());
    show();

    const table = await screen.findByRole("table");
    expect(within(table).getByText("Scanner BUYs")).toBeInTheDocument();
    expect(within(table).getByText("Analyze runs")).toBeInTheDocument();
    expect(getPerformance).toHaveBeenCalledWith({ group_by: "source" }, expect.anything());
    expect(screen.getByRole("combobox", { name: "Which predictions" })).toHaveTextContent(
      "All predictions",
    );
  });
});
