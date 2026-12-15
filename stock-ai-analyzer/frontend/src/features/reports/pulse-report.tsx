"use client";

import Link from "next/link";
import { useState } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

import { ColumnsChart, DivergingBars, LineChart, PALETTE, type ChartSeries } from "./charts";
import { usePulseReport } from "./queries";
import { DataTable, Pct, ReportState, Section, SessionPicker, Stat, SymbolLink } from "./report-ui";
import type { GradedList, PulseReportData, PulseSignal, SignalStatus } from "./types";

type HistoryKey = "aligned" | "gainers" | "signals" | "market";

const HISTORY_SERIES: ChartSeries<HistoryKey>[] = [
  { key: "aligned", label: "Rising on every horizon", ...PALETTE.blue },
  { key: "gainers", label: "Day's top gainers", ...PALETTE.orange },
  { key: "signals", label: "Quick-trend signals", ...PALETTE.green },
  { key: "market", label: "Whole market (median)", ...PALETTE.market },
];

const BREADTH_SERIES: ChartSeries<"breadth">[] = [
  { key: "breadth", label: "Shares that rose (%)", ...PALETTE.blue },
];

const STATUS: Record<SignalStatus, { label: string; tone?: string }> = {
  pending: { label: "Waiting for the next open" },
  not_triggered: { label: "Not entered" },
  gapped_below_stop: {
    label: "Opened below the stop: skipped",
    tone: "text-amber-700 dark:text-amber-300",
  },
  open: { label: "Running" },
  stop: { label: "Stopped out", tone: "text-rose-700 dark:text-rose-300" },
  target: { label: "Target hit", tone: "text-emerald-700 dark:text-emerald-300" },
  time: { label: "15-session exit" },
};

export function PulseReportView() {
  const [on, setOn] = useState<string | null>(null);
  const query = usePulseReport(on);
  if (!query.data) {
    return (
      <ReportState
        pending={query.isPending}
        error={query.error}
        empty
        emptyTitle="No pulse yet"
        emptyText="The pulse is built every evening after the sync. This report grades it once the next session is in."
      />
    );
  }
  return <PulseReportBody report={query.data} onSession={setOn} />;
}

