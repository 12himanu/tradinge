"use client";

import { Radar, SquareTerminal, Upload } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/features/auth/queries";
import { useHotlist } from "@/features/scanner/hotlist";
import { formatDate } from "@/lib/format";

/** Morning, afternoon or evening in Kathmandu, where the market is. */
function greeting(now: Date): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      hour: "numeric",
      hourCycle: "h23",
      timeZone: "Asia/Kathmandu",
    }).format(now),
  );
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * The first thing on the page: who you are, what the market did, and the one sentence that
 * answers "anything to do today?", with the market's lean drawn as a single bar.
 */
export function DashboardHero() {
  const me = useMe();
  const hotlist = useHotlist();
  const meta = hotlist.data?.meta;
  const counts = meta?.counts;
  const groups = hotlist.data?.data;
  const count = (decision: "buy" | "hold" | "sell" | "wait") =>
    counts?.[decision] ?? groups?.[decision]?.length ?? 0;

  const firstName = me.data?.name.split(" ")[0] ?? "";
  const buy = count("buy");
  const summary = meta?.summary;
  const read = summary?.scanned ?? 0;
  const neutral = summary ? Math.max(read - summary.bullish - summary.bearish, 0) : 0;
  const pct = (n: number) => (read > 0 ? (n / read) * 100 : 0);

  return (
    <section className="dash-hero dash-card dash-rise relative overflow-hidden px-5 py-6 sm:px-8 sm:py-8">
      <div className="relative grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-end lg:gap-10">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-xs font-medium tracking-wide text-accent-foreground uppercase">
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary/60" />
              <span className="relative inline-flex size-2 rounded-full bg-primary" />
            </span>
            NEPSE
            {meta?.scanned_on ? ` · prices through ${formatDate(meta.scanned_on, "UTC")}` : null}
          </p>

          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-balance sm:text-3xl lg:text-[2.125rem] lg:leading-tight">
            {greeting(new Date())}
            {firstName ? `, ${firstName}` : ""}.
          </h1>

          {hotlist.isPending ? (
            <Skeleton className="mt-3 h-6 w-full max-w-md" />
          ) : (
            <p className="mt-2 max-w-xl text-base text-pretty text-muted-foreground sm:text-lg">
              {buy > 0 ? (
                <>
                  <span className="font-semibold text-foreground">
                    {plural(buy, "share")} cleared to buy
                  </span>{" "}
                  today. {plural(count("hold"), "holding")} still stand
                  {count("hold") === 1 ? "s" : ""}, {count("sell")} to sell.
                </>
              ) : (
                <>
                  <span className="font-semibold text-foreground">
                    Nothing cleared to buy today.
                  </span>{" "}
                  That is an answer too: {count("wait")} good charts are waiting for a better price.
                </>
              )}
            </p>
          )}

          <div className="mt-5 flex flex-wrap gap-2">
            <Button asChild className="shadow-sm shadow-primary/25">
              <Link href="/analyze">
                <Upload aria-hidden />
                Analyse a chart
              </Link>
            </Button>
            <Button asChild variant="outline" className="bg-background/70">
              <Link href="/scanner">
                <Radar aria-hidden />
                Scanner
              </Link>
            </Button>
            <Button asChild variant="outline" className="bg-background/70">
              <Link href="/terminal">
                <SquareTerminal aria-hidden />
                Terminal
              </Link>
            </Button>
          </div>
        </div>

        <div className="rounded-xl bg-background/75 p-4 ring-1 ring-foreground/6">
          <div className="flex items-baseline justify-between">
            <p className="text-sm font-medium">Market mood</p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {read > 0 ? `${read.toLocaleString()} charts read` : "No readings yet"}
            </p>
          </div>
          {summary ? (
            <>
              <div
                className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-muted"
                role="img"
                aria-label={`${Math.round(pct(summary.bullish))}% bullish, ${Math.round(pct(neutral))}% neutral, ${Math.round(pct(summary.bearish))}% bearish`}
              >
                <span className="bg-emerald-500" style={{ width: `${pct(summary.bullish)}%` }} />
                <span
                  className="bg-zinc-300 dark:bg-zinc-600"
                  style={{ width: `${pct(neutral)}%` }}
                />
                <span className="bg-rose-500" style={{ width: `${pct(summary.bearish)}%` }} />
              </div>
              <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                {[
                  { label: "Bullish", value: summary.bullish, dot: "bg-emerald-500" },
                  { label: "Neutral", value: neutral, dot: "bg-zinc-300 dark:bg-zinc-600" },
                  { label: "Bearish", value: summary.bearish, dot: "bg-rose-500" },
                ].map((item) => (
                  <div key={item.label}>
                    <dt className="flex items-center gap-1.5 text-muted-foreground">
                      <span aria-hidden className={`size-1.5 rounded-full ${item.dot}`} />
                      {item.label}
                    </dt>
                    <dd className="mt-0.5 font-semibold tabular-nums">
                      {Math.round(pct(item.value))}%
                    </dd>
                  </div>
                ))}
              </dl>
            </>
          ) : (
            <Skeleton className="mt-3 h-14 w-full" />
          )}
        </div>
      </div>
    </section>
  );
}
