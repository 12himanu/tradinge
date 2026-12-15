"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

import { signed, tone } from "./queries";

export function Section({
  title,
  blurb,
  children,
  action,
}: {
  title: string;
  blurb?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="grid min-w-0 grid-cols-1 gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
          {blurb ? <p className="max-w-3xl text-sm text-muted-foreground">{blurb}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Stat({
  label,
  value,
  hint,
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  className?: string;
}) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-xl font-semibold tabular-nums", className)}>{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function Pct({ value, digits = 2 }: { value: number | null | undefined; digits?: number }) {
  return (
    <span className={cn("whitespace-nowrap tabular-nums", tone(value))}>
      {signed(value, digits)}
    </span>
  );
}

export function SymbolLink({ symbol, name }: { symbol: string; name?: string | null }) {
  return (
    <Link href={`/stocks/${symbol}`} className="font-medium hover:underline" title={name ?? symbol}>
      {symbol}
    </Link>
  );
}

export function SessionPicker({
  value,
  sessions,
  onChange,
  label = "Session",
}: {
  value: string;
  sessions: { date: string; note?: string }[];
  onChange: (date: string) => void;
  label?: string;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <select
        className="h-9 rounded-md border bg-background px-2 text-sm"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {sessions.map((s) => (
          <option key={s.date} value={s.date}>
            {formatDate(s.date, "UTC")}
            {s.note ? ` · ${s.note}` : ""}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ReportState({
  pending,
  error,
  empty,
  emptyTitle,
  emptyText,
}: {
  pending: boolean;
  error: { message: string } | null;
  empty: boolean;
  emptyTitle: string;
  emptyText: ReactNode;
}) {
  if (pending) return <Skeleton className="h-96 w-full" />;
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Could not load the report</AlertTitle>
        <AlertDescription>{error.message}</AlertDescription>
      </Alert>
    );
  }
  if (empty) {
    return (
      <Alert>
        <AlertTitle>{emptyTitle}</AlertTitle>
        <AlertDescription>{emptyText}</AlertDescription>
      </Alert>
    );
  }
  return null;
}

/** A simple table with sticky header; columns are given as render functions. */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  empty = "Nothing here.",
}: {
  rows: T[];
  columns: { header: string; align?: "right"; cell: (row: T) => ReactNode; className?: string }[];
  rowKey: (row: T) => string;
  empty?: string;
}) {
  if (rows.length === 0) {
    return <p className="rounded-md border px-3 py-4 text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-sm">
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr>
            {columns.map((c) => (
              <th
                key={c.header}
                className={cn(
                  "px-3 py-2 text-left font-medium whitespace-nowrap",
                  c.align === "right" && "text-right",
                )}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row) => (
            <tr key={rowKey(row)} className="hover:bg-muted/30">
              {columns.map((c) => (
                <td
                  key={c.header}
                  className={cn(
                    "px-3 py-2.5 align-middle",
                    c.align === "right" && "text-right whitespace-nowrap tabular-nums",
                    c.className,
                  )}
                >
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
