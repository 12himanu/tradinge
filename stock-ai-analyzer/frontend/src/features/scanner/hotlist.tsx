"use client";

import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ChevronRight,
  CircleCheck,
  ScanLine,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useState, type CSSProperties } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { BIAS_GLYPH, BIAS_TONE, DECISION_LABEL, DECISION_TONE } from "@/features/analysis/display";
import { getHotlist } from "@/features/market/market-data-api";
import { formatDate, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { DecisionAction, MarketScan } from "@/lib/api/types";

import { price, titleCase, ZONE_LABEL, ZONE_TONE } from "./display";
import { MARKET_SCAN_REFRESH_INTERVAL_MS } from "./queries";

/** The order a reader wants them: what to do, then what to leave alone. */
const GROUPS: Array<{ decision: DecisionAction; blurb: string }> = [
  { decision: "buy", blurb: "Cleared every risk gate at today's price." },
  { decision: "hold", blurb: "Already in it, and the reason still stands." },
  { decision: "sell", blurb: "The reason to be in it has gone." },
  { decision: "wait", blurb: "Good chart, wrong price. The entry is not there yet." },
  { decision: "avoid", blurb: "Nothing here worth the risk." },
];

/** The dot on each tab, so the groups read at a glance. */
const DECISION_DOT: Record<DecisionAction, string> = {
  buy: "bg-emerald-500",
  hold: "bg-sky-500",
  sell: "bg-rose-500",
  wait: "bg-amber-500",
  avoid: "bg-muted-foreground/50",
};

/** One query shared by the summary tiles and the list (react-query dedupes it). */
export function useHotlist(perGroup = 5) {
  return useQuery({
    queryKey: ["market-scan", "hotlist", perGroup] as const,
    queryFn: ({ signal }) => getHotlist(perGroup, signal),
    refetchInterval: MARKET_SCAN_REFRESH_INTERVAL_MS,
    refetchIntervalInBackground: false,
  });
}

/** The headline numbers under the hero: how much was read, and what came out of it. */
export function HotlistSummary({ perGroup = 5 }: { perGroup?: number }) {
  const hotlist = useHotlist(perGroup);
  const meta = hotlist.data?.meta;

  if (hotlist.isPending) {
    return (
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <Skeleton key={index} className="h-[124px] rounded-2xl" />
        ))}
      </div>
    );
  }
  if (!meta) return null;

  const { summary } = meta;
  const read = summary.scanned;
  const buy = meta.counts?.buy ?? hotlist.data?.data.buy?.length ?? 0;
  const tiles: Array<{
    label: string;
    value: number;
    note: string;
    icon: LucideIcon;
    chip: string;
    bar: string;
    of: number;
  }> = [
    {
      label: "Charts read",
      value: read,
      note: meta.scanned_on ? `Through ${formatDate(meta.scanned_on, "UTC")}` : "No prices yet",
      icon: ScanLine,
      chip: "bg-accent text-accent-foreground",
      bar: "bg-primary",
      of: read + summary.unreadable,
    },
    {
      label: "Plans clear the gates",
      value: summary.viable_plans,
      note: "Entry, stop and target pass",
      icon: ShieldCheck,
      chip: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
      bar: "bg-sky-500",
      of: read,
    },
    {
      label: "Cleared to buy",
      value: buy,
      note: buy === 0 ? "Nothing worth the risk today" : "Every risk gate passed",
      icon: CircleCheck,
      chip: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
      bar: "bg-emerald-500",
      of: read,
    },
    {
      label: "Trap warnings",
      value: summary.with_traps,
      note: "Charts showing a likely trap",
      icon: AlertTriangle,
      chip: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
      bar: "bg-amber-500",
      of: read,
    },
  ];

  return (
    <dl className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      {tiles.map((tile, index) => {
        const Icon = tile.icon;
        const width =
          tile.of > 0 ? Math.max((tile.value / tile.of) * 100, tile.value > 0 ? 2 : 0) : 0;
        return (
          <div
            key={tile.label}
            style={{ "--i": index + 1 } as CSSProperties}
            className="dash-card dash-card-hover dash-rise min-w-0 p-4 sm:p-5"
          >
            <div className="flex items-start justify-between gap-2">
              <dt className="text-xs font-medium text-muted-foreground sm:text-sm">{tile.label}</dt>
              <span
                aria-hidden
                className={cn(
                  "flex size-8 shrink-0 items-center justify-center rounded-lg",
                  tile.chip,
                )}
              >
                <Icon className="size-4" />
              </span>
            </div>
            <dd className="mt-1 text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">
              {tile.value.toLocaleString()}
            </dd>
            <dd aria-hidden className="mt-3 h-1 overflow-hidden rounded-full bg-muted">
              <span
                className={cn(
                  "block h-full rounded-full transition-[width] duration-700",
                  tile.bar,
                )}
                style={{ width: `${width}%` }}
              />
            </dd>
            <dd className="mt-2 truncate text-xs text-muted-foreground">{tile.note}</dd>
          </div>
        );
      })}
    </dl>
  );
}

