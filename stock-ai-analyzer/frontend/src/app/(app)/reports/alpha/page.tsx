import type { Metadata } from "next";

import { AlphaReportView } from "@/features/reports/alpha-report";

export const metadata: Metadata = { title: "Alpha portfolio report" };

export default function Page() {
  return (
    <div className="grid grid-cols-1 gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Alpha portfolio report</h1>
        <p className="mt-1 max-w-3xl text-muted-foreground">
          Every share the alpha portfolio has bought, each week&apos;s additions as a batch, and the
          portfolio marked to market day by day against the whole market.
        </p>
      </div>
      <AlphaReportView />
    </div>
  );
}
