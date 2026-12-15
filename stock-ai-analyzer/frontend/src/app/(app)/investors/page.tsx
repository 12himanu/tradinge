import type { Metadata } from "next";

import { StylesView } from "@/features/strategies/styles-view";

export const metadata: Metadata = { title: "Investor styles" };

export default function InvestorsPage() {
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Investor styles</h1>
        <p className="mt-1 max-w-3xl text-muted-foreground">
          Which NEPSE shares fit the rules of Warren Buffett, Benjamin Graham, John Templeton, Jim
          Simons and the momentum traders, checked rule by rule on today&apos;s figures, with what
          NEPSE&apos;s own history says about each style.
        </p>
      </div>
      <StylesView />
    </div>
  );
}
