"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import Link from "next/link";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatPrice } from "@/features/analysis/display";
import { getPortfolioHeat } from "@/features/stats/api";
import { cn } from "@/lib/utils";
import type { PortfolioHeat } from "@/lib/api/types";

import { tradeKeys } from "./queries";

/** Under `tradeKeys.all`, so recording, closing or editing a trade refreshes it. */
export const heatKey = (addRisk: number) => [...tradeKeys.all, "heat", addRisk] as const;

export function usePortfolioHeat(addRisk = 0) {
  const rounded = Math.max(0, Math.round(addRisk * 100) / 100);
  return useQuery<PortfolioHeat>({
    queryKey: heatKey(rounded),
    queryFn: ({ signal }) => getPortfolioHeat(rounded, signal),
  });
}

function formatPct(value: number | null): string {
  return value === null ? "–" : `${value.toFixed(1)}%`;
}

/**
 * Portfolio heat (P7-15): the share of the account lost if every open stop is hit.
 *
 * The bar runs to one and a half times the limit, so a reading over the limit still fits and the
 * limit sits at two thirds of the way along.
 */
export function PortfolioHeatPanel() {
  const heat = usePortfolioHeat();

  if (heat.isPending) return <Skeleton className="h-36 w-full" />;
  if (heat.isError || heat.data.open_positions === 0) return null;

  const data = heat.data;
  const over = data.status === "over";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Portfolio heat</CardTitle>
        <CardDescription>
          What all open positions lose together if every stop is hit.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span
            className={cn("text-3xl font-semibold tabular-nums", over && "text-destructive")}
            data-testid="heat-pct"
          >
            {formatPct(data.heat_pct)}
          </span>
          <span className="text-sm text-muted-foreground tabular-nums">
            {formatPrice(data.total_risk)} at risk across {data.open_positions} open{" "}
            {data.open_positions === 1 ? "position" : "positions"} · limit {data.limit_pct}%
          </span>
        </div>

        {data.heat_pct !== null ? <HeatBar pct={data.heat_pct} limit={data.limit_pct} /> : null}

        <p
          className={cn("flex gap-2 text-sm", over ? "text-destructive" : "text-muted-foreground")}
        >
          {over || data.incomplete ? (
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          ) : null}
          <span>
            {data.note}
            {data.status === "unknown" ? (
              <>
                {" "}
                <Link href="/settings" className="underline underline-offset-2">
                  Open Settings
                </Link>
              </>
            ) : null}
          </span>
        </p>

        {data.positions.length > 0 ? (
          <ul className="grid gap-1 text-sm">
            {data.positions.map((position) => (
              <li key={position.trade_id} className="flex justify-between gap-3 tabular-nums">
                <span className="min-w-0 truncate">
                  {position.symbol ?? "—"}{" "}
                  <span className="text-muted-foreground">
                    {position.quantity} @ {formatPrice(position.entry_price)}, stop{" "}
                    {formatPrice(position.stop_loss)}
                  </span>
                </span>
                <span className="shrink-0">
                  {formatPrice(position.risk)}
                  {position.risk_pct !== null ? (
                    <span className="text-muted-foreground"> ({formatPct(position.risk_pct)})</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : null}

        {data.no_stop.length > 0 ? (
          <div className="grid gap-1 text-sm">
            <p className="font-medium">No stop set (risk unknown)</p>
            <ul className="grid gap-1">
              {data.no_stop.map((position) => (
                <li key={position.trade_id} className="flex justify-between gap-3 tabular-nums">
                  <span>{position.symbol ?? "—"}</span>
                  <span className="text-muted-foreground">
                    {formatPrice(position.position_value)} in the position
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function HeatBar({ pct, limit }: { pct: number; limit: number }) {
  const scale = Math.max(limit * 1.5, pct);
  const fill = Math.min(100, (pct / scale) * 100);
  const mark = (limit / scale) * 100;

  return (
    <div
      className="relative h-2 w-full rounded-full bg-muted"
      role="meter"
      aria-label="Portfolio heat"
      aria-valuemin={0}
      aria-valuemax={scale}
      aria-valuenow={pct}
      aria-valuetext={`${pct.toFixed(1)}% of the account at risk, limit ${limit}%`}
    >
      <div
        className={cn("h-full rounded-full", pct > limit ? "bg-destructive" : "bg-primary")}
        style={{ width: `${fill}%` }}
      />
      <div
        className="absolute -top-1 h-4 w-px bg-foreground/60"
        style={{ left: `${mark}%` }}
        aria-hidden
      />
    </div>
  );
}

/**
 * One line for a trade ticket: the heat after this trade. Silent until there is a risk to add.
 */
export function HeatAfterTrade({ addRisk }: { addRisk: number }) {
  const heat = usePortfolioHeat(addRisk > 0 ? addRisk : 0);
  const projected = heat.data?.projected;

  if (addRisk <= 0 || !heat.data || !projected || projected.heat_pct === null) return null;

  const over = projected.status === "over";
  return (
    <p className={cn("text-sm tabular-nums", over ? "text-destructive" : "text-muted-foreground")}>
      Portfolio heat after this trade: {formatPct(projected.heat_pct)} (now{" "}
      {formatPct(heat.data.heat_pct)}, limit {heat.data.limit_pct}%)
      {over
        ? ". That is above the limit: take a smaller size or wait for an open trade to come off."
        : "."}
    </p>
  );
}
