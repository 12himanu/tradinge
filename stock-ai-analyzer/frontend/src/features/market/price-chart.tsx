"use client";

import { InteractivePriceChart } from "@/components/charts/interactive-price-chart";

import type { ChartBar } from "./profile";

export type ChartLine = {
  price: number;
  label: string;
  tone: "buy" | "stop" | "target" | "support" | "resistance";
};

/**
 * The stock page chart: daily candles, volume, the 21- and 50-day averages and the trade's buy,
 * stop and target, with support and resistance. Zoom, pan, ranges and layer switches come from
 * the shared interactive chart.
 */
export function PriceChart({ bars, lines }: { bars: ChartBar[]; lines: ChartLine[] }) {
  return (
    <InteractivePriceChart
      bars={bars}
      label="Daily price"
      defaultRange="All"
      overlays={[
        { key: "ema21", label: "EMA 21", color: "#f59e0b", values: bars.map((bar) => bar.ema21) },
        { key: "ema50", label: "EMA 50", color: "#8b5cf6", values: bars.map((bar) => bar.ema50) },
      ]}
      levels={lines}
    />
  );
}
