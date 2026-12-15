import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { REAL_HEALTH, REAL_PULSE } from "./fixture";
import type { MarketFilter, Pulse, SetupHealth } from "./types";
import { sizePosition } from "./queries";

const pulseState = vi.hoisted(() => ({ current: null as unknown }));
const meState = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock("./queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./queries")>();
  return { ...actual, usePulse: () => pulseState.current };
});
vi.mock("@/features/auth/queries", () => ({
  useMe: () => ({ data: { settings: meState.current } }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const { PulseView } = await import("./pulse-view");

const WEAK_MARKET: MarketFilter = {
  status: "weak",
  index_as_of: "2026-11-20",
  index_close: 2480.5,
  index_return_pct: -6.4,
  sessions: 120,
  size_factor: 0.5,
  reason: "NEPSE is -6.40% over 120 sessions. Take new signals at 0.5× size, or skip them.",
};

function show(
  settings: Record<string, unknown> = {},
  health: SetupHealth = REAL_HEALTH,
  pulse: Pulse = REAL_PULSE,
) {
  pulseState.current = {
    isPending: false,
    isError: false,
    data: {
      data: pulse,
      meta: { as_of: REAL_PULSE.as_of, built_at: "2026-11-23T12:00:00Z", health },
    },
  };
  meState.current = settings;
  return render(<PulseView />);
}

describe("PulseView", () => {
  it("leads with what to do at the next open", () => {
    show();
    const signals = screen.getByRole("heading", { name: "New signals" }).closest("section")!;
    expect(within(signals).getByText("RAWA")).toBeInTheDocument();
    expect(within(signals).getByText("Buy at next open")).toBeInTheDocument();
    expect(
      within(signals).getByText(/Buy at the next open\. The trade is wrong/),
    ).toBeInTheDocument();
    const running = screen.getByRole("heading", { name: "Running trades" }).closest("section")!;
    expect(within(running).getByText("NRN")).toBeInTheDocument();
  });

  it("asks for an account size before it suggests a share count", () => {
    show();
    expect(screen.getByText(/Set your account size in Settings/)).toBeInTheDocument();
  });

  it("sizes a signal at no more than half a percent of the account, in board lots", () => {
    show({ account_size: 1_000_000, risk_per_trade_pct: 2, max_position_pct: 25 });
    expect(screen.getByText(/0\.5% of your account/)).toBeInTheDocument();
  });

  it("halves the size of a new signal while the NEPSE index is down over 120 sessions", () => {
    show({ account_size: 1_000_000, risk_per_trade_pct: 2, max_position_pct: 25 }, REAL_HEALTH, {
      ...REAL_PULSE,
      market_filter: WEAK_MARKET,
    });
    expect(screen.getByText("Weak market: half size")).toBeInTheDocument();
    expect(
      screen.getByText(/0\.25% of your account, half size for a weak market/),
    ).toBeInTheDocument();
  });

  it("keeps full size and shows no market note on a pulse filed before the filter", () => {
    show({ account_size: 1_000_000, risk_per_trade_pct: 2, max_position_pct: 25 });
    expect(screen.queryByLabelText("NEPSE market filter")).not.toBeInTheDocument();
    expect(screen.getByText(/0\.5% of your account\)/)).toBeInTheDocument();
  });

  it("shows how the re-test's trades did with the index up and down", () => {
    show({}, {
      ...REAL_HEALTH,
      weekly: {
        ...REAL_HEALTH.weekly!,
        by_market: [
          { period: "strong", trades: 147, win_rate: 30.6, average_r: 0.248, total_r: 36.4 },
          { period: "weak", trades: 68, win_rate: 38.2, average_r: -0.071, total_r: -4.82 },
        ],
      },
    });
    const check = screen.getByRole("heading", { name: "Setup check" }).closest("section")!;
    expect(within(check).getByText(/By market:/)).toBeInTheDocument();
    expect(within(check).getByText(/index up \+0\.25R \(147\)/)).toBeInTheDocument();
    expect(within(check).getByText(/index down -0\.07R \(68\)/)).toBeInTheDocument();
  });

  it("shows the market for each window", () => {
    show();
    expect(screen.getByRole("tab", { name: "Today" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "This week" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "This month" })).toBeInTheDocument();
    expect(screen.getByText(/% rising/)).toBeInTheDocument();
  });

  it("shows the weekly and monthly re-tests", () => {
    show();
    const check = screen.getByRole("heading", { name: "Setup check" }).closest("section")!;
    expect(within(check).getByText("Still paying")).toBeInTheDocument();
    expect(within(check).getByText(/Weekly re-test: last 12 months/)).toBeInTheDocument();
    expect(within(check).getByText(/Monthly re-test: last 3 years/)).toBeInTheDocument();
    expect(within(check).getByText(/2024 \+0\.20R/)).toBeInTheDocument();
  });

  it("turns new signals into watch-only when the trailing year lost money", () => {
    show(
      { account_size: 1_000_000 },
      { ...REAL_HEALTH, status: "paused", reason: "Paused: over the last 12 months..." },
    );
    const signals = screen
      .getByRole("heading", { name: "New signals (watch only)" })
      .closest("section")!;
    expect(within(signals).getByText("Watch only")).toBeInTheDocument();
    expect(within(signals).queryByText("Buy at next open")).not.toBeInTheDocument();
    expect(within(signals).queryByText(/shares ≈ NPR/)).not.toBeInTheDocument();
    // Running trades are still managed: an exit is never paused.
    const running = screen.getByRole("heading", { name: "Running trades" }).closest("section")!;
    expect(within(running).getByText("Hold")).toBeInTheDocument();
  });

  it("says plainly when no pulse has been built", () => {
    pulseState.current = { isPending: false, isError: false, data: null };
    render(<PulseView />);
    expect(screen.getByText("No pulse yet")).toBeInTheDocument();
  });
});

describe("sizePosition", () => {
  it("caps risk at 0.5% and rounds down to 10-share lots", () => {
    // 1,000,000 x 0.5% = 5,000 at risk; 17.5 per share -> 285.7 -> 280 shares.
    expect(sizePosition(17.5, 430, 1_000_000, 1, 25)).toEqual({
      shares: 280,
      atRisk: 4900,
      value: 120400,
      riskPct: 0.5,
    });
  });

  it("respects the maximum position value", () => {
    // 5% of 1,000,000 = 50,000 of a 430 share -> 116 -> 110 shares.
    expect(sizePosition(1, 430, 1_000_000, 0.5, 5)?.shares).toBe(110);
  });

  it("needs an account size", () => {
    expect(sizePosition(10, 100, null, 1, 25)).toBeNull();
  });
});
