import { ArrowUpRight, Flame, History, Target } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PredictionsPanel } from "@/features/analysis/predictions-panel";
import { RecentAnalyses } from "@/features/analysis/recent-analyses";
import { DashboardHero } from "@/features/dashboard/hero";
import { SystemStatus } from "@/features/health/system-status";
import { SyncPanel } from "@/features/market/sync-panel";
import { Hotlist, HotlistSummary } from "@/features/scanner/hotlist";

export const metadata: Metadata = { title: "Dashboard" };

/** A card title with a small tinted icon, the same on every card of the page. */
function Heading({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <CardTitle className="flex items-center gap-2.5 text-base font-semibold">
      <span
        aria-hidden
        className="flex size-7 items-center justify-center rounded-lg bg-accent text-accent-foreground [&_svg]:size-4"
      >
        {icon}
      </span>
      {children}
    </CardTitle>
  );
}

function rise(i: number): CSSProperties {
  return { "--i": i } as CSSProperties;
}

export default function DashboardPage() {
  return (
    <div className="dash grid min-w-0 gap-4 sm:gap-6">
      <DashboardHero />

      <HotlistSummary />

      <div className="grid min-w-0 items-start gap-4 sm:gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid min-w-0 gap-4 sm:gap-6">
          <Card className="dash-card dash-rise" style={rise(5)}>
            <CardHeader>
              <Heading icon={<Flame />}>Today&apos;s hotlist</Heading>
              <CardDescription>The strongest shares in each decision, best first.</CardDescription>
              <CardAction>
                <Button asChild variant="outline" size="sm">
                  <Link href="/hotlist">
                    Full hotlist
                    <ArrowUpRight aria-hidden />
                  </Link>
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="px-0">
              <Hotlist perGroup={5} />
            </CardContent>
          </Card>

          <Card className="dash-card dash-rise" style={rise(6)}>
            <CardHeader>
              <Heading icon={<Target />}>Open predictions</Heading>
              <CardDescription>
                Each one is scored against real bars after its as-of date, win or lose.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <PredictionsPanel limit={5} />
            </CardContent>
          </Card>
        </div>

        <aside className="grid min-w-0 gap-4 sm:gap-6 md:grid-cols-2 2xl:grid-cols-1">
          <div className="dash-rise grid" style={rise(6)}>
            <SyncPanel />
          </div>

          <Card className="dash-card dash-rise" style={rise(7)}>
            <CardHeader>
              <Heading icon={<History />}>Recent analyses</Heading>
              <CardDescription>Your last five chart reads.</CardDescription>
              <CardAction>
                <Button asChild variant="ghost" size="sm">
                  <Link href="/history">See all</Link>
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="px-0">
              <RecentAnalyses />
            </CardContent>
          </Card>

          <div className="dash-rise grid md:col-span-2 2xl:col-span-1" style={rise(8)}>
            <SystemStatus />
          </div>
        </aside>
      </div>
    </div>
  );
}
