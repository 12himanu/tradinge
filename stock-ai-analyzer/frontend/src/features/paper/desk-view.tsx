"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";

import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

import {
  Heatmap,
  LineChart,
  PALETTE,
  ScatterChart,
  Sparkline,
  type ChartSeries,
} from "@/features/reports/charts";
import { npr } from "@/features/reports/queries";
import { DataTable, Pct, ReportState, Section, Stat } from "@/features/reports/report-ui";

import { accountColor } from "./colors";
import { PaperStockLink } from "./stock-link";
import { DeskControls, ReadinessBadge } from "./controls";
import { ratio, usePaperDesk, usePaperSettings } from "./queries";
import type { AccountKey, DeskRow, PaperDesk } from "./types";

/** `/paper-trading`: every model as a paper account, compared. */
export function PaperDeskView() {
  const [settings, setSettings] = usePaperSettings();
  const query = usePaperDesk(settings);
  if (!query.data || query.data.accounts.length === 0) {
    return (
      <ReportState
        pending={query.isPending}
        error={query.error}
        empty
        emptyTitle="No paper account has started yet"
        emptyText="Accounts start on their model's first signal: the strategies report after the evening sync, and the alpha review on Friday evening."
      />
    );
  }
  return (
    <PaperDeskBody
      desk={query.data}
      controls={
        <DeskControls
          key={query.data.capital}
          capital={query.data.capital}
          settings={settings}
          onChange={setSettings}
        />
      }
    />
  );
}

const CONSENSUS_ROWS = 12;

type SortKey = "return" | "excess" | "sharpe" | "drawdown" | "volatility" | "hit";

const SORTS: Record<SortKey, (r: DeskRow) => number> = {
  return: (r) => r.return.total_pct,
  excess: (r) => r.return.excess_pct,
  sharpe: (r) => r.risk.sharpe ?? -Infinity,
  drawdown: (r) => r.risk.max_drawdown_pct,
  volatility: (r) => -(r.risk.volatility_pct ?? Infinity),
  hit: (r) => r.trades.hit_rate_pct ?? -Infinity,
};

