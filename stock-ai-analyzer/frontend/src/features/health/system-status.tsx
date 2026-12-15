"use client";

import { Activity } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { CheckStatus } from "@/lib/api/types";
import { cn } from "@/lib/utils";

import { STATUS_DOT, STATUS_LABEL, useHealth } from "./health";

type Row = { name: string; status: CheckStatus; detail: string | null };

export function SystemStatus() {
  const { data, isError, error } = useHealth();

  const rows: Row[] = data
    ? [
        {
          name: "Database",
          status: data.checks.database.status,
          detail: latency(data.checks.database.latency_ms),
        },
        {
          name: "Redis",
          status: data.checks.redis.status,
          detail: latency(data.checks.redis.latency_ms),
        },
        {
          name: "AI engine",
          status: data.checks.engine.status === "down" ? "down" : "ok",
          detail:
            data.checks.engine.status === "down"
              ? (data.checks.engine.error ?? "Not reachable")
              : [
                  data.checks.engine.version,
                  data.checks.engine.model_profile && `profile ${data.checks.engine.model_profile}`,
                ]
                  .filter(Boolean)
                  .join(" · "),
        },
        {
          name: "Ollama",
          status: data.checks.engine.ollama?.reachable ? "ok" : "down",
          detail: data.checks.engine.ollama?.reachable
            ? `version ${data.checks.engine.ollama.version ?? "unknown"}`
            : (data.checks.engine.ollama?.error ?? "Status unknown while the engine is offline"),
        },
      ]
    : [];

  const down = rows.filter((row) => row.status !== "ok").length;

  return (
    <Card id="system-status" className="dash-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2.5 text-base font-semibold">
          <span
            aria-hidden
            className="flex size-7 items-center justify-center rounded-lg bg-accent text-accent-foreground"
          >
            <Activity className="size-4" />
          </span>
          System status
        </CardTitle>
        <CardDescription>Refreshes every 30 seconds.</CardDescription>
        {data ? (
          <CardAction>
            <Badge
              variant="outline"
              className={cn(
                "gap-1.5",
                down === 0
                  ? "border-emerald-600/40 text-emerald-700 dark:text-emerald-300"
                  : "border-amber-600/40 text-amber-700 dark:text-amber-300",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "size-1.5 rounded-full",
                  down === 0 ? "bg-emerald-500" : "bg-amber-500",
                )}
              />
              {down === 0 ? "All systems OK" : `${down} need attention`}
            </Badge>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        {isError ? (
          <p className="text-sm text-destructive">{error.message}</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-1">
            {rows.map((row) => (
              <li
                key={row.name}
                className="flex min-w-0 items-start gap-2.5 rounded-lg bg-muted/50 px-3 py-2 text-sm"
              >
                <span
                  aria-hidden
                  className={cn("mt-1.5 size-2 shrink-0 rounded-full", STATUS_DOT[row.status])}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="font-medium">{row.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {STATUS_LABEL[row.status]}
                    </span>
                  </span>
                  {row.detail ? (
                    <span
                      className="block truncate text-xs text-muted-foreground"
                      title={row.detail}
                    >
                      {row.detail}
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function latency(ms: number | undefined): string | null {
  return ms === undefined ? null : `${Math.round(ms)} ms`;
}
