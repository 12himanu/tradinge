"use client";

import Link from "next/link";

import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

import { BIAS_GLYPH, BIAS_TONE, DECISION_LABEL, DECISION_TONE, titleCase } from "./display";
import { useHistory } from "./queries";

/** The last few runs, for the dashboard (P5-19). */
export function RecentAnalyses({ limit = 5 }: { limit?: number }) {
  const history = useHistory({ per_page: limit });

  if (history.isPending) {
    return (
      <div className="grid gap-2 px-4">
        {Array.from({ length: 3 }).map((_, index) => (
          <Skeleton key={index} className="h-10 w-full" />
        ))}
      </div>
    );
  }
  if (history.isError) return null;

  const rows = history.data.data;

  if (rows.length === 0) {
    return (
      <p className="mx-4 rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        Nothing analysed yet.{" "}
        <Link href="/analyze" className="font-medium text-primary hover:underline">
          Upload a chart
        </Link>{" "}
        to get started.
      </p>
    );
  }

  return (
    <ul className="divide-y border-y">
      {rows.map((row) => (
        <li key={row.id}>
          <Link
            href={`/analysis/${row.id}`}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm transition-colors hover:bg-muted/50"
          >
            <span className="min-w-16 font-semibold">{row.stock?.symbol ?? "Unresolved"}</span>
            {row.decision ? (
              <span
                className={cn(
                  "rounded border px-1.5 py-0.5 text-xs font-medium",
                  DECISION_TONE[row.decision],
                )}
              >
                {DECISION_LABEL[row.decision]}
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">{titleCase(row.status)}</span>
            )}
            {row.bias ? (
              <span className={cn("text-xs", BIAS_TONE[row.bias])}>
                <span aria-hidden>{BIAS_GLYPH[row.bias]}</span> {row.setup_score ?? "—"}
              </span>
            ) : null}
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">
              {row.created_at ? formatDateTime(row.created_at) : ""}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
