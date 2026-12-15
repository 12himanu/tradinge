import type { Metadata } from "next";
import Link from "next/link";

import { PulseView } from "@/features/pulse/pulse-view";

export const metadata: Metadata = { title: "What's working" };

export default function PulsePage() {
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">What&apos;s working</h1>
        <p className="mt-1 max-w-3xl text-muted-foreground">
          Today, this week and this month: where the market is putting its money, which shares are
          rising on every timeframe, and the quick-trend trades to act on at the next open, each
          with a small stop and a fast exit.
        </p>
        <Link href="/reports/pulse" className="mt-2 inline-block text-sm underline">
          See how these calls did &rarr;
        </Link>
      </div>
      <PulseView />
    </div>
  );
}
