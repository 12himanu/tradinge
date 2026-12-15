import type { ChartSeries } from "@/features/reports/charts";

import type { AccountKey } from "./types";

type Swatch = Omit<ChartSeries<string>, "key" | "label">;

/**
 * One fixed colour per account, so an account keeps its colour on every chart however many
 * accounts are shown. Slots 1–7 of the reference categorical palette, light and dark steps,
 * validated with the dataviz palette script (CVD worst adjacent ΔE 11.8 light, 10.1 dark).
 * Several slots are under 3:1 against white, so every chart that uses them also has a legend,
 * direct labels or the leaderboard table beside it.
 */
export const ACCOUNT_COLORS: Record<AccountKey, Swatch> = {
  alpha: {
    stroke: "stroke-[#257de0] dark:stroke-[#338ced]",
    fill: "fill-[#257de0] dark:fill-[#338ced]",
    swatch: "bg-[#257de0] dark:bg-[#338ced]",
  },
  quant: {
    stroke: "stroke-[#f47230] dark:stroke-[#e76624]",
    fill: "fill-[#f47230] dark:fill-[#e76624]",
    swatch: "bg-[#f47230] dark:bg-[#e76624]",
  },
  "style-buffett": {
    stroke: "stroke-[#00b894] dark:stroke-[#00a888]",
    fill: "fill-[#00b894] dark:fill-[#00a888]",
    swatch: "bg-[#00b894] dark:bg-[#00a888]",
  },
  "style-graham": {
    stroke: "stroke-[#f2a600] dark:stroke-[#d28e05]",
    fill: "fill-[#f2a600] dark:fill-[#d28e05]",
    swatch: "bg-[#f2a600] dark:bg-[#d28e05]",
  },
  "style-templeton": {
    stroke: "stroke-[#ee7fac] dark:stroke-[#e24d8b]",
    fill: "fill-[#ee7fac] dark:fill-[#e24d8b]",
    swatch: "bg-[#ee7fac] dark:bg-[#e24d8b]",
  },
  "style-simons": {
    stroke: "stroke-[#008a17] dark:stroke-[#0aac23]",
    fill: "fill-[#008a17] dark:fill-[#0aac23]",
    swatch: "bg-[#008a17] dark:bg-[#0aac23]",
  },
  "style-momentum": {
    stroke: "stroke-[#6a4ce2] dark:stroke-[#9887ef]",
    fill: "fill-[#6a4ce2] dark:fill-[#9887ef]",
    swatch: "bg-[#6a4ce2] dark:bg-[#9887ef]",
  },
};

export function accountColor(key: string): Swatch {
  return ACCOUNT_COLORS[key as AccountKey] ?? ACCOUNT_COLORS.alpha;
}
