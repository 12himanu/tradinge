import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { OddsDrift } from "@/lib/api/types";

import { OddsDriftView } from "./odds-drift";

const getOddsDrift = vi.hoisted(() => vi.fn());
vi.mock("./api", () => ({ getOddsDrift }));

function renderView(data: OddsDrift) {
  getOddsDrift.mockResolvedValue(data);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <OddsDriftView />
    </QueryClientProvider>,
  );
}

const empty = { trades: 0, win_rate: null, win_low: null, win_high: null, avg_r: null };

describe("OddsDriftView", () => {
  it("says nothing has resolved rather than showing empty rates", async () => {
    renderView({
      resolved: 0,
      open: 4,
      expected_win_rate: null,
      live: empty,
      status: "too_few",
      buckets: [],
    });
    expect(await screen.findByTestId("odds-drift-empty")).toHaveTextContent("4 still open");
  });

  it("sets each bucket's live record against its backtest odds", async () => {
    renderView({
      resolved: 12,
      open: 1,
      expected_win_rate: 0.45,
      live: { trades: 12, win_rate: 0.083, win_low: 0.02, win_high: 0.25, avg_r: -0.75 },
      status: "worse",
      buckets: [
        {
          key: "80-89|5-20M|pullback",
          label: "score 80-89, NPR 5-20M a day, pullback entry",
          backtest: { trades: 238, win_rate: 0.44, win_low: 0.4, win_high: 0.48, avg_r: 0.22 },
          live: { trades: 12, win_rate: 0.083, win_low: 0.02, win_high: 0.25, avg_r: -0.75 },
          status: "worse",
        },
      ],
    });

    const row = (await screen.findByText("score 80-89, NPR 5-20M a day, pullback entry")).closest(
      "tr",
    );
    expect(row).not.toBeNull();
    const cells = within(row as HTMLElement);
    expect(cells.getByText("44%")).toBeInTheDocument();
    expect(cells.getByText("40%–48% · n=238")).toBeInTheDocument();
    expect(cells.getByText("Worse than backtest")).toBeInTheDocument();
    expect(cells.getByText("-0.75R")).toBeInTheDocument();
  });
});
