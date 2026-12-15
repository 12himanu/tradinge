"use client";

import { MarketContextCard } from "@/features/market/market-context-card";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BIAS_GLYPH, BIAS_TONE } from "@/features/analysis/display";
import { useMe } from "@/features/auth/queries";
import { quickTrendCap, usePulse } from "@/features/pulse/queries";
import { titleCase, ZONE_LABEL, ZONE_TONE } from "@/features/scanner/display";
import { useStockScan } from "@/features/scanner/queries";
import { ScanReading } from "@/features/scanner/scan-detail";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { MarketScan, ScanLevel, UserSettings } from "@/lib/api/types";

import { MarketBackdrop } from "./market-backdrop";
import { PositionCalculator, type Preset } from "./position-calculator";
import { PriceChart, type ChartLine } from "./price-chart";
import { PriceTable } from "./price-table";
import { npr, signed, toneOf, useStockProfile, type StockProfile } from "./profile";
import { getStockBySymbol } from "./stock-api";
import { TradeReadPanel, VerdictBadge } from "./trade-read";
import { QuickTrendTicket, SwingTicket } from "./trade-tickets";
import { QuickTrendHistory, TraderPanels } from "./trader-panels";

/**
 * One stock, as a trader reads it: what to do and at what prices first, then the chart, then the
 * numbers a professional checks, and the engine's full reading underneath.
 *
 * Every price comes from the engine. Every probability is a measured past rate under the app's own
 * rules, with its sample, never a forecast.
 */
