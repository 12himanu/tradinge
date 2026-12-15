import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { MarketContextView } from "@/lib/api/types";

function signed(value: number | null | undefined): string {
  if (value === null || value === undefined) return "–";
  if (Math.abs(value) < 0.05) return "0.0";
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}`;
}

function npr(value: number | null | undefined): string {
  if (value === null || value === undefined) return "–";
  return value >= 1_000_000
    ? `NPR ${(value / 1_000_000).toFixed(1)}M`
    : `NPR ${Math.round(value / 1_000)}K`;
}

const BAND_TONE = {
  leading: "border-emerald-600/40 text-emerald-700 dark:text-emerald-400",
  middle: "",
  lagging: "border-amber-600/40 text-amber-700 dark:text-amber-400",
} as const;

/**
 * Liquidity, strength against NEPSE and the sector's rank (P7-09..P7-11).
 *
 * Only liquidity changes the decision (rule 12); the rest is context the reader weighs.
 */
export function MarketContextCard({ context }: { context: MarketContextView | null | undefined }) {
  if (!context) return null;

  const rows: { label: string; value: string; tone?: string }[] = [
    {
      label: `Median turnover, ${context.turnover_sessions} sessions`,
      value: npr(context.turnover_median),
      tone: context.liquid === false ? "text-destructive" : undefined,
    },
    {
      label: `Largest order (${context.max_participation_pct}% of a day)`,
      value: npr(context.max_position_value),
    },
    {
      label: "vs NEPSE, 60 sessions",
      value: `${signed(context.rs_60_pct)} pts`,
      tone: toneOf(context.rs_60_pct),
    },
    {
      label: "vs NEPSE, 20 sessions",
      value: `${signed(context.rs_20_pct)} pts`,
      tone: toneOf(context.rs_20_pct),
    },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          Market context
          {context.liquid === false ? (
            <Badge variant="outline" className="border-destructive/50 text-destructive">
              Too thin to trade
            </Badge>
          ) : null}
          {context.sector && context.sector_band ? (
            <Badge variant="outline" className={BAND_TONE[context.sector_band]}>
              {context.sector.name}: {context.sector.rank} of {context.sector.count}
            </Badge>
          ) : null}
        </CardTitle>
        <CardDescription>
          Liquidity sets how big an order can be; strength against the market and the sector are
          context.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {rows.map((row) => (
            <div key={row.label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{row.label}</dt>
              <dd className={cn("text-lg font-semibold tabular-nums", row.tone)}>{row.value}</dd>
            </div>
          ))}
        </dl>
        {context.notes.length > 0 ? (
          <ul className="grid list-disc gap-1 pl-5 text-sm text-muted-foreground">
            {context.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}

function toneOf(value: number | null | undefined): string | undefined {
  if (value === null || value === undefined || Math.abs(value) <= 2) return undefined;
  return value > 0
    ? "text-emerald-700 dark:text-emerald-400"
    : "text-amber-700 dark:text-amber-400";
}