export function PaperDeskBody({ desk, controls }: { desk: PaperDesk; controls?: ReactNode }) {
  const [sort, setSort] = useState<SortKey>("return");
  const [showAll, setShowAll] = useState(false);
  const rows = useMemo(
    () => [...desk.accounts].sort((a, b) => SORTS[sort](b) - SORTS[sort](a)),
    [desk.accounts, sort],
  );
  const names = Object.fromEntries(desk.accounts.map((a) => [a.key, a.meta.short])) as Record<
    AccountKey,
    string
  >;

  const series: ChartSeries<string>[] = [
    ...desk.accounts.map((a) => ({ key: a.key, label: a.meta.short, ...accountColor(a.key) })),
    { key: "market", label: "Whole market", ...PALETTE.market, dash: "4 3" },
    ...(desk.comparison.some((c) => c.index !== null && c.index !== undefined)
      ? [{ key: "index", label: "NEPSE index", ...PALETTE.market, dash: "1 3" }]
      : []),
  ];
  const comparison = desk.comparison.map((c) => {
    const values = c as unknown as Record<string, number | null | undefined>;
    return Object.assign(
      { date: c.date },
      Object.fromEntries(series.map((s) => [s.key, values[s.key] ?? null])),
    ) as { date: string } & Record<string, number | null>;
  });

  const leader = [...desk.accounts].sort((a, b) => b.return.excess_pct - a.return.excess_pct)[0];
  const beating = desk.accounts.filter((a) => a.return.excess_pct > 0).length;
  const youngest = Math.min(...desk.accounts.map((a) => a.sessions));
  const allEarly = desk.accounts.every((a) => a.readiness.level === "too_early");

  return (
    <div className="grid grid-cols-1 gap-8">
      <div className="grid grid-cols-1 gap-3 rounded-lg border bg-muted/30 p-4">
        <p className="text-sm text-muted-foreground">
          Every model the app runs, each trading its own{" "}
          <strong className="text-foreground">{npr(desk.capital)}</strong> paper account from its
          first signal, under the same rules. Marked to the close of{" "}
          {desk.as_of ? formatDate(desk.as_of, "UTC") : "—"}. {desk.fee_note}
        </p>
        {controls}
      </div>

      {allEarly ? (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          <span aria-hidden>◔ </span>
          <strong>Too early to judge any of these.</strong> The oldest account has{" "}
          {Math.max(...desk.accounts.map((a) => a.sessions))} sessions. A trustworthy read needs
          about 60 sessions and 20 closed trades. Until then, a lead is more likely luck than skill,
          so treat the table as a log, not a verdict.
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Furthest ahead of the market"
          value={leader.meta.short}
          hint={
            <>
              <Pct value={leader.return.excess_pct} /> pts after {leader.sessions} sessions
            </>
          }
        />
        <Stat
          label="Accounts beating the market"
          value={`${beating} of ${desk.accounts.length}`}
          hint="on total return since each started"
        />
        <Stat
          label="Best risk-adjusted"
          value={bestBy(desk.accounts, (a) => a.risk.sharpe)?.meta.short ?? "—"}
          hint={
            bestBy(desk.accounts, (a) => a.risk.sharpe)
              ? `Sharpe ${ratio(bestBy(desk.accounts, (a) => a.risk.sharpe)?.risk.sharpe)}`
              : "Sharpe needs 20 sessions of record"
          }
        />
        <Stat
          label="Shortest record"
          value={`${youngest} sessions`}
          hint="the comparison is only as long as this"
        />
      </div>

      <Section
        title="What's working"
        blurb="Each account in one line, measured against the same money spread across every ordinary share."
      >
        <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {[...desk.accounts]
            .sort((a, b) => b.return.excess_pct - a.return.excess_pct)
            .map((a) => (
              <li key={a.key} className="flex gap-3 rounded-md border p-3 text-sm">
                <span
                  className={cn(
                    "mt-1 h-2.5 w-2.5 shrink-0 rounded-full",
                    accountColor(a.key).swatch,
                  )}
                  aria-hidden
                />
                <span className="min-w-0">
                  <Link href={`/paper-trading/${a.key}`} className="font-medium hover:underline">
                    {a.meta.title}
                  </Link>{" "}
                  {insight(a)}
                </span>
              </li>
            ))}
        </ul>
      </Section>

      <Section
        title="Leaderboard"
        blurb="Return is after every fee and tax. Versus market is the gap to the same capital in every share. Sharpe is return per unit of daily swing, annualised (shown from 20 sessions). Vol is annualised volatility; Max DD the worst fall from a peak."
        action={
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            Sort by
            <select
              className="h-8 rounded-md border bg-background px-2 text-sm text-foreground"
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
            >
              <option value="return">Return</option>
              <option value="excess">Versus market</option>
              <option value="sharpe">Sharpe</option>
              <option value="drawdown">Smallest drawdown</option>
              <option value="volatility">Lowest volatility</option>
              <option value="hit">Hit rate</option>
            </select>
          </label>
        }
      >
        <DataTable
          rows={rows}
          rowKey={(r) => r.key}
          columns={[
            {
              header: "Account",
              cell: (r) => (
                <Link href={`/paper-trading/${r.key}`} className="group flex items-center gap-2">
                  <span
                    className={cn("h-2.5 w-2.5 shrink-0 rounded-full", accountColor(r.key).swatch)}
                    aria-hidden
                  />
                  <span className="min-w-0">
                    <span className="block font-medium whitespace-nowrap group-hover:underline">
                      {r.meta.short}
                    </span>
                    <span
                      className="block text-xs whitespace-nowrap text-muted-foreground"
                      title={`Since ${formatDate(r.started_on, "UTC")}`}
                    >
                      {r.meta.group} · {r.sessions} sessions
                    </span>
                  </span>
                </Link>
              ),
            },
            {
              header: "Path",
              cell: (r) => (
                <Sparkline
                  values={r.spark.map((p) => (p.equity / desk.capital - 1) * 100)}
                  label={`${r.meta.title} account value`}
                />
              ),
            },
            { header: "Return", align: "right", cell: (r) => <Pct value={r.return.total_pct} /> },
            {
              header: "Vs market",
              align: "right",
              cell: (r) => <Pct value={r.return.excess_pct} />,
            },
            { header: "Sharpe", align: "right", cell: (r) => ratio(r.risk.sharpe) },
            {
              header: "Vol",
              align: "right",
              cell: (r) =>
                r.risk.volatility_pct === null ? "—" : `${r.risk.volatility_pct.toFixed(1)}%`,
            },
            {
              header: "Max DD",
              align: "right",
              cell: (r) => <Pct value={r.risk.max_drawdown_pct} />,
            },
            {
              header: "Hit rate",
              align: "right",
              cell: (r) =>
                r.trades.hit_rate_pct === null
                  ? "—"
                  : `${r.trades.hit_rate_pct.toFixed(0)}% of ${r.trades.closed}`,
            },
            {
              header: "Held",
              align: "right",
              cell: (r) => (
                <span title={r.pending ? `${r.pending} orders wait for the next open` : undefined}>
                  {r.holdings}
                  {r.pending ? <span className="text-muted-foreground"> +{r.pending}</span> : null}
                </span>
              ),
            },
            {
              header: "Costs",
              align: "right",
              cell: (r) => npr(r.summary.fees_paid + r.summary.tax_paid),
            },
            { header: "Readiness", cell: (r) => <ReadinessBadge readiness={r.readiness} /> },
          ]}
        />
      </Section>

      <Section
        title="Growth of 100"
        blurb="Each account rebased to 100 on its first day, against the whole market (equal weight) and the NEPSE index."
      >
        <LineChart
          label="Paper accounts rebased to 100"
          rows={comparison}
          series={series}
          baseline={100}
          format={(v) => v.toFixed(1)}
          height={300}
        />
      </Section>

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-2">
        <Section
          title="Risk against return"
          blurb="Up is more return, left is a smoother ride. The best place is top left. Volatility is the annualised daily swing."
        >
          <ScatterChart
            label="Volatility against total return by account"
            xLabel="Volatility (annualised)"
            yLabel="Total return"
            points={desk.accounts
              .filter((a) => a.risk.volatility_pct !== null)
              .map((a) => ({
                key: a.key,
                label: a.meta.short,
                x: a.risk.volatility_pct as number,
                y: a.return.total_pct,
                fill: accountColor(a.key).fill,
                note: `${a.sessions} sessions · Sharpe ${ratio(a.risk.sharpe)}`,
              }))}
          />
        </Section>
        <Section
          title="Do they move together?"
          blurb="Correlation of daily returns. Near 1 means two accounts are really one bet. Low or negative values are what diversifies."
        >
          <Heatmap
            label="Correlation of daily returns between accounts"
            labels={desk.correlation.keys.map((k) => names[k] ?? k)}
            values={desk.correlation.values}
          />
        </Section>
      </div>

      <Section
        title="Shares several models agree on"
        blurb="Held right now by two or more accounts that reached them by different methods. Agreement is not proof, but it is where independent evidence overlaps."
      >
        <DataTable
          rows={showAll ? desk.consensus : desk.consensus.slice(0, CONSENSUS_ROWS)}
          rowKey={(c) => c.symbol}
          empty="No share is held by more than one account right now."
          columns={[
            {
              header: "Stock",
              cell: (c) => (
                <span className="grid">
                  <PaperStockLink symbol={c.symbol} name={c.name} />
                  {c.name ? (
                    <span className="max-w-56 truncate text-xs text-muted-foreground">
                      {c.name}
                    </span>
                  ) : null}
                </span>
              ),
            },
            {
              header: "Sector",
              className: "text-xs text-muted-foreground",
              cell: (c) => c.sector ?? "—",
            },
            { header: "Last", align: "right", cell: (c) => c.price.toFixed(2) },
            {
              header: "Held by",
              cell: (c) => (
                <span className="flex flex-wrap gap-1.5">
                  {c.accounts.map((k) => (
                    <span
                      key={k}
                      className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs whitespace-nowrap"
                    >
                      <span
                        className={cn("h-2 w-2 rounded-full", accountColor(k).swatch)}
                        aria-hidden
                      />
                      {names[k] ?? k}
                    </span>
                  ))}
                </span>
              ),
            },
            {
              header: "Avg P&L",
              align: "right",
              cell: (c) => <Pct value={c.average_pnl_pct} />,
            },
          ]}
        />
        {desk.consensus.length > CONSENSUS_ROWS ? (
          <button
            type="button"
            className="w-fit text-sm font-medium underline"
            onClick={() => setShowAll((v) => !v)}
          >
            {showAll ? "Show fewer" : `Show all ${desk.consensus.length}`}
          </button>
        ) : null}
      </Section>

      <p className="text-xs text-muted-foreground">
        {desk.method} Paper trading only: no orders are sent anywhere. Past results, paper or real,
        do not promise future ones.
      </p>
    </div>
  );
}

function bestBy(rows: DeskRow[], f: (r: DeskRow) => number | null): DeskRow | undefined {
  return rows.filter((r) => f(r) !== null).sort((a, b) => (f(b) as number) - (f(a) as number))[0];
}

function insight(a: DeskRow): string {
  const gap = a.return.excess_pct;
  const side = gap >= 0 ? "is ahead of" : "is behind";
  const pts = `${Math.abs(gap).toFixed(2)} pts`;
  const trades = a.trades.closed
    ? `${a.trades.hit_rate_pct?.toFixed(0)}% of ${a.trades.closed} closed trades won`
    : "no trade closed yet";
  const caveat =
    a.readiness.level === "too_early"
      ? "Too early to judge."
      : a.readiness.level === "early"
        ? "An early read."
        : "A meaningful record.";
  return `${side} the market by ${pts} after ${a.sessions} session${a.sessions === 1 ? "" : "s"} (${a.return.total_pct >= 0 ? "+" : ""}${a.return.total_pct.toFixed(2)}% itself); ${trades}. ${caveat}`;
}
