import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { REAL_PULSE } from "@/features/pulse/fixture";
import type { MarketFilter } from "@/features/pulse/types";
import type { MarketScan } from "@/lib/api/types";

import { REAL_PROFILE, REAL_SCAN } from "./profile-fixture";

const state = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  paused: false,
  profile: null as unknown,
  scan: null as unknown,
}));

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>();
  return {
    ...actual,
    useQuery: () => ({
      isPending: false,
      isError: false,
      data: {
        id: 7,
        symbol: "RAWA",
        name: "Rawa Energy",
        sector: "Hydro Power",
        instrument_type: "equity",
      },
    }),
  };
});
vi.mock("@/features/scanner/queries", () => ({
  useStockScan: () => ({ isPending: false, isError: false, data: state.scan }),
}));
vi.mock("./profile", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./profile")>();
  return {
    ...actual,
    useStockProfile: () => ({ isPending: false, isError: false, data: state.profile }),
  };
});
vi.mock("@/features/auth/queries", () => ({
  useMe: () => ({ data: { settings: state.settings } }),
}));
vi.mock("@/features/pulse/queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/pulse/queries")>();
  return {
    ...actual,
    usePulse: () => ({
      data: {
        data: REAL_PULSE,
        meta: {
          as_of: REAL_PULSE.as_of,
          built_at: null,
          health: { status: state.paused ? "paused" : "active" },
        },
      },
    }),
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("./price-table", () => ({ PriceTable: () => null }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const { StockView } = await import("./stock-view");

function show(
  settings: Record<string, unknown> = {},
  paused = false,
  market: MarketFilter | undefined = undefined,
  scan: MarketScan = REAL_SCAN,
) {
  state.scan = scan;
  state.settings = settings;
  state.paused = paused;
  state.profile = market ? { ...REAL_PROFILE, market_filter: market } : REAL_PROFILE;
  return render(<StockView symbol="RAWA" />);
}

describe("StockView", () => {
  it("leads with buy, stop and sell prices for the quick-trend signal", () => {
    show();
    const ticket = screen.getByRole("heading", { name: "Quick trend" }).closest("section")!;
    expect(within(ticket).getByText("Buy at next open")).toBeInTheDocument();
    expect(within(ticket).getByText("Buy (next open)")).toBeInTheDocument();
    expect(within(ticket).getByText("Stop loss")).toBeInTheDocument();
    expect(within(ticket).getByText("Sell (target)")).toBeInTheDocument();
    expect(within(ticket).getByText("410.76")).toBeInTheDocument();
  });

  it("shows the blended chance of a winning trade with its sample", () => {
    show();
    const ticket = screen.getByRole("heading", { name: "Quick trend" }).closest("section")!;
    const estimate = REAL_PROFILE.quick_trend.probability.estimate_pct.toFixed(0);
    expect(within(ticket).getByText(`${estimate}%`)).toBeInTheDocument();
    expect(within(ticket).getByText(/on this stock 0 of 2 won/)).toBeInTheDocument();
  });

  it("lists every entry rule with whether it is met", () => {
    show();
    expect(screen.getByText(/Entry rules today: 7 of 7 met/)).toBeInTheDocument();
  });

  it("shows the swing plan's decision and the market-wide record", () => {
    show();
    const ticket = screen.getByRole("heading", { name: "Swing plan" }).closest("section")!;
    expect(within(ticket).getByText("Wait")).toBeInTheDocument();
    expect(within(ticket).getByText("42%")).toBeInTheDocument();
    expect(within(ticket).getByText(/1,484 swing BUYs/)).toBeInTheDocument();
  });

  it("sizes the signal from the account settings", () => {
    show({ account_size: 1_000_000, risk_per_trade_pct: 1, max_position_pct: 25 });
    expect(screen.getByText(/Size: .* shares/)).toBeInTheDocument();
  });

  it("sizes a swing BUY scoring under 80 at half the normal risk, and says why", () => {
    const note =
      "Half size: score 72 is below 80, and setups like this only broke even in the backtest";
    const plan = {
      ...REAL_SCAN.plans![0],
      viable: true,
      trigger_met: true,
      size_factor: 0.5,
      size_note: note,
    };
    show(
      { account_size: 1_000_000, risk_per_trade_pct: 1, max_position_pct: 25 },
      false,
      undefined,
      {
        ...REAL_SCAN,
        decision: "buy",
        setup_score: 72,
        plans: [plan],
      },
    );
    const ticket = screen.getByRole("heading", { name: "Swing plan" }).closest("section")!;
    // NPR 10,000 normal risk, halved to 5,000, over NPR 22.46 a share = 222 -> 220 in lots of 10.
    expect(within(ticket).getByText(/Size: 220 shares/)).toBeInTheDocument();
    expect(within(ticket).getByText(/0\.5% of your account/)).toBeInTheDocument();
    expect(within(ticket).getByText(/score 72 is below 80/)).toBeInTheDocument();
  });

  it("caps the quick-trend ticket at half size in a weak market, and says why", () => {
    show({ account_size: 1_000_000, risk_per_trade_pct: 1, max_position_pct: 25 }, false, {
      status: "weak",
      index_as_of: "2026-11-20",
      index_close: 2480.5,
      index_return_pct: -6.4,
      sessions: 120,
      size_factor: 0.5,
      reason: "NEPSE is -6.40% over 120 sessions.",
    });
    const ticket = screen.getByRole("heading", { name: "Quick trend" }).closest("section")!;
    expect(within(ticket).getByText("Weak market: half size")).toBeInTheDocument();
    expect(
      within(ticket).getByText(
        /0\.25% of your account, capped at 0\.25% for this setup while the market is weak/,
      ),
    ).toBeInTheDocument();
  });

  it("turns the signal into watch-only when the setup is paused", () => {
    show({ account_size: 1_000_000 }, true);
    expect(screen.getByText("Watch only (setup paused)")).toBeInTheDocument();
    expect(screen.queryByText(/Size: .* shares/)).not.toBeInTheDocument();
  });

  it("shows what a professional checks", () => {
    show();
    for (const title of [
      "Performance",
      "52-week range",
      "Trend",
      "Volatility",
      "Liquidity",
      "Key levels",
    ]) {
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    }
    expect(screen.getByRole("img", { name: /Daily price from/ })).toBeInTheDocument();
  });

  it("says whether it is an opportunity or a trap, and why, with NEPSE's record", () => {
    show();
    const panel = screen.getByRole("heading", { name: "Opportunity or trap?" }).closest("section")!;
    expect(within(panel).getByText(REAL_PROFILE.read.headline)).toBeInTheDocument();
    expect(within(panel).getByRole("heading", { name: "Long-run downtrend" })).toBeInTheDocument();
    expect(within(panel).getByText("On NEPSE: Hurts")).toBeInTheDocument();
    expect(within(panel).getByRole("heading", { name: "Early trend turn" })).toBeInTheDocument();
    expect(within(panel).getByText("On NEPSE: Helps")).toBeInTheDocument();
    expect(within(panel).getByText(/The bar to beat/)).toBeInTheDocument();
  });

  it("shows the market backdrop", () => {
    show();
    expect(screen.getByRole("region", { name: "Market backdrop" })).toBeInTheDocument();
  });

  it("prices the ticket with NEPSE costs and lets you change it", () => {
    show({ account_size: 1_000_000, risk_per_trade_pct: 1, max_position_pct: 25 });
    const calc = screen.getByRole("heading", { name: /Position calculator/ }).closest("section")!;
    expect(within(calc).getByLabelText("Stop loss")).toHaveValue("410.76");
    // Quick-trend risk is capped at 0.5% of the account.
    expect(within(calc).getByLabelText("Risk % of account")).toHaveValue("0.5");
    expect(within(calc).getByText("Break-even sell")).toBeInTheDocument();
    fireEvent.change(within(calc).getByLabelText("Stop loss"), { target: { value: "500" } });
    expect(within(calc).getByText("Must be below the buy price")).toBeInTheDocument();
  });
});
