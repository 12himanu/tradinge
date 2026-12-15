import type { Metadata } from "next";

import { PaperDeskView } from "@/features/paper/desk-view";

export const metadata: Metadata = { title: "Paper trading" };

export default function PaperTradingPage() {
  return (
    <div className="grid grid-cols-1 gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Paper trading desk</h1>
        <p className="mt-1 max-w-3xl text-muted-foreground">
          The alpha portfolio, the quant model and the five investor styles, each run as its own NPR
          account with real NEPSE costs. See what is working, at what risk, and how far to trust it,
          before putting real money behind any of them. No real orders are placed.
        </p>
      </div>
      <PaperDeskView />
    </div>
  );
}
