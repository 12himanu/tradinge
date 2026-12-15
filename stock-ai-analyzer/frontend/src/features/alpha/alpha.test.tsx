import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ALPHA_FIXTURE } from "./fixture";

const state = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("./queries", () => ({ useAlphaPortfolio: () => state.current }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const { AlphaView } = await import("./alpha-view");

const review = ALPHA_FIXTURE.data.review;

function loaded() {
  state.current = { isPending: false, isError: false, data: ALPHA_FIXTURE };
}

describe("AlphaView", () => {
  it("lists the shares coming in and going out, with the reasons", () => {
    loaded();
    render(<AlphaView />);

    const incoming = screen.getByRole("region", { name: "Coming in" });
    expect(within(incoming).getByRole("link", { name: review.entries[0].symbol })).toHaveAttribute(
      "href",
      `/stocks/${review.entries[0].symbol}`,
    );
    expect(within(incoming).getByText(review.entries[0].why)).toBeInTheDocument();

    const outgoing = screen.getByRole("region", { name: "Going out" });
    const exit = review.exits[0];
    expect(within(outgoing).getByRole("link", { name: exit.symbol })).toBeInTheDocument();
    expect(within(outgoing).getByText("Stop-loss")).toBeInTheDocument();
    expect(within(outgoing).getByText(exit.why)).toBeInTheDocument();
    expect(within(outgoing).getByText("-16.6% net")).toBeInTheDocument();
  });

  it("shows every holding with its term progress and status", () => {
    loaded();
    render(<AlphaView />);

    const table = screen.getByRole("region", { name: /the portfolio/i });
    expect(within(table).getAllByRole("row")).toHaveLength(review.holdings.length + 1);
    expect(within(table).getAllByRole("progressbar")).toHaveLength(review.holdings.length);
    expect(within(table).getByText("Watch")).toBeInTheDocument();
    // One slot was emptied by the stop and only one share bought: the page says what is in cash.
    expect(review.holdings.length).toBeLessThan(review.slots);
    expect(within(table).getByText(/in cash/)).toBeInTheDocument();
  });

  it("keeps the week-by-week log, the waiting list and an honest backtest", () => {
    loaded();
    render(<AlphaView />);

    const history = screen.getByRole("region", { name: /in and out, week by week/i });
    expect(
      within(history).getByText(new RegExp(`${review.exits[0].symbol} -16.6%`)),
    ).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /next in line/i })).toBeInTheDocument();

    const bt = review.backtest!;
    expect(
      screen.getByRole("img", { name: /growth of npr 100 for the alpha portfolio/i }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Robustness" })).getAllByRole("row"),
    ).toHaveLength(bt.robustness.length + 1);
    expect(screen.getByText(/most of the gain came in bull years/i)).toBeInTheDocument();
  });

  it("says how to build it when no review exists yet", () => {
    state.current = { isPending: false, isError: false, data: null };
    render(<AlphaView />);
    expect(screen.getByText(/php artisan market:alpha/)).toBeInTheDocument();
  });
});
