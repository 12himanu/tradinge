"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PaperAccountView } from "@/features/paper/account-view";
import { formatDate } from "@/lib/format";

import { EXIT_LABEL } from "./alpha-position";
import { DivergingBars, LineChart, PALETTE, Sparkline, type ChartSeries } from "./charts";
import { signed, useAlphaReport } from "./queries";
import { DataTable, Pct, ReportState, Section, Stat } from "./report-ui";
import type { AlphaBatch, AlphaReportData, AlphaReportPosition } from "./types";

const NAV_SERIES: ChartSeries<"portfolio" | "benchmark">[] = [
  { key: "portfolio", label: "Alpha portfolio (daily, before costs)", ...PALETTE.blue },
  { key: "benchmark", label: "Every share, equal weight", ...PALETTE.market, dash: "4 3" },
];

const positionHref = (p: AlphaReportPosition) => `/reports/alpha/positions/${p.id}`;

export function AlphaReportView() {
  const query = useAlphaReport();
  if (!query.data) {
    return (
      <ReportState
        pending={query.isPending}
        error={query.error}
        empty
        emptyTitle="Not reviewed yet"
        emptyText="The alpha portfolio is reviewed every Friday evening. This report fills in after the first review."
      />
    );
  }
  return <AlphaReportBody report={query.data} />;
}

