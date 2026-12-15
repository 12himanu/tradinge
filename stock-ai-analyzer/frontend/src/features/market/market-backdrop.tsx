"use client";

import type { PulseResponse } from "@/features/pulse/types";
import { cn } from "@/lib/utils";

import { signed, toneOf } from "./profile";

type Regime = "strong" | "weak" | "mixed";

/** Strong or weak from the month's median move and how many shares rose. */
export function regimeOf(medianPct: number, breadthPct: number): Regime {
  if (medianPct > 0 && breadthPct >= 55) return "strong";
  if (medianPct < 0 && breadthPct <= 45) return "weak";
  return "mixed";
}

const REGIME_TEXT: Record<Regime, string> = {
  strong:
    "Rising market. This is when both setups earned most of their record: normal size is fine.",
  weak: "Falling market. Most of the setups' losing months came in markets like this: trade smaller, or wait.",
  mixed: "Mixed market. No strong wind either way: be picky and stick to the stops.",
};

/**
 * The market around the stock: most NEPSE shares move together, and the setups' records come
 * mostly from rising markets, so this sits next to every buy decision.
 */
export function MarketBackdrop({ pulse, sector }: { pulse: PulseResponse; sector: string | null }) {
  const month = pulse.data.windows.find((w) => w.key === "month");
  if (!month) return null;
  const regime = regimeOf(month.market.median_return_pct, month.market.breadth_pct);
  const sectorMove = sector ? month.sectors.find((s) => s.sector === sector) : undefined;
  const health = pulse.meta.health;

  return (
    <section
      className={cn(
        "grid gap-2 rounded-lg border px-4 py-3 text-sm",
        regime === "weak" && "border-amber-600/40 bg-amber-500/5",
        regime === "strong" && "border-emerald-600/30 bg-emerald-500/5",
      )}
      aria-label="Market backdrop"
    >
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
        <span className="font-semibold">Market</span>
        {pulse.data.windows.map((w) => (
          <span key={w.key} className="tabular-nums">
            <span className="text-muted-foreground">{w.label}: </span>
            <span className={toneOf(w.market.median_return_pct)}>
              {signed(w.market.median_return_pct)}
            </span>
            <span className="text-xs text-muted-foreground">
              {" "}
              ({w.market.breadth_pct.toFixed(0)}% of shares up)
            </span>
          </span>
        ))}
        {sectorMove ? (
          <span className="tabular-nums">
            <span className="text-muted-foreground">{sectorMove.sector}, month: </span>
            <span className={toneOf(sectorMove.median_return_pct)}>
              {signed(sectorMove.median_return_pct)}
            </span>
            <span className="text-xs text-muted-foreground">
              {" "}
              (
              {sectorMove.median_return_pct > month.market.median_return_pct
                ? "ahead of"
                : "behind"}{" "}
              the market)
            </span>
          </span>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {REGIME_TEXT[regime]}
        {health?.status === "paused"
          ? " The quick-trend setup is paused by its weekly re-test: signals are for watching only."
          : ""}
      </p>
    </section>
  );
}
