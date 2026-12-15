"use client";

import { ArrowDownRight, ArrowUpRight, CalendarClock, Lightbulb } from "lucide-react";
import Link from "next/link";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EquityChart, type Series } from "@/features/strategies/charts";
import { pct, toneOf } from "@/features/strategies/queries";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

import { useAlphaPortfolio } from "./queries";
import type {
  AlphaBacktest,
  AlphaCandidate,
  AlphaChangeWeek,
  AlphaEntry,
  AlphaExit,
  AlphaPortfolioResponse,
  AlphaPosition,
  ExitCode,
  PositionStatus,
} from "./types";

const TERM_WEEKS = 13;

const EXIT_LABEL: Record<ExitCode, string> = {
  stop: "Stop-loss",
  trail: "Trailing stop",
  illiquid: "No longer liquid",
  decay: "Rank decayed",
  term: "Term over",
  delisted: "No data",
};

const STATUS: Record<PositionStatus, { label: string; className: string }> = {
  new: { label: "New", className: "border-sky-600/40 text-sky-700 dark:text-sky-300" },
  holding: {
    label: "On track",
    className: "border-emerald-600/40 text-emerald-700 dark:text-emerald-300",
  },
  renewed: {
    label: "Renewed",
    className: "border-violet-600/40 text-violet-700 dark:text-violet-300",
  },
  watch: { label: "Watch", className: "border-amber-600/40 text-amber-700 dark:text-amber-300" },
};

const ALPHA_SERIES: Series<"portfolio" | "gross" | "benchmark">[] = [
  {
    key: "portfolio",
    label: "Alpha portfolio, after costs",
    stroke: "stroke-[#2a78d6] dark:stroke-[#3987e5]",
    swatch: "bg-[#2a78d6] dark:bg-[#3987e5]",
  },
  {
    key: "gross",
    label: "Same trades, before costs",
    stroke: "stroke-[#eb6834] dark:stroke-[#d95926]",
    swatch: "bg-[#eb6834] dark:bg-[#d95926]",
    dash: "6 4",
  },
  {
    key: "benchmark",
    label: "Every share, equal weight",
    stroke: "stroke-zinc-500 dark:stroke-zinc-400",
    swatch: "bg-zinc-500 dark:bg-zinc-400",
    dash: "2 3",
  },
];

export function AlphaView({ asOf }: { asOf?: string } = {}) {
  const query = useAlphaPortfolio(asOf);
  if (query.isPending) return <Skeleton className="h-96 w-full" />;
  if (query.isError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Could not load the alpha portfolio</AlertTitle>
        <AlertDescription>{query.error.message}</AlertDescription>
      </Alert>
    );
  }
  if (!query.data) {
    return (
      <Alert>
        <AlertTitle>Not reviewed yet</AlertTitle>
        <AlertDescription>
          The portfolio is reviewed every Friday evening after the week&apos;s last session. Run{" "}
          <code>php artisan market:alpha</code> to pick the first ten shares now.
        </AlertDescription>
      </Alert>
    );
  }
  return <AlphaReport response={query.data} />;
}

export function AlphaReport({ response }: { response: AlphaPortfolioResponse }) {
  const { review, record, changes } = response.data;
  return (
    <div className="grid gap-8">
      <Summary response={response} />
      <ThisWeek entries={review.entries} exits={review.exits} asOf={review.as_of} />
      <Holdings holdings={review.holdings} slots={review.slots} />
      {review.watchlist.length > 0 ? <Watchlist candidates={review.watchlist} /> : null}
      <History changes={changes} started={record.started_on} />
      {review.backtest ? <Backtest bt={review.backtest} /> : null}
      <Rules rules={review.rules} caveats={review.caveats} />
    </div>
  );
}

