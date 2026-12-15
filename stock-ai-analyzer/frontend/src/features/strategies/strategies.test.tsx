import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { STRATEGIES_FIXTURE } from "./fixture";

const state = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("./queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./queries")>();
  return { ...actual, useStrategies: () => state.current };
});
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const { QuantView } = await import("./quant-view");
const { StylesView } = await import("./styles-view");

function loaded() {
  state.current = { isPending: false, isError: false, data: STRATEGIES_FIXTURE };
}

const quant = STRATEGIES_FIXTURE.data.quant;
const bt = quant.backtest!;
const model = bt.variants.find((v) => v.key === "model")!;
const bench = bt.variants.find((v) => v.key === "benchmark")!;

describe("QuantView", () => {
  it("answers whether it worked on NEPSE before anything else", () => {
    loaded();
    render(<QuantView />);
    const verdict = screen.getByRole("region", { name: /how it did on nepse/i });

    expect(within(verdict).getByText(/the signal is real/i)).toBeInTheDocument();
    // The real run lost to the market after costs: the page must say so plainly.
    expect(model.cagr_pct).toBeLessThan(bench.cagr_pct);
    expect(within(verdict).getByText(/lost to/i)).toBeInTheDocument();
    expect(within(verdict).getByText(/use the ranking as a/i)).toBeInTheDocument();
  });

  it("shows the backtest, the robustness grid, the signals and today's ranking", () => {
    loaded();
    render(<QuantView />);

    expect(screen.getByRole("img", { name: /growth of npr 100/i })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /robustness/i })).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: /robustness/i })).getAllByRole("row"),
    ).toHaveLength(bt.robustness.length + 1);
    const signals = screen.getByRole("region", { name: /the ten signals/i });
    expect(within(signals).getByRole("heading", { name: "Low volatility" })).toBeInTheDocument();
    const picks = screen.getByRole("region", { name: /today's ranking/i });
    expect(within(picks).getByRole("link", { name: quant.picks[0].symbol })).toHaveAttribute(
      "href",
      `/stocks/${quant.picks[0].symbol}`,
    );
  });

  it("says when the model has not been built yet", () => {
    state.current = { isPending: false, isError: false, data: null };
    render(<QuantView />);

    expect(screen.getByText(/not built yet/i)).toBeInTheDocument();
  });
});

describe("StylesView", () => {
  const styles = STRATEGIES_FIXTURE.data.styles;

  it("has a tab per investor with rules, the unknowable, and the best fits", async () => {
    loaded();
    render(<StylesView />);

    for (const name of ["Buffett", "Graham", "Templeton", "Simons", "Momentum"]) {
      expect(screen.getByRole("tab", { name })).toBeInTheDocument();
    }
    expect(screen.getByText(/what a screen can't check/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: "Momentum" }));
    const momentum = styles.styles.find((s) => s.key === "momentum")!;
    expect(screen.getAllByRole("link", { name: momentum.fits[0].symbol }).length).toBeGreaterThan(
      0,
    );
    expect(screen.getByText(/what nepse's price history says/i)).toBeInTheDocument();
  });

  it("finds a share in the every-share table", () => {
    loaded();
    render(<StylesView />);
    const table = screen.getByRole("region", { name: /every share, every style/i });
    const target = styles.rows[2];

    fireEvent.change(within(table).getByRole("textbox", { name: /search shares/i }), {
      target: { value: target.symbol },
    });

    expect(within(table).getByRole("link", { name: target.symbol })).toBeInTheDocument();
    expect(within(table).getAllByRole("row").length).toBeLessThan(styles.rows.length + 1);
  });

  it("warns while book values are still being collected", () => {
    loaded();
    render(<StylesView />);

    expect(styles.coverage.book_value).toBe(0);
    expect(screen.getByText(/book value is still being collected/i)).toBeInTheDocument();
  });
});
