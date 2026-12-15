import { ArrowUpRight, ListChecks, Radar } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Hotlist, HotlistSummary } from "@/features/scanner/hotlist";

export const metadata: Metadata = { title: "Hotlist" };

/** Enough rows per decision to work from, inside the API's cap of 25. */
const PER_GROUP = 25;

const STEPS = [
  { decision: "Buy", text: "cleared every risk gate at today's price.", dot: "bg-emerald-500" },
  { decision: "Hold", text: "you're in it and the reason still stands.", dot: "bg-sky-500" },
  { decision: "Sell", text: "the reason to be in it has gone.", dot: "bg-rose-500" },
  { decision: "Wait", text: "good chart, but the price isn't right yet.", dot: "bg-amber-500" },
];

export default function HotlistPage() {
  return (
    <div className="dash grid min-w-0 gap-4 sm:gap-6">
      <section className="dash-hero dash-card dash-rise relative overflow-hidden px-5 py-6 sm:px-8 sm:py-7">
        <div className="relative flex flex-wrap items-end justify-between gap-5">
          <div className="min-w-0 max-w-2xl">
            <p className="flex items-center gap-2 text-xs font-medium tracking-wide text-accent-foreground uppercase">
              <ListChecks aria-hidden className="size-4" />
              Today&apos;s hotlist
            </p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
              What to do today, share by share
            </h1>
            <p className="mt-2 text-sm text-pretty text-muted-foreground sm:text-base">
              Every share the engine read after the close, sorted into what to do with it. The
              strongest chart in each group comes first. Click a share for its full reading.
            </p>
          </div>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <Button asChild variant="outline" className="flex-1 bg-background/70 sm:flex-none">
              <Link href="/reports/hotlist">
                Track record
                <ArrowUpRight aria-hidden />
              </Link>
            </Button>
            <Button asChild className="flex-1 shadow-sm shadow-primary/25 sm:flex-none">
              <Link href="/scanner">
                <Radar aria-hidden />
                Whole market
              </Link>
            </Button>
          </div>
        </div>

        <ul className="relative mt-5 grid gap-x-6 gap-y-1.5 text-xs text-muted-foreground sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((step) => (
            <li key={step.decision} className="flex items-start gap-2">
              <span aria-hidden className={`mt-1 size-2 shrink-0 rounded-full ${step.dot}`} />
              <span>
                <span className="font-semibold text-foreground">{step.decision}:</span> {step.text}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <HotlistSummary perGroup={PER_GROUP} />

      <Card className="dash-card dash-rise" style={{ "--i": 5 } as CSSProperties}>
        <CardContent className="px-0">
          <Hotlist perGroup={PER_GROUP} />
        </CardContent>
      </Card>
    </div>
  );
}
