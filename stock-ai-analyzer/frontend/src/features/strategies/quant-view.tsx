"use client";

import { AlertTriangle, CheckCircle2, CircleDashed, Lightbulb, XCircle } from "lucide-react";
import Link from "next/link";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

import { DecileBars, EquityChart } from "./charts";
import { pct, toneOf, useStrategies } from "./queries";
import type {
  Backtest,
  FactorReport,
  GridRow,
  QuantPick,
  QuantResult,
  VariantStats,
} from "./types";

export function QuantView() {
  const query = useStrategies();
  if (query.isPending) return <Skeleton className="h-96 w-full" />;
  if (query.isError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Could not load the quant model</AlertTitle>
        <AlertDescription>{query.error.message}</AlertDescription>
      </Alert>
    );
  }
  if (!query.data) {
    return (
      <Alert>
        <AlertTitle>Not built yet</AlertTitle>
        <AlertDescription>
          The quant model is rebuilt after each evening&apos;s price sync. Run{" "}
          <code>php artisan market:strategies</code> to build it now.
        </AlertDescription>
      </Alert>
    );
  }
  return <QuantReport quant={query.data.data.quant} />;
}

export function QuantReport({ quant }: { quant: QuantResult }) {
  const bt = quant.backtest;
  return (
    <div className="grid gap-8">
      <p className="text-sm text-muted-foreground">
        Ranked {quant.universe} liquid shares of {quant.stocks} on {formatDate(quant.as_of)}.{" "}
        <Link href="/paper-trading/quant" className="font-medium text-foreground underline">
          See its paper account: the top {bt?.top_n ?? 20} bought for real since the first ranking →
        </Link>
      </p>
      {bt ? <Verdict bt={bt} /> : null}
      {bt ? <Performance bt={bt} /> : null}
      <Picks picks={quant.picks} />
      <Factors factors={quant.factors} />
      {bt ? <Robustness bt={bt} /> : null}
      <Method quant={quant} />
    </div>
  );
}

function variant(bt: Backtest, key: string): VariantStats | undefined {
  return bt.variants.find((v) => v.key === key);
}

/** The answer first, in plain words: did it work on NEPSE, and why or why not. */
function Verdict({ bt }: { bt: Backtest }) {
  const model = variant(bt, "model");
  const gross = variant(bt, "gross");
  const bench = variant(bt, "benchmark");
  if (!model || !gross || !bench) return null;
  const costDrag = gross.cagr_pct - model.cagr_pct;
  const signalReal = bt.composite_ic_t_stat >= 2;
  const beatsGross = gross.cagr_pct > bench.cagr_pct;
  const beatsNet = model.cagr_pct > bench.cagr_pct;

  return (
    <section
      aria-labelledby="verdict-heading"
      className={cn(
        "grid gap-4 rounded-lg border p-5",
        beatsNet ? "border-emerald-600/30 bg-emerald-500/5" : "border-amber-600/30 bg-amber-500/5",
      )}
    >
      <h2 id="verdict-heading" className="text-lg font-semibold">
        How it did on NEPSE, {bt.start.slice(0, 4)} to {bt.end.slice(0, 4)}
      </h2>
      <ul className="grid gap-3 text-sm">
        <Point ok={signalReal}>
          <strong>The signal is {signalReal ? "real" : "weak"}.</strong> Shares the model ranked in
          its top tenth went on to return {pct(bt.decile_returns_pct[9] ?? 0, 2)} over the next{" "}
          {bt.holding_sessions} sessions, against {pct(bt.decile_returns_pct[0] ?? 0, 2)} for its
          bottom tenth (t = {bt.composite_ic_t_stat.toFixed(1)}; above 2 is unlikely to be luck).
        </Point>
        <Point ok={beatsGross}>
          <strong>Before costs it {beatsGross ? "beat" : "trailed"} the market:</strong>{" "}
          {pct(gross.cagr_pct)} a year against {pct(bench.cagr_pct)} for holding every share, with a{" "}
          {gross.max_drawdown_pct > bench.max_drawdown_pct ? "smaller" : "deeper"} worst fall (
          {gross.max_drawdown_pct.toFixed(0)}% vs {bench.max_drawdown_pct.toFixed(0)}%).
        </Point>
        <Point ok={beatsNet}>
          <strong>
            After NEPSE&apos;s costs it {beatsNet ? "still beat" : "lost to"} the market:
          </strong>{" "}
          {pct(model.cagr_pct)} a year. Commission on every trade and the gains tax on every winning
          sale (with no credit for losers) took about {costDrag.toFixed(1)} points a year, because
          the model replaces about {model.turnover_pct.toFixed(0)}% of the portfolio every{" "}
          {bt.holding_sessions} sessions.
        </Point>
      </ul>
      <div className="flex gap-2 rounded-md bg-background/70 p-3 text-sm">
        <Lightbulb className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
        <p>
          <strong>What this means for you:</strong> Simons&apos; edge only pays when trading is
          nearly free. On NEPSE, use the ranking as a <em>filter</em> rather than a trading system:
          when choosing between shares for your own setups, prefer ones in the top of today&apos;s
          ranking, avoid the bottom, and hold for weeks rather than days so costs stay small. Every
          holding period and size we tried is in the robustness table below.
        </p>
      </div>
    </section>
  );
}