function Summary({ response }: { response: AlphaPortfolioResponse }) {
  const { review, record } = response.data;
  const ahead = record.return_pct - record.benchmark_return_pct;
  return (
    <section aria-label="Summary" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label="Reviewed">
        <span className="text-lg font-semibold">{formatDate(review.as_of)}</span>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <CalendarClock className="size-3.5" aria-hidden /> Next review{" "}
          {formatDate(review.next_review_on)}
        </span>
      </Stat>
      <Stat label="Holding">
        <span className="text-lg font-semibold">
          {review.holdings.length} of {review.slots} shares
        </span>
        <span className="text-xs text-muted-foreground">
          Picked from {review.universe} liquid shares
        </span>
      </Stat>
      <Stat label={record.started_on ? `Since ${formatDate(record.started_on)}` : "Since start"}>
        <span className={cn("text-lg font-semibold tabular-nums", toneOf(record.return_pct))}>
          {pct(record.return_pct)}
        </span>
        <span className="text-xs text-muted-foreground tabular-nums">
          Market {pct(record.benchmark_return_pct)} · {ahead >= 0 ? "ahead" : "behind"} by{" "}
          {Math.abs(ahead).toFixed(1)} pts
        </span>
      </Stat>
      <Stat label="This week">
        {review.week ? (
          <>
            <span
              className={cn("text-lg font-semibold tabular-nums", toneOf(review.week.return_pct))}
            >
              {pct(review.week.return_pct, 2)}
            </span>
            <span className="text-xs text-muted-foreground tabular-nums">
              Market {pct(review.week.benchmark_pct, 2)}
            </span>
          </>
        ) : (
          <>
            <span className="text-lg font-semibold">First week</span>
            <span className="text-xs text-muted-foreground">Scored from the next review</span>
          </>
        )}
      </Stat>
    </section>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5 rounded-lg border p-4">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function SymbolLink({ symbol }: { symbol: string }) {
  return (
    <Link href={`/stocks/${symbol}`} className="font-semibold hover:underline">
      {symbol}
    </Link>
  );
}

function ThisWeek({
  entries,
  exits,
  asOf,
}: {
  entries: AlphaEntry[];
  exits: AlphaExit[];
  asOf: string;
}) {
  return (
    <section aria-labelledby="week-heading" className="grid gap-4">
      <div>
        <h2 id="week-heading" className="text-lg font-semibold">
          This week&apos;s changes
        </h2>
        <p className="text-sm text-muted-foreground">
          Decided on the close of {formatDate(asOf)}. Buy and sell at the next session&apos;s open.
        </p>
      </div>
      {entries.length === 0 && exits.length === 0 ? (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">
          No changes: every holding passed its checks, so nothing is bought or sold this week.
        </p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <div aria-label="Coming in" role="region" className="grid content-start gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
              <ArrowUpRight className="size-4" aria-hidden /> Coming in ({entries.length})
            </h3>
            {entries.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing new this week.</p>
            ) : (
              entries.map((e) => (
                <div
                  key={e.symbol}
                  className="grid gap-1 rounded-lg border border-emerald-600/30 bg-emerald-500/5 p-3"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span>
                      <SymbolLink symbol={e.symbol} />{" "}
                      <span className="text-xs text-muted-foreground">{e.sector}</span>
                    </span>
                    <span className="text-sm tabular-nums">
                      NPR {e.price.toFixed(2)} · stop {e.stop_price.toFixed(2)}
                    </span>
                  </div>
                  <p className="text-sm">{e.why}</p>
                  <p className="text-xs text-muted-foreground">
                    Rank {e.rank} · term ends {formatDate(e.term_ends_on)}
                  </p>
                </div>
              ))
            )}
          </div>
          <div aria-label="Going out" role="region" className="grid content-start gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-rose-700 dark:text-rose-300">
              <ArrowDownRight className="size-4" aria-hidden /> Going out ({exits.length})
            </h3>
            {exits.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing sold this week.</p>
            ) : (
              exits.map((x) => (
                <div
                  key={x.symbol}
                  className="grid gap-1 rounded-lg border border-rose-600/30 bg-rose-500/5 p-3"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span>
                      <SymbolLink symbol={x.symbol} />{" "}
                      <Badge variant="outline" className="ml-1 font-normal">
                        {EXIT_LABEL[x.code]}
                      </Badge>
                    </span>
                    <span
                      className={cn("text-sm font-medium tabular-nums", toneOf(x.net_return_pct))}
                    >
                      {pct(x.net_return_pct)} net
                    </span>
                  </div>
                  <p className="text-sm">{x.why}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    Bought {formatDate(x.opened_on)} at {x.entry_price.toFixed(2)}, out at{" "}
                    {x.price.toFixed(2)} after {x.weeks_held.toFixed(1)} weeks
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function Holdings({ holdings, slots }: { holdings: AlphaPosition[]; slots: number }) {
  const empty = slots - holdings.length;
  return (
    <section aria-labelledby="holdings-heading" className="grid gap-3">
      <div>
        <h2 id="holdings-heading" className="text-lg font-semibold">
          The portfolio
        </h2>
        <p className="text-sm text-muted-foreground">
          Equal money in each share. Returns are after 0.4% commission each way and the capital gains
          tax a sale today would pay (5% since 22 Sep 2026).
          {empty > 0
            ? ` ${empty} slot${empty > 1 ? "s" : ""} in cash: not enough top-ranked shares passed the rules.`
            : ""}
        </p>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm tabular-nums">
          <thead className="bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Share</th>
              <th className="px-3 py-2 text-left font-medium">Term</th>
              <th className="px-3 py-2 text-right font-medium">Entry</th>
              <th className="px-3 py-2 text-right font-medium">Last</th>
              <th className="px-3 py-2 text-right font-medium">Net</th>
              <th className="px-3 py-2 text-right font-medium">Stop</th>
              <th className="px-3 py-2 text-right font-medium">Rank</th>
              <th className="px-3 py-2 text-left font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {holdings.map((h) => {
              // Progress through the current term: a renewed share starts a new one.
              const progress = (h.weeks_held % TERM_WEEKS) / TERM_WEEKS;
              const stop = Math.max(h.stop_price, h.trail_price ?? 0);
              return (
                <tr key={h.symbol} className="border-t align-top">
                  <td className="px-3 py-2">
                    <SymbolLink symbol={h.symbol} />
                    <div className="max-w-48 truncate text-xs text-muted-foreground">
                      {h.sector}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div
                      className="h-1.5 w-24 overflow-hidden rounded-full bg-muted"
                      role="progressbar"
                      aria-label={`${h.symbol} term progress`}
                      aria-valuemin={0}
                      aria-valuemax={TERM_WEEKS}
                      aria-valuenow={Math.round(progress * TERM_WEEKS)}
                    >
                      <div className="h-full bg-primary" style={{ width: `${progress * 100}%` }} />
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      Week {h.weeks_held.toFixed(1)} · ends {formatDate(h.term_ends_on)}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right">
                    {h.entry_price.toFixed(2)}
                    <div className="text-xs text-muted-foreground">{formatDate(h.opened_on)}</div>
                  </td>
                  <td className="px-3 py-2 text-right">{h.price.toFixed(2)}</td>
                  <td className={cn("px-3 py-2 text-right font-medium", toneOf(h.net_return_pct))}>
                    {pct(h.net_return_pct)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {stop.toFixed(2)}
                    <div className="text-xs text-muted-foreground">
                      {h.trail_price !== null && h.trail_price > h.stop_price ? "trailing" : "−15%"}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right">
                    {h.percentile === null
                      ? "—"
                      : `top ${Math.max(1, Math.round(100 - h.percentile))}%`}
                  </td>
                  <td className="px-3 py-2">
                    <Badge
                      variant="outline"
                      className={cn("font-normal", STATUS[h.status].className)}
                    >
                      {STATUS[h.status].label}
                    </Badge>
                    <div className="mt-1 max-w-56 text-xs text-muted-foreground">{h.note}</div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Watchlist({ candidates }: { candidates: AlphaCandidate[] }) {
  return (
    <section aria-labelledby="watch-heading" className="grid gap-3">
      <div>
        <h2 id="watch-heading" className="text-lg font-semibold">
          Next in line
        </h2>
        <p className="text-sm text-muted-foreground">
          Top-ranked shares not in the portfolio, and why they are waiting.
        </p>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {candidates.map((c) => (
          <li key={c.symbol} className="grid gap-0.5 rounded-lg border p-3 text-sm">
            <span className="flex items-baseline justify-between gap-2">
              <SymbolLink symbol={c.symbol} />
              <span className="text-xs text-muted-foreground tabular-nums">
                Rank {c.rank} · {c.price.toFixed(2)}
              </span>
            </span>
            <span className="text-xs text-muted-foreground">{c.sector}</span>
            <span>{c.why_not}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function History({ changes, started }: { changes: AlphaChangeWeek[]; started: string | null }) {
  return (
    <section aria-labelledby="history-heading" className="grid gap-3">
      <div>
        <h2 id="history-heading" className="text-lg font-semibold">
          In and out, week by week
        </h2>
        <p className="text-sm text-muted-foreground">
          The live record{started ? ` since ${formatDate(started)}` : ""}. Later reviews never
          rewrite it.
        </p>
      </div>
      {changes.length === 0 ? (
        <p className="text-sm text-muted-foreground">No changes recorded yet.</p>
      ) : (
        <ol className="grid gap-3">
          {changes.map((week) => (
            <li key={week.as_of} className="grid gap-2 rounded-lg border p-3 text-sm">
              <span className="font-medium">{formatDate(week.as_of)}</span>
              <div className="flex flex-wrap gap-1.5">
                {week.entries.map((e) => (
                  <Badge
                    key={`in-${e.symbol}`}
                    variant="outline"
                    className="border-emerald-600/40 font-normal text-emerald-700 dark:text-emerald-300"
                    title={e.why ?? undefined}
                  >
                    <ArrowUpRight className="size-3" aria-label="In" /> {e.symbol} at{" "}
                    {e.price.toFixed(2)}
                    {e.still_held ? "" : " (since sold)"}
                  </Badge>
                ))}
                {week.exits.map((x) => (
                  <Badge
                    key={`out-${x.symbol}`}
                    variant="outline"
                    className="border-rose-600/40 font-normal text-rose-700 dark:text-rose-300"
                    title={x.why ?? undefined}
                  >
                    <ArrowDownRight className="size-3" aria-label="Out" /> {x.symbol}{" "}
                    {x.net_return_pct !== null ? pct(x.net_return_pct) : ""}
                    {x.code ? ` · ${EXIT_LABEL[x.code]}` : ""}
                  </Badge>
                ))}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Backtest({ bt }: { bt: AlphaBacktest }) {
  const beats = bt.cagr_pct > bt.benchmark_cagr_pct;
  return (
    <section aria-labelledby="bt-heading" className="grid gap-4">
      <div>
        <h2 id="bt-heading" className="text-lg font-semibold">
          How these rules did, {bt.start.slice(0, 4)} to {bt.end.slice(0, 4)}
        </h2>
        <p className="text-sm text-muted-foreground">
          The same weekly rules replayed over {bt.weeks} weeks, bought and sold at the next open
          with NEPSE&apos;s costs. Every ranking used only data known on its day.
        </p>
      </div>
      <div
        className={cn(
          "flex gap-2 rounded-lg border p-4 text-sm",
          beats ? "border-emerald-600/30 bg-emerald-500/5" : "border-amber-600/30 bg-amber-500/5",
        )}
      >
        <Lightbulb className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
        <p>
          <strong>
            {pct(bt.cagr_pct)} a year after costs, against {pct(bt.benchmark_cagr_pct)} for holding
            every share
          </strong>{" "}
          ({pct(bt.gross_cagr_pct)} before costs). It beat the market in {bt.beat_benchmark_years}{" "}
          of {bt.years_count} years, and its worst fall was {bt.max_drawdown_pct.toFixed(0)}%
          (market {bt.benchmark_max_drawdown_pct.toFixed(0)}%). A modest, uneven edge: it falls with
          the market, and most of the gain came in bull years.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Trades">
          <span className="text-lg font-semibold tabular-nums">{bt.trades}</span>
          <span className="text-xs text-muted-foreground">
            {bt.win_rate_pct.toFixed(0)}% won after costs
          </span>
        </Stat>
        <Stat label="Average trade">
          <span className={cn("text-lg font-semibold tabular-nums", toneOf(bt.average_trade_pct))}>
            {pct(bt.average_trade_pct, 2)}
          </span>
          <span className="text-xs text-muted-foreground">net of costs and tax</span>
        </Stat>
        <Stat label="Average hold">
          <span className="text-lg font-semibold tabular-nums">
            {bt.average_weeks_held.toFixed(1)} weeks
          </span>
          <span className="text-xs text-muted-foreground">
            {bt.turnover_pct.toFixed(1)}% traded a week
          </span>
        </Stat>
        <Stat label="Sharpe">
          <span className="text-lg font-semibold tabular-nums">{bt.sharpe.toFixed(2)}</span>
          <span className="text-xs text-muted-foreground">return per unit of weekly swing</span>
        </Stat>
      </div>
      <div className="rounded-lg border p-4">
        <EquityChart
          points={bt.equity}
          series={ALPHA_SERIES}
          label="Growth of NPR 100 for the alpha portfolio and the market"
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="overflow-x-auto rounded-lg border p-4">
          <h3 className="mb-2 text-sm font-semibold">Year by year</h3>
          <table className="w-full text-sm tabular-nums">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="py-1 text-left font-medium">Year</th>
                <th className="py-1 text-right font-medium">After costs</th>
                <th className="py-1 text-right font-medium">Before costs</th>
                <th className="py-1 text-right font-medium">Market</th>
              </tr>
            </thead>
            <tbody>
              {bt.years.map((y) => (
                <tr key={y.year} className="border-t">
                  <td className="py-1">{y.year}</td>
                  <td className={cn("py-1 text-right", toneOf(y.portfolio_pct))}>
                    {pct(y.portfolio_pct)}
                  </td>
                  <td className={cn("py-1 text-right", toneOf(y.gross_pct))}>{pct(y.gross_pct)}</td>
                  <td className={cn("py-1 text-right", toneOf(y.benchmark_pct))}>
                    {pct(y.benchmark_pct)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="grid content-start gap-4">
          <div
            role="region"
            aria-label="Robustness"
            className="overflow-x-auto rounded-lg border p-4"
          >
            <h3 className="text-sm font-semibold">Was 3 months a lucky choice?</h3>
            <p className="mb-2 text-xs text-muted-foreground">
              The same rules with other term lengths, with and without the stops. After costs,
              market {pct(bt.benchmark_cagr_pct)} a year.
            </p>
            <table className="w-full text-sm tabular-nums">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 text-left font-medium">Term</th>
                  <th className="py-1 text-left font-medium">Stops</th>
                  <th className="py-1 text-right font-medium">A year</th>
                  <th className="py-1 text-right font-medium">Worst fall</th>
                  <th className="py-1 text-right font-medium">Trades</th>
                </tr>
              </thead>
              <tbody>
                {bt.robustness.map((r) => (
                  <tr
                    key={`${r.term_weeks}-${r.stops}`}
                    className={cn(
                      "border-t",
                      r.term_weeks === TERM_WEEKS && r.stops && "bg-muted/50 font-medium",
                    )}
                  >
                    <td className="py-1">{r.term_weeks} weeks</td>
                    <td className="py-1">{r.stops ? "on" : "off"}</td>
                    <td
                      className={cn(
                        "py-1 text-right",
                        r.cagr_pct > bt.benchmark_cagr_pct
                          ? "text-emerald-700 dark:text-emerald-300"
                          : "",
                      )}
                    >
                      {pct(r.cagr_pct)}
                    </td>
                    <td className="py-1 text-right">{r.max_drawdown_pct.toFixed(0)}%</td>
                    <td className="py-1 text-right">{r.trades}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="rounded-lg border p-4">
            <h3 className="mb-2 text-sm font-semibold">How positions ended</h3>
            <ul className="grid gap-1 text-sm">
              {(Object.entries(bt.exits) as [ExitCode, number][])
                .sort((a, b) => b[1] - a[1])
                .map(([code, n]) => (
                  <li key={code} className="flex justify-between tabular-nums">
                    <span>{EXIT_LABEL[code]}</span>
                    <span>
                      {n} ({((n / Math.max(bt.trades, 1)) * 100).toFixed(0)}%)
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

function Rules({ rules, caveats }: { rules: string[]; caveats: string[] }) {
  return (
    <section aria-labelledby="rules-heading" className="grid gap-4 lg:grid-cols-2">
      <div className="grid content-start gap-2">
        <h2 id="rules-heading" className="text-lg font-semibold">
          The rules
        </h2>
        <ol className="grid list-decimal gap-1.5 pl-5 text-sm">
          {rules.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ol>
      </div>
      <div className="grid content-start gap-2">
        <h2 className="text-lg font-semibold">Before you follow it</h2>
        <ul className="grid list-disc gap-1.5 pl-5 text-sm text-muted-foreground">
          {caveats.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}
