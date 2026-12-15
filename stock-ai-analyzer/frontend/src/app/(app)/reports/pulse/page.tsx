import type { Metadata } from "next";

import { PulseReportView } from "@/features/reports/pulse-report";

export const metadata: Metadata = { title: "What's working report" };

export default function Page() {
  return (
    <div className="grid grid-cols-1 gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">What&apos;s working report</h1>
        <p className="mt-1 max-w-3xl text-muted-foreground">
          What the daily pulse pointed at (quick-trend signals, shares rising on every horizon, the
          day&apos;s top gainers and the leading sectors) checked against the sessions that
          followed.
        </p>
      </div>
      <PulseReportView />
    </div>
  );
}