export function AlphaReportBody({ report }: { report: AlphaReportData }) {
  const last = report.daily[report.daily.length - 1];
  const portfolioPct = last ? last.portfolio - 100 : null;
  const marketPct = last ? last.benchmark - 100 : null;
  const winners = report.positions.filter((p) => p.return_pct > 0).length;
  const average =
    report.positions.length > 0
      ? report.positions.reduce((s, p) => s + p.return_pct, 0) / report.positions.length
      : null;
  const open = report.positions.filter((p) => p.closed_on === null);
  const closed = report.positions.filter((p) => p.closed_on !== null);

  return (
    <div className="grid grid-cols-1 gap-6">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Portfolio, marked daily"
          value={<Pct value={portfolioPct} />}
          hint={`since ${formatDate(report.started_on, "UTC")}, before costs`}
        />
        <Stat
          label="Whole market, same days"
          value={<Pct value={marketPct} />}
          hint="every share, equal weight"
        />
        <Stat
          label="Ahead of the market"
          value={
            <Pct
              value={portfolioPct !== null && marketPct !== null ? portfolioPct - marketPct : null}
            />
          }
          hint="percentage points"
        />
        <Stat
          label="Picks in profit"
          value={`${winners} of ${report.positions.length}`}
          hint={average !== null ? `average pick ${signed(average)}` : undefined}
        />
      </div>

      <Tabs defaultValue="overview">
        <TabsList className="max-w-full justify-start overflow-x-auto">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="positions">Every pick ({report.positions.length})</TabsTrigger>
          <TabsTrigger value="weeks">Weekly reviews ({report.weekly.length})</TabsTrigger>
          <TabsTrigger value="paper">Paper trading</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="grid grid-cols-1 gap-8 pt-4">
          <Section
            title="Portfolio against the market"
            blurb="Both start at 100 on the first review. The portfolio moves with the shares held each day; an empty slot counts as cash."
          >
            <LineChart
              label="Alpha portfolio value against the market"
              rows={report.daily}
              series={NAV_SERIES}
              baseline={100}
              format={(v) => v.toFixed(1)}
            />
          </Section>

          <div className="grid grid-cols-1 gap-8 xl:grid-cols-2">
            <Section
              title="Return of each pick since it was added"
              blurb="Click a stock for its full detail. Dashed: the whole market over the portfolio's life."
            >
              <DivergingBars
                label="Return since entry for every alpha pick"
                items={[...report.positions]
                  .sort((a, b) => b.return_pct - a.return_pct)
                  .map((p) => ({
                    key: String(p.id),
                    label: p.symbol,
                    value: p.return_pct,
                    href: positionHref(p),
                    note: `added ${formatDate(p.opened_on, "UTC")}`,
                  }))}
                reference={
                  marketPct !== null
                    ? { value: marketPct, label: "Whole market since start" }
                    : undefined
                }
              />
            </Section>

            <Section title="By sector" blurb="Average return of the picks from each sector.">
              <DivergingBars
                label="Average alpha pick return by sector"
                items={report.sectors
                  .filter((s) => s.average_pct !== null)
                  .map((s) => ({
                    key: s.sector,
                    label: s.sector.length > 18 ? `${s.sector.slice(0, 17)}…` : s.sector,
                    value: s.average_pct ?? 0,
                    note: `${s.positions} pick${s.positions === 1 ? "" : "s"}`,
                  }))}
              />
            </Section>
          </div>

          <Section
            title="Each week's additions"
            blurb="Every review that bought shares, as one batch: how that week's picks have done together since."
          >
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {report.batches.map((batch) => (
                <BatchCard
                  key={batch.opened_on}
                  batch={batch}
                  positions={report.positions.filter((p) => p.opened_on === batch.opened_on)}
                />
              ))}
            </div>
          </Section>
        </TabsContent>

        <TabsContent value="positions" className="grid grid-cols-1 gap-8 pt-4">
          <Section title="Held now" blurb="Click a row for the full detail of that position.">
            <PositionTable rows={open} />
          </Section>
          {closed.length > 0 ? (
            <Section title="Sold" blurb="Net is after NEPSE costs and tax.">
              <PositionTable rows={closed} closed />
            </Section>
          ) : null}
        </TabsContent>

        <TabsContent value="weeks" className="grid grid-cols-1 gap-4 pt-4">
          <Section
            title="Weekly reviews"
            blurb="The official after-cost record of each Friday review. Open one to see everything it decided and why."
          >
            <DataTable
              rows={[...report.weekly].reverse()}
              rowKey={(w) => w.date}
              columns={[
                {
                  header: "Review",
                  cell: (w) => (
                    <Link
                      href={`/reports/alpha/reviews/${w.date}`}
                      className="inline-flex items-center gap-1 font-medium whitespace-nowrap hover:underline"
                    >
                      {formatDate(w.date, "UTC")}
                      <ChevronRight className="size-3.5" aria-hidden />
                    </Link>
                  ),
                },
                { header: "NAV", align: "right", cell: (w) => w.nav.toFixed(2) },
                { header: "Market", align: "right", cell: (w) => w.benchmark_nav.toFixed(2) },
                {
                  header: "Ahead",
                  align: "right",
                  cell: (w) => <Pct value={w.nav - w.benchmark_nav} />,
                },
                { header: "Bought", align: "right", cell: (w) => w.entries },
                { header: "Sold", align: "right", cell: (w) => w.exits },
              ]}
            />
          </Section>
        </TabsContent>

        <TabsContent value="paper" className="pt-4">
          <PaperAccountView accountKey="alpha" embedded />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function BatchCard({ batch, positions }: { batch: AlphaBatch; positions: AlphaReportPosition[] }) {
  const sorted = [...positions].sort((a, b) => b.return_pct - a.return_pct);
  return (
    <article className="grid grid-cols-1 gap-3 rounded-lg border p-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <Link
          href={`/reports/alpha/reviews/${batch.opened_on}`}
          className="font-semibold hover:underline"
        >
          Added {formatDate(batch.opened_on, "UTC")}
        </Link>
        <span className="text-sm">
          Average <Pct value={batch.average_pct} />
        </span>
      </header>
      <p className="text-xs text-muted-foreground">
        {batch.up} of {batch.count} up · {batch.still_held} still held
      </p>
      <ul className="flex flex-wrap gap-1.5">
        {sorted.map((p) => (
          <li key={p.id}>
            <Link href={positionHref(p)}>
              <Badge variant="outline" className="gap-1.5 hover:bg-muted">
                <span className="font-semibold">{p.symbol}</span>
                <Pct value={p.return_pct} digits={1} />
              </Badge>
            </Link>
          </li>
        ))}
      </ul>
    </article>
  );
}

function PositionTable({
  rows,
  closed = false,
}: {
  rows: AlphaReportPosition[];
  closed?: boolean;
}) {
  return (
    <DataTable
      rows={rows}
      rowKey={(p) => String(p.id)}
      empty="None."
      columns={[
        {
          header: "Stock",
          cell: (p) => (
            <Link href={positionHref(p)} className="font-medium hover:underline">
              {p.symbol}
            </Link>
          ),
        },
        {
          header: "Path",
          cell: (p) => (
            <Sparkline
              values={p.path.map((pt) => pt.pct)}
              label={`${p.symbol} return since entry`}
            />
          ),
        },
        {
          header: "Added",
          cell: (p) => <span className="whitespace-nowrap">{formatDate(p.opened_on, "UTC")}</span>,
        },
        { header: "Rank", align: "right", cell: (p) => p.entry_rank ?? "—" },
        { header: "Bought", align: "right", cell: (p) => p.entry_price.toFixed(2) },
        { header: closed ? "Sold" : "Now", align: "right", cell: (p) => p.price.toFixed(2) },
        { header: "Return", align: "right", cell: (p) => <Pct value={p.return_pct} /> },
        ...(closed
          ? [
              {
                header: "Net",
                align: "right" as const,
                cell: (p: AlphaReportPosition) => <Pct value={p.net_return_pct} />,
              },
            ]
          : []),
        { header: "Best", align: "right", cell: (p) => <Pct value={p.best_pct} digits={1} /> },
        { header: "Worst", align: "right", cell: (p) => <Pct value={p.worst_pct} digits={1} /> },
        { header: "Sessions", align: "right", cell: (p) => p.sessions },
        closed
          ? {
              header: "Why it left",
              className: "min-w-56 text-xs text-muted-foreground",
              cell: (p) => EXIT_LABEL[p.exit_code ?? ""] ?? p.exit_code,
            }
          : {
              header: "Stop",
              align: "right",
              cell: (p) => (p.trail_price ?? p.stop_price)?.toFixed(2) ?? "—",
            },
        {
          header: "",
          cell: (p) => (
            <Link
              href={positionHref(p)}
              className="text-muted-foreground hover:text-foreground"
              aria-label={`Details for ${p.symbol}`}
            >
              <ChevronRight className="size-4" aria-hidden />
            </Link>
          ),
        },
      ]}
    />
  );
}
