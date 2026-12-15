import type { Metadata } from "next";

import { QuantView } from "@/features/strategies/quant-view";

export const metadata: Metadata = { title: "Quant model" };

export default function QuantPage() {
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Quant model: Jim Simons&apos; method on NEPSE
        </h1>
        <p className="mt-1 max-w-3xl text-muted-foreground">
          No opinions, only statistics: ten price-and-volume signals ranked across the whole market,
          combined by how well each has worked, and tested walk-forward on every NEPSE share since
          2017 with real costs. Here is what it found, and how far to trust it.
        </p>
      </div>
      <QuantView />
    </div>
  );
}
