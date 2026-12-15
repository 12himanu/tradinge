import type { Metadata } from "next";

import { HotlistReportView } from "@/features/reports/hotlist-report";

export const metadata: Metadata = { title: "Hotlist report" };

export default function Page() {
  return (
    <div className="grid grid-cols-1 gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Hotlist report</h1>
        <p className="mt-1 max-w-3xl text-muted-foreground">
          What the hotlist named after one session&apos;s close (buy, hold, sell, wait, avoid) and
          what each of those shares did on the next session and since. Every group is set against
          the whole market, so a day when everything rose is not mistaken for a good call.
        </p>
      </div>
      <HotlistReportView />
    </div>
  );
}
