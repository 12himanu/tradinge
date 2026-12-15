import { describe, expect, it } from "vitest";

import { breakEven, netPerShare, tradeMath } from "./costs";

describe("NEPSE costs", () => {
  it("charges commission both ways and tax only on a gain", () => {
    // 100 -> 110: fees 0.4 + 0.44, profit 9.16, less 5% tax (the rate since 2026-09-22).
    expect(netPerShare(100, 110)).toBeCloseTo(9.16 * 0.95, 6);
    // A loss is not taxed.
    expect(netPerShare(100, 95)).toBeCloseTo(-5 - 0.4 - 0.38, 6);
  });

  it("finds the price that only covers the fees", () => {
    expect(netPerShare(100, breakEven(100))).toBeCloseTo(0, 6);
    expect(breakEven(100)).toBeGreaterThan(100.8);
  });

  it("sizes by risk in board lots and reports net reward to risk", () => {
    const math = tradeMath({ entry: 100, stop: 95, target: 115, account: 1_000_000, riskPct: 1 });
    expect(math).not.toBeNull();
    expect(math!.shares % 10).toBe(0);
    expect(math!.lossAtStop).toBeLessThanOrEqual(10_000);
    // 10,000 at risk / 5.78 a share = 1,730 shares, under the 25% (2,500 share) position cap.
    expect(math!.shares).toBe(1730);
    expect(math!.limitedBy).toBe("risk");
    expect(math!.rewardRisk).toBeCloseTo(netPerShare(100, 115) / -netPerShare(100, 95), 6);
  });

  it("caps by the position limit when the stop is tight", () => {
    const math = tradeMath({
      entry: 100,
      stop: 99.5,
      account: 100_000,
      riskPct: 1,
      maxPositionPct: 10,
    });
    expect(math!.shares).toBe(100);
    expect(math!.limitedBy).toBe("position");
  });

  it("takes a typed share count over the risk budget", () => {
    const math = tradeMath({ entry: 100, stop: 90, shares: 37 });
    expect(math!.shares).toBe(37);
    expect(math!.accountRiskPct).toBeNull();
  });

  it("rejects a stop at or above the entry", () => {
    expect(tradeMath({ entry: 100, stop: 100, account: 1e6 })).toBeNull();
  });
});