/**
 * What to do today, if anything.
 *
 * The scanner answers "show me everything, ranked". This answers the question you actually open
 * the app with. Empty groups are shown rather than hidden, because "nothing to buy" is an answer
 * and a page that silently omits it looks broken.
 */
export function Hotlist({ perGroup = 5 }: { perGroup?: number }) {
  const hotlist = useHotlist(perGroup);
  const [chosen, setChosen] = useState<DecisionAction | null>(null);

  if (hotlist.isPending) {
    return (
      <div className="grid gap-2 px-4">
        <Skeleton className="h-8 w-full max-w-md" />
        {Array.from({ length: 4 }).map((_, index) => (
          <Skeleton key={index} className="h-11 w-full" />
        ))}
      </div>
    );
  }

  if (hotlist.isError) {
    return (
      <div className="px-4">
        <Alert variant="destructive">
          <AlertTitle>Could not load the hotlist</AlertTitle>
          <AlertDescription>{hotlist.error.message}</AlertDescription>
        </Alert>
      </div>
    );
  }

  const groups = hotlist.data?.data;
  const meta = hotlist.data?.meta;
  const shown = (decision: DecisionAction) => groups?.[decision]?.length ?? 0;
  const count = (decision: DecisionAction) => meta?.counts?.[decision] ?? shown(decision);

  if (!GROUPS.some(({ decision }) => shown(decision) > 0)) {
    return (
      <div className="px-4">
        <Alert>
          <AlertTitle>No readings yet</AlertTitle>
          <AlertDescription>
            Nothing has been scanned. Sync the market data, then the scan runs on its own.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  // Open on the first group that asks you to act; fall back to the first with anything in it.
  const fallback =
    GROUPS.find(({ decision }) => decision !== "avoid" && shown(decision) > 0)?.decision ??
    GROUPS.find(({ decision }) => shown(decision) > 0)!.decision;
  const active = chosen ?? fallback;
  const group = GROUPS.find(({ decision }) => decision === active)!;
  const scans = groups?.[active] ?? [];

  return (
    <div className="grid gap-3">
      <div
        role="tablist"
        aria-label="Decision"
        className="mx-4 flex flex-wrap gap-1 rounded-xl bg-muted/70 p-1 sm:w-fit"
      >
        {GROUPS.map(({ decision }) => {
          const selected = decision === active;
          return (
            <button
              key={decision}
              type="button"
              role="tab"
              id={`hotlist-tab-${decision}`}
              aria-selected={selected}
              aria-controls="hotlist-panel"
              onClick={() => setChosen(decision)}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition-all max-sm:flex-1 max-sm:justify-center",
                selected
                  ? "bg-background text-foreground shadow-sm ring-1 ring-foreground/[0.06]"
                  : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
              )}
            >
              <span aria-hidden className={cn("size-2 rounded-full", DECISION_DOT[decision])} />
              {DECISION_LABEL[decision]}
              <span
                className={cn(
                  "min-w-5 rounded-full px-1.5 text-center text-xs tabular-nums",
                  selected ? "bg-accent text-accent-foreground" : "text-muted-foreground",
                )}
              >
                {count(decision)}
              </span>
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        className="@container"
        id="hotlist-panel"
        aria-labelledby={`hotlist-tab-${active}`}
      >
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-4 pb-3 text-xs text-muted-foreground">
          <span>{group.blurb}</span>
          {count(active) > scans.length ? (
            <span className="tabular-nums">
              Top {scans.length} of {count(active)} ·{" "}
              <Link href="/scanner" className="font-medium text-primary hover:underline">
                see all
              </Link>
            </span>
          ) : null}
        </p>

        {scans.length === 0 ? (
          <p className="mx-4 rounded-xl border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
            Nothing in this group today.
          </p>
        ) : (
          <>
            <div
              aria-hidden
              className="hidden grid-cols-[6rem_6rem_7rem_3.5rem_7.5rem_minmax(0,1fr)_1rem] gap-3 border-y bg-muted/40 px-4 py-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase @2xl:grid"
            >
              <span>Share</span>
              <span className="text-right">Price</span>
              <span>Chart</span>
              <span className="text-right">Score</span>
              <span>Price zone</span>
              <span>Why</span>
              <span />
            </div>
            <ul className="divide-y border-b max-@2xl:border-t">
              {scans.map((scan) => (
                <Row key={scan.id} scan={scan} decision={active} />
              ))}
            </ul>
          </>
        )}
      </div>

      {meta ? (
        <p className="px-4 text-xs text-muted-foreground">
          Last reading {meta.last_scanned_at ? formatDateTime(meta.last_scanned_at) : "—"} ·{" "}
          {meta.score_note}
        </p>
      ) : null}
    </div>
  );
}

function Row({ scan, decision }: { scan: MarketScan; decision: DecisionAction }) {
  return (
    <li>
      <Link
        href={`/stocks/${scan.stock.symbol}`}
        className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3 transition-colors hover:bg-muted/50 @2xl:grid-cols-[6rem_6rem_7rem_3.5rem_7.5rem_minmax(0,1fr)_1rem] @2xl:py-2.5"
      >
        {/* Phones: symbol and price on the first line, tags and the reason below. */}
        <span className="flex min-w-0 items-center gap-2">
          <span className="font-semibold">{scan.stock.symbol}</span>
          <Badge variant="outline" className={cn("@2xl:hidden", DECISION_TONE[decision])}>
            {DECISION_LABEL[decision]}
          </Badge>
        </span>
        <span className="text-right font-medium tabular-nums">{price(scan.last_price)}</span>

        <span className="col-span-2 flex flex-wrap items-center gap-1.5 @2xl:contents">
          <span className="@2xl:block">
            {scan.bias ? (
              <Badge variant="outline" className={cn("gap-1", BIAS_TONE[scan.bias])}>
                <span aria-hidden>{BIAS_GLYPH[scan.bias]}</span>
                {titleCase(scan.bias)}
              </Badge>
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </span>
          <span className="text-xs text-muted-foreground tabular-nums @2xl:text-right @2xl:text-sm @2xl:text-foreground">
            <span className="@2xl:hidden">Score </span>
            {scan.setup_score ?? "—"}
          </span>
          <span className="@2xl:block">
            {scan.range_zone ? (
              <Badge variant="outline" className={ZONE_TONE[scan.range_zone]}>
                {ZONE_LABEL[scan.range_zone]}
              </Badge>
            ) : null}
          </span>
        </span>

        <span className="col-span-2 line-clamp-2 min-w-0 text-xs leading-relaxed text-muted-foreground @2xl:col-span-1">
          {scan.trap_count > 0 ? (
            <span className="mr-1.5 font-medium text-amber-700 dark:text-amber-300">
              {scan.trap_count} trap{scan.trap_count === 1 ? "" : "s"} ·
            </span>
          ) : null}
          {scan.decision_rationale}
        </span>

        <ChevronRight
          aria-hidden
          className="hidden size-4 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground @2xl:block"
        />
      </Link>
    </li>
  );
}
