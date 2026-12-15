"use client";

import {
  AlertTriangle,
  Ban,
  CircleDashed,
  Scale,
  ShieldAlert,
  Sparkles,
  type LucideIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import type { ReadVerdict } from "@/features/pulse/types";
import { cn } from "@/lib/utils";

import type { PatternEffect, PatternHit, PatternStats, TradeRead } from "./profile";

export const VERDICT: Record<
  ReadVerdict,
  { label: string; icon: LucideIcon; tone: string; banner: string }
> = {
  opportunity: {
    label: "Opportunity",
    icon: Sparkles,
    tone: "border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    banner: "border-emerald-600/30 bg-emerald-500/5",
  },
  mixed: {
    label: "Mixed",
    icon: Scale,
    tone: "border-amber-600/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    banner: "border-amber-600/30 bg-amber-500/5",
  },
  trap: {
    label: "Trap risk",
    icon: ShieldAlert,
    tone: "border-rose-600/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
    banner: "border-rose-600/30 bg-rose-500/5",
  },
  caution: {
    label: "Caution",
    icon: AlertTriangle,
    tone: "border-orange-600/40 bg-orange-500/10 text-orange-700 dark:text-orange-300",
    banner: "border-orange-600/30 bg-orange-500/5",
  },
  avoid: {
    label: "Avoid: thin",
    icon: Ban,
    tone: "border-rose-600/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
    banner: "border-rose-600/30 bg-rose-500/5",
  },
  neutral: {
    label: "No edge",
    icon: CircleDashed,
    tone: "border-muted-foreground/30 bg-muted text-muted-foreground",
    banner: "",
  },
};

const EFFECT: Record<PatternEffect, { label: string; tone: string }> = {
  tailwind: {
    label: "Helps",
    tone: "border-emerald-600/40 text-emerald-700 dark:text-emerald-300",
  },
  headwind: { label: "Hurts", tone: "border-rose-600/40 text-rose-700 dark:text-rose-300" },
  no_edge: { label: "No real edge", tone: "border-muted-foreground/30 text-muted-foreground" },
};

/** A small verdict chip for lists (pulse signals, running trades). */
export function VerdictBadge({ verdict, title }: { verdict: ReadVerdict; title?: string | null }) {
  const meta = VERDICT[verdict];
  const Icon = meta.icon;
  return (
    <Badge variant="outline" className={cn("gap-1", meta.tone)} title={title ?? undefined}>
      <Icon className="size-3" aria-hidden />
      {meta.label}
    </Badge>
  );
}

/**
 * Opportunity or trap? The patterns on today's chart, what each is supposed to mean, and what it
 * has actually meant on NEPSE. Every number is a measured past rate with its sample.
 */
export function TradeReadPanel({ read }: { read: TradeRead }) {
  const meta = VERDICT[read.verdict];
  const Icon = meta.icon;
  return (
    <section
      className={cn("grid gap-4 rounded-lg border p-4", meta.banner)}
      aria-labelledby="read-heading"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2 id="read-heading" className="font-semibold">
            Opportunity or trap?
          </h2>
          <p className="flex items-start gap-2 text-sm">
            <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{read.headline}</span>
          </p>
        </div>
        <Badge variant="outline" className={cn("gap-1 text-sm", meta.tone)}>
          {meta.label}
        </Badge>
      </header>

      {read.hits.length > 0 ? (
        <ul className="grid gap-3 md:grid-cols-2">
          {read.hits.map((hit) => (
            <PatternCard
              key={hit.key}
              hit={hit}
              baseline={read.baseline}
              sessions={read.forward_sessions}
            />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          None of the patterns we track is on today&apos;s chart. With no edge either way, the
          default is to wait for one of the setups.
        </p>
      )}

      {read.baseline ? (
        <p className="text-xs text-muted-foreground">
          The bar to beat: buying <em>any</em> NEPSE share on <em>any</em> day and selling{" "}
          {read.forward_sessions} sessions later was higher after costs{" "}
          {read.baseline.higher_pct.toFixed(0)}% of the time, averaging{" "}
          {pct(read.baseline.average_pct)}. Random buying loses to fees; a pattern has to beat that.
        </p>
      ) : null}

      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">How this is measured</summary>
        <p className="mt-1">{read.method}</p>
      </details>
    </section>
  );
}

function PatternCard({
  hit,
  baseline,
  sessions,
}: {
  hit: PatternHit;
  baseline: PatternStats | null;
  sessions: number;
}) {
  const effect = EFFECT[hit.effect];
  return (
    <li className="grid gap-2 rounded-md border bg-background p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{hit.title}</h3>
        <div className="flex gap-1">
          <Badge variant="outline" className="text-[11px] font-normal text-muted-foreground">
            Textbook: {hit.kind === "trap" ? "trap" : "opportunity"}
          </Badge>
          <Badge variant="outline" className={cn("text-[11px]", effect.tone)}>
            On NEPSE: {effect.label}
          </Badge>
        </div>
      </div>
      <p className="text-xs">{hit.why}</p>
      {hit.lesson ? (
        <p className="rounded bg-amber-500/10 px-2 py-1 text-xs">
          <span className="font-medium">NEPSE lesson: </span>
          {hit.lesson}
        </p>
      ) : null}
      <p className="text-xs">
        <span className="font-medium">What to do: </span>
        {hit.action}
      </p>
      {hit.record ? (
        <RecordLine record={hit.record} baseline={baseline} sessions={sessions} />
      ) : null}
      {hit.risk_note ? (
        <p className="text-xs text-rose-700 dark:text-rose-300">{hit.risk_note}</p>
      ) : null}
    </li>
  );
}

function RecordLine({
  record,
  baseline,
  sessions,
}: {
  record: PatternStats;
  baseline: PatternStats | null;
  sessions: number;
}) {
  return (
    <dl className="grid grid-cols-3 gap-2 rounded bg-muted/40 px-2 py-1.5 text-xs tabular-nums">
      <div>
        <dt className="text-muted-foreground">Higher after {sessions} sessions</dt>
        <dd className="font-medium">
          {record.higher_pct.toFixed(0)}%
          {baseline ? (
            <span className="font-normal text-muted-foreground">
              {" "}
              vs {baseline.higher_pct.toFixed(0)}%
            </span>
          ) : null}
        </dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Average</dt>
        <dd
          className={cn(
            "font-medium",
            record.average_pct >= 0
              ? "text-emerald-700 dark:text-emerald-300"
              : "text-rose-700 dark:text-rose-300",
          )}
        >
          {pct(record.average_pct)}
          {baseline ? (
            <span className="font-normal text-muted-foreground">
              {" "}
              vs {pct(baseline.average_pct)}
            </span>
          ) : null}
        </dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Worst 1 in 10</dt>
        <dd className="font-medium">{pct(record.worst_decile_pct)}</dd>
      </div>
      <p className="col-span-3 text-[11px] text-muted-foreground">
        {record.cases.toLocaleString("en-IN")} past cases; &quot;vs&quot; is any day.
      </p>
    </dl>
  );
}

function pct(value: number): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}