export function PulseReportBody({
  report,
  onSession,
}: {
  report: PulseReportData;
  onSession: (date: string) => void;
}) {
  const market = report.market_next;
  const pending = market === null || market.partial;
  const sessionLabel = formatDate(report.session, "UTC");

  return (
    <div className="grid grid-cols-1 gap-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          The{" "}
          <Link href="/pulse" className="underline">
            What&apos;s working
          </Link>{" "}
          page as built after <strong className="text-foreground">{sessionLabel}</strong>
          {market ? (
            <>
              , graded on{" "}
              <strong className="text-foreground">{formatDate(market.date, "UTC")}</strong>
            </>
          ) : null}
          .
        </p>
        <SessionPicker
          value={report.session}
          onChange={onSession}
          label="Pulse of"
          sessions={report.sessions.map((s) => ({
            date: s.date,
            note: `${s.signals} signal${s.signals === 1 ? "" : "s"}`,
          }))}
        />
      </div>

      {pending ? (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          The next session is not fully synced yet, so results are missing or incomplete. Pick an
          earlier day, or come back after this evening&apos;s sync.
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Whole market, next session"
          value={<Pct value={market?.median_pct} />}
          hint={market ? `${market.up_pct}% of ${market.stocks} shares rose` : "not yet"}
        />
        <ListStat label="Rising on every horizon" list={report.aligned} />
        <ListStat label="Day's top gainers" list={report.gainers} />
        <Stat
          label="Quick-trend signals"
          value={report.signals.length}
          hint={
            report.signals.length
              ? `${report.signals.filter((s) => (s.next?.change_pct ?? 0) > 0).length} rose next session`
              : "none that day"
          }
        />
      </div>

      <Section
        title="Did what was working keep working?"
        blurb="For each day's pulse: the average next-session move of the shares it pointed at, against the whole market's median. Momentum that persists shows as coloured bars above the grey one."
      >
        <ColumnsChart
          label="Next-session move of pulse lists by day"
          dateKey="session"
          series={HISTORY_SERIES}
          rows={report.history
            .filter((h) => h.market_next_pct !== null)
            .map((h) => ({
              session: h.session,
              aligned: h.aligned.average_pct,
              gainers: h.gainers.average_pct,
              signals: h.signals.average_pct,
              market: h.market_next_pct,
            }))}
        />
      </Section>

      <Section
        title="Market breadth"
        blurb="Share of all ordinary shares that closed up on each pulse day."
      >
        <LineChart
          label="Market breadth by day"
          rows={report.history.map((h) => ({ date: h.session, breadth: h.breadth_pct }))}
          series={BREADTH_SERIES}
          baseline={50}
          format={(v) => `${v.toFixed(0)}%`}
          height={180}
        />
      </Section>

      <Section
        title={`What was working on ${sessionLabel}`}
        blurb="Sector median return over each horizon, as the pulse saw it."
      >
        <Tabs defaultValue={report.windows[0]?.key ?? "day"}>
          <TabsList className="max-w-full justify-start overflow-x-auto">
            {report.windows.map((w) => (
              <TabsTrigger key={w.key} value={w.key}>
                {w.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {report.windows.map((w) => (
            <TabsContent key={w.key} value={w.key} className="pt-3">
              <p className="mb-2 text-xs text-muted-foreground">
                Market: {w.market.breadth_pct}% of shares up, median{" "}
                <Pct value={w.market.median_return_pct} />
              </p>
              <DivergingBars
                label={`Sector median return, ${w.label}`}
                items={w.sectors.map((s) => ({
                  key: s.sector,
                  label: s.sector.length > 16 ? `${s.sector.slice(0, 15)}…` : s.sector,
                  value: s.median_return_pct,
                  note: `${s.advancers} of ${s.stocks} up`,
                }))}
                reference={{ value: w.market.median_return_pct, label: "Whole market" }}
              />
            </TabsContent>
          ))}
        </Tabs>
      </Section>

      {report.sectors_next.length > 0 && market ? (
        <Section
          title={`What happened on ${formatDate(market.date, "UTC")}`}
          blurb="Each sector's median move the next session. Compare with the leaders above: did yesterday's strong sectors carry on?"
        >
          <DivergingBars
            label="Sector median move on the next session"
            items={report.sectors_next.map((s) => ({
              key: s.sector,
              label: s.sector.length > 16 ? `${s.sector.slice(0, 15)}…` : s.sector,
              value: s.median_pct,
              note: `${s.stocks} shares`,
            }))}
            reference={{ value: market.median_pct, label: "Whole market" }}
          />
        </Section>
      ) : null}

      <Section
        title="Quick-trend signals: given, then what happened"
        blurb="Each signal bought at the next open, as the setup says, then followed to its stop, its target or the 15-session exit. R is the move in units of the risk taken."
      >
        <SignalTable rows={report.signals} />
      </Section>

      <GradedTable
        title="Rising on every horizon"
        blurb="Shares up over the day, week, month and quarter that day."
        list={report.aligned}
      />
      <GradedTable
        title="Day's top gainers"
        blurb="Did the biggest risers keep going?"
        list={report.gainers}
      />
      <GradedTable
        title="Day's top losers"
        blurb="Did the biggest fallers keep falling, or bounce?"
        list={report.losers}
      />

      <p className="text-xs text-muted-foreground">
        &ldquo;Next&rdquo; is the next session&apos;s close against the close the pulse saw. Before
        costs. A session that touched both the stop and the target counts as stopped. Past sessions
        are a record, not a forecast.
      </p>
    </div>
  );
}

function ListStat({ label, list }: { label: string; list: GradedList }) {
  const s = list.summary;
  return (
    <Stat
      label={`${label}, next session`}
      value={<Pct value={s.average_next_pct} />}
      hint={
        s.graded
          ? `${s.up} of ${s.graded} up · vs market ${s.vs_market_pct === null ? "—" : `${s.vs_market_pct > 0 ? "+" : ""}${s.vs_market_pct.toFixed(2)} pts`}`
          : "not graded yet"
      }
    />
  );
}

function SignalTable({ rows }: { rows: PulseSignal[] }) {
  return (
    <DataTable
      rows={rows}
      rowKey={(r) => r.symbol}
      empty="No quick-trend signal that day."
      columns={[
        { header: "Stock", cell: (r) => <SymbolLink symbol={r.symbol} name={r.name} /> },
        { header: "Signal close", align: "right", cell: (r) => r.reference_close.toFixed(2) },
        { header: "Bought at", align: "right", cell: (r) => r.entry?.toFixed(2) ?? "—" },
        { header: "Stop", align: "right", cell: (r) => r.stop.toFixed(2) },
        { header: "Target", align: "right", cell: (r) => r.target.toFixed(2) },
        { header: "Next", align: "right", cell: (r) => <Pct value={r.next?.change_pct} /> },
        { header: "To date", align: "right", cell: (r) => <Pct value={r.to_date?.change_pct} /> },
        {
          header: "R now",
          align: "right",
          cell: (r) => (r.r === null ? "—" : `${r.r > 0 ? "+" : ""}${r.r.toFixed(2)}R`),
        },
        {
          header: "Result",
          cell: (r) => (
            <span className={cn("text-xs font-medium", STATUS[r.status].tone)}>
              {STATUS[r.status].label}
              {r.exit_date ? ` · ${formatDate(r.exit_date, "UTC")}` : ""}
            </span>
          ),
        },
      ]}
    />
  );
}

function GradedTable({ title, blurb, list }: { title: string; blurb: string; list: GradedList }) {
  return (
    <Section title={title} blurb={blurb}>
      <DataTable
        rows={list.rows}
        rowKey={(r) => r.symbol}
        empty="None that day."
        columns={[
          { header: "Stock", cell: (r) => <SymbolLink symbol={r.symbol} name={r.name} /> },
          {
            header: "Sector",
            className: "text-xs text-muted-foreground",
            cell: (r) => r.sector ?? "—",
          },
          { header: "Close", align: "right", cell: (r) => r.close.toFixed(2) },
          { header: "That day", align: "right", cell: (r) => <Pct value={r.return_pct} /> },
          { header: "Next close", align: "right", cell: (r) => r.next?.close.toFixed(2) ?? "—" },
          { header: "Next", align: "right", cell: (r) => <Pct value={r.next?.change_pct} /> },
          { header: "To date", align: "right", cell: (r) => <Pct value={r.to_date?.change_pct} /> },
          {
            header: "Best / worst",
            align: "right",
            cell: (r) =>
              r.to_date ? (
                <span className="text-xs">
                  <Pct value={r.to_date.best_pct} digits={1} /> /{" "}
                  <Pct value={r.to_date.worst_pct} digits={1} />
                </span>
              ) : (
                "—"
              ),
          },
        ]}
      />
    </Section>
  );
}