function Point({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  const Icon = ok ? CheckCircle2 : XCircle;
  return (
    <li className="flex gap-2">
      <Icon
        className={cn("mt-0.5 size-4 shrink-0", ok ? "text-emerald-600" : "text-rose-600")}
        aria-label={ok ? "Yes" : "No"}
      />
      <span>{children}</span>
    </li>
  );
}

function Performance({ bt }: { bt: Backtest }) {
  return (
    <section aria-labelledby="perf-heading" className="grid gap-4">
      <div>
        <h2 id="perf-heading" className="text-lg font-semibold">
          The backtest
        </h2>
        <p className="text-sm text-muted-foreground">
          {bt.periods} rebalances of the top {bt.top_n}, every {bt.holding_sessions} sessions, from{" "}
          {formatDate(bt.start)} to {formatDate(bt.end)}. Every weight was learned only from returns
          already known on the day it was used.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {bt.variants.map((v) => (
          <VariantCard key={v.key} v={v} />
        ))}
      </div>
      <div className="rounded-lg border p-4">
        <EquityChart points={bt.equity} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border p-4">
          <h3 className="text-sm font-semibold">Is the ranking monotonic?</h3>
          <p className="mb-3 text-xs text-muted-foreground">
            Average {bt.holding_sessions}-session return of each tenth of the market by the
            model&apos;s score, before costs. A working model climbs from left to right.
          </p>
          <DecileBars
            values={bt.decile_returns_pct}
            label="Return by tenth of the model's ranking"
          />
        </div>
        <div className="overflow-x-auto rounded-lg border p-4">
          <h3 className="mb-2 text-sm font-semibold">Year by year</h3>
          <table className="w-full text-sm tabular-nums">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="py-1 text-left font-medium">Year</th>
                <th className="py-1 text-right font-medium">After costs</th>
                <th className="py-1 text-right font-medium">Before costs</th>
                <th className="py-1 text-right font-medium">Filtered</th>
                <th className="py-1 text-right font-medium">Market</th>
              </tr>
            </thead>
            <tbody>
              {bt.years.map((y) => (
                <tr key={y.year} className="border-t">
                  <td className="py-1">{y.year}</td>
                  <td className={cn("py-1 text-right", toneOf(y.strategy_pct))}>
                    {pct(y.strategy_pct)}
                  </td>
                  <td className={cn("py-1 text-right", toneOf(y.gross_pct))}>{pct(y.gross_pct)}</td>
                  <td className={cn("py-1 text-right", toneOf(y.filtered_pct))}>
                    {pct(y.filtered_pct)}
                  </td>
                  <td className={cn("py-1 text-right", toneOf(y.benchmark_pct))}>
                    {pct(y.benchmark_pct)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-muted-foreground">
            The first and last years are part-years.
          </p>
        </div>
      </div>
    </section>
  );
}

function VariantCard({ v }: { v: VariantStats }) {
  return (
    <div
      className={cn("grid gap-1 rounded-lg border p-3", v.key === "model" && "border-primary/40")}
    >
      <p className="text-xs text-muted-foreground">{v.label}</p>
      <p className={cn("text-2xl font-semibold tabular-nums", toneOf(v.cagr_pct))}>
        {pct(v.cagr_pct)}
        <span className="ml-1 text-xs font-normal text-muted-foreground">a year</span>
      </p>
      <dl className="grid grid-cols-2 gap-x-2 text-xs tabular-nums">
        <dt className="text-muted-foreground">Total</dt>
        <dd className="text-right">{pct(v.total_return_pct, 0)}</dd>
        <dt className="text-muted-foreground">Worst fall</dt>
        <dd className="text-right">{v.max_drawdown_pct.toFixed(0)}%</dd>
        <dt className="text-muted-foreground">Sharpe</dt>
        <dd className="text-right">{v.sharpe.toFixed(2)}</dd>
        {v.key === "benchmark" ? null : (
          <>
            <dt className="text-muted-foreground">Beat market</dt>
            <dd className="text-right">{v.beat_benchmark_pct.toFixed(0)}% of periods</dd>
            {v.exposure_pct < 99.5 ? (
              <>
                <dt className="text-muted-foreground">Invested</dt>
                <dd className="text-right">{v.exposure_pct.toFixed(0)}% of the time</dd>
              </>
            ) : null}
          </>
        )}
      </dl>
    </div>
  );
}

function Picks({ picks }: { picks: QuantPick[] }) {
  return (
    <section aria-labelledby="picks-heading" className="grid gap-3">
      <div>
        <h2 id="picks-heading" className="text-lg font-semibold">
          Today&apos;s ranking: the top {picks.length}
        </h2>
        <p className="text-sm text-muted-foreground">
          What the model would hold if it started today. Use it as a shortlist and a tiebreaker, not
          as buy orders: after costs the model alone has not beaten the market.
        </p>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">#</th>
              <th className="px-3 py-2 text-left font-medium">Share</th>
              <th className="px-3 py-2 text-left font-medium">Sector</th>
              <th className="px-3 py-2 text-right font-medium">Close</th>
              <th className="px-3 py-2 text-right font-medium">Rank</th>
              <th className="px-3 py-2 text-left font-medium">Why it ranks high</th>
            </tr>
          </thead>
          <tbody>
            {picks.map((p) => (
              <tr key={p.symbol} className="border-t">
                <td className="px-3 py-2 tabular-nums text-muted-foreground">{p.rank}</td>
                <td className="px-3 py-2">
                  <Link href={`/stocks/${p.symbol}`} className="font-medium hover:underline">
                    {p.symbol}
                  </Link>
                  {p.name ? (
                    <span className="block text-xs text-muted-foreground">{p.name}</span>
                  ) : null}
                </td>
                <td className="px-3 py-2 text-xs">{p.sector ?? "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {p.close.toLocaleString("en-IN")}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  top {Math.max(1, Math.round(100 - p.percentile))}%
                </td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap gap-1">
                    {p.reasons.map((r) => (
                      <Badge key={r.key} variant="outline" className="font-normal">
                        {r.title}
                      </Badge>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const VERDICT_TONE: Record<string, string> = {
  "Works on NEPSE":
    "border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  "Works in reverse": "border-amber-600/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  "No edge": "border-muted-foreground/30 bg-muted text-muted-foreground",
};

function Factors({ factors }: { factors: FactorReport[] }) {
  const sorted = [...factors].sort((a, b) => Math.abs(b.ic_t_stat) - Math.abs(a.ic_t_stat));
  return (
    <section aria-labelledby="factors-heading" className="grid gap-3">
      <div>
        <h2 id="factors-heading" className="text-lg font-semibold">
          The ten signals, tested one by one
        </h2>
        <p className="text-sm text-muted-foreground">
          Each is a well-known edge from markets abroad. &quot;Works in reverse&quot; means the
          opposite held on NEPSE, which the model uses too: it learns the sign as well as the size.
        </p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {sorted.map((f) => (
          <article key={f.key} className="grid gap-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h3 className="text-sm font-semibold">{f.title}</h3>
              <Badge
                variant="outline"
                className={cn("gap-1", VERDICT_TONE[f.verdict] ?? VERDICT_TONE["No edge"])}
              >
                {f.verdict === "No edge" ? (
                  <CircleDashed className="size-3" aria-hidden />
                ) : f.verdict === "Works in reverse" ? (
                  <AlertTriangle className="size-3" aria-hidden />
                ) : (
                  <CheckCircle2 className="size-3" aria-hidden />
                )}
                {f.verdict}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">{f.idea}</p>
            <div className="flex items-end justify-between gap-3">
              <dl className="grid grid-cols-2 gap-x-3 text-xs tabular-nums">
                <dt className="text-muted-foreground">t-stat</dt>
                <dd>{f.ic_t_stat.toFixed(1)}</dd>
                <dt className="text-muted-foreground">Right direction</dt>
                <dd>{f.hit_rate_pct.toFixed(0)}% of periods</dd>
                <dt className="text-muted-foreground">Top minus bottom</dt>
                <dd className={toneOf(f.spread_pct)}>{pct(f.spread_pct, 2)}</dd>
                <dt className="text-muted-foreground">Weight today</dt>
                <dd>{f.weight === 0 ? "off" : `${(f.weight * 100).toFixed(0)}%`}</dd>
              </dl>
              <DecileBars
                compact
                values={f.decile_returns_pct}
                label={`${f.title}: return by tenth`}
              />
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function Robustness({ bt }: { bt: Backtest }) {
  if (bt.robustness.length === 0) return null;
  const isHeadline = (g: GridRow) =>
    g.holding_sessions === bt.holding_sessions && g.top_n === bt.top_n;
  return (
    <section aria-labelledby="robust-heading" className="grid gap-3">
      <div>
        <h2 id="robust-heading" className="text-lg font-semibold">
          Robustness: every version we tried
        </h2>
        <p className="text-sm text-muted-foreground">
          The headline setup ({bt.holding_sessions} sessions, {bt.top_n} shares) was fixed before
          testing. Showing every combination keeps it from being a lucky pick: compare the
          before-costs and after-costs columns to see how much trading each version needs.
        </p>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm tabular-nums">
          <thead className="bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Hold</th>
              <th className="px-3 py-2 text-left font-medium">Shares</th>
              <th className="px-3 py-2 text-right font-medium">Before costs</th>
              <th className="px-3 py-2 text-right font-medium">After costs</th>
              <th className="px-3 py-2 text-right font-medium">Market</th>
              <th className="px-3 py-2 text-right font-medium">Worst fall</th>
              <th className="px-3 py-2 text-right font-medium">Signal t</th>
            </tr>
          </thead>
          <tbody>
            {bt.robustness.map((g) => (
              <tr
                key={`${g.holding_sessions}-${g.top_n}`}
                className={cn("border-t", isHeadline(g) && "bg-primary/5 font-medium")}
              >
                <td className="px-3 py-1.5">{g.holding_sessions} sessions</td>
                <td className="px-3 py-1.5">{g.top_n}</td>
                <td className={cn("px-3 py-1.5 text-right", toneOf(g.gross_cagr_pct))}>
                  {pct(g.gross_cagr_pct)}
                </td>
                <td className={cn("px-3 py-1.5 text-right", toneOf(g.cagr_pct))}>
                  {pct(g.cagr_pct)}
                </td>
                <td className="px-3 py-1.5 text-right">{pct(g.benchmark_cagr_pct)}</td>
                <td className="px-3 py-1.5 text-right">{g.max_drawdown_pct.toFixed(0)}%</td>
                <td className="px-3 py-1.5 text-right">{g.composite_ic_t_stat.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">Returns are a year, compounded.</p>
    </section>
  );
}

function Method({ quant }: { quant: QuantResult }) {
  return (
    <section aria-labelledby="method-heading" className="grid gap-3 rounded-lg border p-4 text-sm">
      <h2 id="method-heading" className="text-lg font-semibold">
        What Simons did, and what this is
      </h2>
      <p>
        Jim Simons&apos; Renaissance Technologies never explained Medallion&apos;s models. What is
        known is the method: hire scientists rather than stock pickers, collect clean data, look for
        many small statistical patterns instead of one big idea, combine them, keep only what holds
        up on data the model has not seen, and trade mechanically with strict control of costs and
        risk. This page applies that method to NEPSE with ten published signals.
      </p>
      <p className="text-muted-foreground">{quant.method}</p>
      <ul className="grid gap-1 text-xs text-muted-foreground">
        {quant.caveats.map((c) => (
          <li key={c} className="flex gap-2">
            <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />
            {c}
          </li>
        ))}
      </ul>
    </section>
  );
}