export function StockView({ symbol }: { symbol: string }) {
  const stock = useQuery({
    queryKey: ["stock", "by-symbol", symbol] as const,
    queryFn: ({ signal }) => getStockBySymbol(symbol, signal),
  });
  const stockId = stock.data?.id ?? null;
  const scan = useStockScan(stockId);
  const profile = useStockProfile(stockId);
  const me = useMe();
  const pulse = usePulse();
  const settings = (me.data?.settings ?? {}) as UserSettings;
  const paused = pulse.data?.meta.health?.status === "paused";

  if (stock.isPending) {
    return (
      <div className="grid gap-3">
        <Skeleton className="h-10 w-64" />
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  if (stock.isError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>No such symbol</AlertTitle>
        <AlertDescription className="grid gap-3">
          <p>
            Nothing is listed as <strong>{symbol}</strong>. If it is a real NEPSE ticker, import the
            symbol list first.
          </p>
          <div>
            <Button asChild variant="outline" size="sm">
              <Link href="/scanner">Back to the scanner</Link>
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    );
  }

  const data = stock.data;
  const reading = scan.data;
  const view = profile.data;

  return (
    <div className="grid gap-6">
      <div>
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <Link href="/scanner">← Scanner</Link>
        </Button>
      </div>

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-1">
          <div className="flex flex-wrap items-baseline gap-3">
            <h1 className="text-3xl font-semibold tracking-tight">{data.symbol}</h1>
            <span className="text-muted-foreground">{data.name}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {data.sector ? <span>{data.sector}</span> : null}
            {reading?.bias ? (
              <Badge variant="outline" className={cn("gap-1", BIAS_TONE[reading.bias])}>
                <span aria-hidden>{BIAS_GLYPH[reading.bias]}</span>
                {titleCase(reading.bias)}
              </Badge>
            ) : null}
            {reading?.range_zone ? (
              <Badge variant="outline" className={ZONE_TONE[reading.range_zone]}>
                {ZONE_LABEL[reading.range_zone]}
              </Badge>
            ) : null}
            {view ? <VerdictBadge verdict={view.read.verdict} title={view.read.headline} /> : null}
            {reading?.setup_score !== null && reading?.setup_score !== undefined ? (
              <span>Setup score {reading.setup_score}/100 (a rank, not a probability)</span>
            ) : null}
          </div>
        </div>
        {view ? (
          <div className="text-right">
            <div className="text-3xl font-semibold tabular-nums">{npr(view.last_close)}</div>
            <div className={cn("text-sm tabular-nums", toneOf(view.change_pct))}>
              {signed(view.change_pct)} on the day · close of {formatDate(view.as_of, "UTC")}
            </div>
          </div>
        ) : null}
      </header>

      {pulse.data ? <MarketBackdrop pulse={pulse.data} sector={data.sector} /> : null}

      {view ? <TradeReadPanel read={view.read} /> : null}

      <MarketContextCard context={reading?.market_context} />

      {profile.isError ? (
        <Alert>
          <AlertTitle>No trade view yet</AlertTitle>
          <AlertDescription>{profile.error.message}</AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {view ? (
          <QuickTrendTicket
            view={view.quick_trend}
            settings={settings}
            paused={paused}
            market={view.market_filter}
          />
        ) : profile.isPending ? (
          <Skeleton className="h-72 w-full" />
        ) : null}
        {reading && view ? (
          <SwingTicket scan={reading} record={view.policy_record} settings={settings} />
        ) : scan.isPending ? (
          <Skeleton className="h-72 w-full" />
        ) : (
          <Alert>
            <AlertTitle>Not scanned yet</AlertTitle>
            <AlertDescription>
              The engine has not read this stock. It needs at least 60 daily bars; the scan runs
              after each evening’s sync.
            </AlertDescription>
          </Alert>
        )}
      </div>

      {view ? (
        <PositionCalculator
          key={`${view.as_of}:${reading?.id ?? "none"}`}
          stock={data}
          presets={presetsFor(view, reading)}
          settings={settings}
        />
      ) : null}

      {view ? (
        <section className="rounded-lg border p-4" aria-labelledby="chart-heading">
          <h2 id="chart-heading" className="mb-2 font-semibold">
            Price, last 6 months
          </h2>
          <PriceChart bars={view.chart} lines={chartLines(view, reading)} />
        </section>
      ) : null}

      {view ? <TraderPanels profile={view} levels={reading?.levels ?? []} /> : null}

      <Tabs defaultValue="reading">
        <TabsList>
          <TabsTrigger value="reading">Engine reading</TabsTrigger>
          <TabsTrigger value="history">Quick-trend history</TabsTrigger>
          <TabsTrigger value="prices">Price history</TabsTrigger>
        </TabsList>

        <TabsContent value="reading" className="mt-4 grid gap-6">
          {reading ? (
            <ScanReading scan={reading} />
          ) : (
            <p className="text-sm text-muted-foreground">
              No reading yet — it appears once this stock has been scanned.
            </p>
          )}
        </TabsContent>

        <TabsContent value="history" className="mt-4 grid gap-2">
          {view ? (
            <>
              <p className="text-xs text-muted-foreground">
                Every trade the quick-trend rules would have taken on {data.symbol}, after costs and
                tax.
              </p>
              <QuickTrendHistory trades={view.quick_trend.history} />
            </>
          ) : null}
        </TabsContent>

        <TabsContent value="prices" className="mt-4">
          <PriceTable stockId={data.id} symbol={data.symbol} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** The calculator starts from the tickets: what the tested rules would do. */
function presetsFor(view: StockProfile, scan: MarketScan | undefined): Preset[] {
  const presets: Preset[] = [];
  const trade = view.quick_trend.trade;
  if (trade) {
    presets.push({
      key: "quick",
      label: "Quick-trend ticket",
      entry: trade.entry ?? trade.reference_close,
      stop: trade.stop,
      target: trade.target,
      maxRiskPct: quickTrendCap(view.market_filter),
      strategy: "quick trend",
      reason: `Quick-trend signal: ${trade.advice}`,
    });
  }
  const plans = (scan?.plans ?? []).filter((plan) => plan.direction === "long");
  const plan = plans.find((candidate) => candidate.viable) ?? plans[0];
  if (plan) {
    presets.push({
      key: "swing",
      label: "Swing plan",
      entry: plan.entry_price,
      stop: plan.stop_price,
      target: plan.targets[0] ?? null,
      maxRiskPct: null,
      riskFactor: plan.size_factor ?? 1,
      strategy: `swing ${plan.entry_type}`,
      reason: scan?.decision_rationale ?? "Swing plan from the engine reading.",
    });
  }
  return presets;
}

/** The levels worth seeing on the chart: the live ticket's, then the nearest zones either side. */
function chartLines(view: StockProfile, scan: MarketScan | undefined): ChartLine[] {
  const lines: ChartLine[] = [];
  const trade = view.quick_trend.trade;
  if (trade) {
    lines.push(
      {
        price: trade.entry ?? trade.reference_close,
        label: trade.entry ? "Bought" : "Buy",
        tone: "buy",
      },
      { price: trade.stop, label: "Stop", tone: "stop" },
      { price: trade.target, label: "Target", tone: "target" },
    );
  } else {
    const plans = (scan?.plans ?? []).filter((plan) => plan.direction === "long");
    const plan = plans.find((candidate) => candidate.viable) ?? plans[0];
    if (plan) {
      lines.push(
        { price: plan.entry_price, label: "Plan buy", tone: "buy" },
        { price: plan.stop_price, label: "Plan stop", tone: "stop" },
      );
      if (plan.targets[0])
        lines.push({ price: plan.targets[0], label: "Plan target", tone: "target" });
    }
  }

  const price = view.last_close;
  const zones = (scan?.levels ?? []).filter(
    (level: ScanLevel) => level.type === "support" || level.type === "resistance",
  );
  const resistance = zones
    .filter((level) => level.price_low > price)
    .sort((a, b) => a.price_low - b.price_low)[0];
  const support = zones
    .filter((level) => level.price_high < price)
    .sort((a, b) => b.price_high - a.price_high)[0];
  if (resistance)
    lines.push({ price: resistance.price_low, label: "Resistance", tone: "resistance" });
  if (support) lines.push({ price: support.price_high, label: "Support", tone: "support" });
  return lines;
}
