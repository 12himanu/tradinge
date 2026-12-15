"use client";

import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { DECISION_LABEL, DECISION_TONE } from "@/features/analysis/display";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { DecisionAction } from "@/lib/api/types";

import { ColumnsChart, DivergingBars, PALETTE, type ChartSeries } from "./charts";
import { signed, useHotlistReport } from "./queries";
import { DataTable, Pct, ReportState, Section, SessionPicker, Stat, SymbolLink } from "./report-ui";
import type { HotlistPick, HotlistReport, PlanOutcome } from "./types";

const ORDER: DecisionAction[] = ["buy", "hold", "sell", "wait", "avoid"];

const EXPECT: Record<DecisionAction, string> = {
  buy: "Should rise",
  hold: "Should keep rising",
  sell: "Should fall",
  wait: "No call on direction",
  avoid: "Should lag",
};

type HistoryKey = "buy" | "wait" | "avoid" | "market";

const HISTORY_SERIES: ChartSeries<HistoryKey>[] = [
  { key: "buy", label: "Buy picks", ...PALETTE.blue },
  { key: "wait", label: "Wait picks", ...PALETTE.orange },
  { key: "avoid", label: "Avoid picks", ...PALETTE.green },
  { key: "market", label: "Whole market (median)", ...PALETTE.market },
];

export function HotlistReportView() {
  const [on, setOn] = useState<string | null>(null);
  const query = useHotlistReport(on);
  const state = (
    <ReportState
      pending={query.isPending}
      error={query.error}
      empty={!query.data}
      emptyTitle="Nothing scanned yet"
      emptyText="Sync the market data; the scan runs after it and the hotlist is graded the next session."
    />
  );
  if (!query.data) return state;
  return <HotlistReportBody report={query.data} onSession={setOn} />;
}

export function HotlistReportBody({
  report,
  onSession,
}: {
  report: HotlistReport;
  onSession: (date: string) => void;
}) {
  const { groups, market_next: market } = report;
  const buy = groups.buy.summary;
  const graded = report.history.filter((h) => h.buy.average_pct !== null);
  const buyBeat = graded.filter((h) => (h.buy.average_pct ?? 0) > h.market_pct).length;
  const pending = market === null || market.partial;

  return (
    <div className="grid grid-cols-1 gap-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Hotlist as it stood after the close of{" "}
          <strong className="text-foreground">{formatDate(report.session, "UTC")}</strong>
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
          label="Hotlist of"
          sessions={report.sessions.map((s) => ({
            date: s.date,
            note: s.partial ? `partial (${s.stocks})` : `${s.buys} buy`,
          }))}
        />
      </div>

      {pending ? (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          The session after this one is not fully synced yet, so most picks have no result. Pick an
          earlier session, or come back after this evening&apos;s sync.
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Buy picks, next session"
          value={<Pct value={buy.average_next_pct} />}
          hint={`${buy.up} up, ${buy.down} down of ${buy.graded} graded`}
        />
        <Stat
          label="Whole market, same session"
          value={<Pct value={market?.median_pct} />}
          hint={market ? `median of ${market.stocks} shares · ${market.up_pct}% rose` : "not yet"}
        />
        <Stat
          label="Buy picks to date"
          value={<Pct value={buy.average_to_date_pct} />}
          hint={report.last_bar ? `through ${formatDate(report.last_bar, "UTC")}` : undefined}
        />
        <Stat
          label="Buy beat the market"
          value={graded.length ? `${buyBeat} of ${graded.length}` : "—"}
          hint="sessions on the chart below"
        />
      </div>

      <Section
        title="Each group against the market"
        blurb="Average next-session move of each group's picks. The dashed line is the whole market's median move that session: a group that sits right of it beat the market."
      >
        <DivergingBars
          label="Average next-session move by hotlist group"
          items={ORDER.filter((d) => groups[d].summary.average_next_pct !== null).map((d) => ({
            key: d,
            label: `${DECISION_LABEL[d]} (${groups[d].summary.graded})`,
            value: groups[d].summary.average_next_pct ?? 0,
          }))}
          reference={market ? { value: market.median_pct, label: "Whole market" } : undefined}
        />
      </Section>

      <Section
        title="Session by session"
        blurb="Every graded session: how the day's picks moved on the next session. One good or bad day says little; look for a group that keeps landing above the grey bar."
      >
        <ColumnsChart
          label="Next-session move of hotlist groups by session"
          dateKey="session"
          series={HISTORY_SERIES}
          rows={report.history.map((h) => ({
            session: h.session,
            buy: h.buy.average_pct,
            wait: h.wait.average_pct,
            avoid: h.avoid.average_pct,
            market: h.market_pct,
          }))}
        />
      </Section>

      {ORDER.map((decision) => (
        <GroupTable
          key={decision}
          decision={decision}
          picks={groups[decision].picks}
          right={groups[decision].summary.right_pct}
        />
      ))}

      <p className="text-xs text-muted-foreground">
        Picks are the hotlist exactly as it was shown that day: up to {report.per_group} per group,
        viable plan first, then setup score. &ldquo;Next&rdquo; is the close of the following
        session against the hotlist price. A plan that touched its stop and target in the same
        session is counted as stopped, because a daily bar can&apos;t say which came first. Before
        costs.
      </p>
    </div>
  );
}

function GroupTable({
  decision,
  picks,
  right,
}: {
  decision: DecisionAction;
  picks: HotlistPick[];
  right: number | null;
}) {
  const showPlan = decision === "buy" || decision === "hold";
  return (
    <Section
      title={`${DECISION_LABEL[decision]} — what was given, what happened`}
      blurb={`${EXPECT[decision]}.${right !== null ? ` Went the expected way next session: ${right}%.` : ""}`}
      action={
        <Badge variant="outline" className={DECISION_TONE[decision]}>
          {picks.length} pick{picks.length === 1 ? "" : "s"}
        </Badge>
      }
    >
      <DataTable
        rows={picks}
        rowKey={(p) => p.symbol}
        empty="Nothing in this group that session."
        columns={[
          { header: "Stock", cell: (p) => <SymbolLink symbol={p.symbol} name={p.name} /> },
          { header: "Score", align: "right", cell: (p) => p.setup_score ?? "—" },
          { header: "Given at", align: "right", cell: (p) => p.price.toFixed(2) },
          {
            header: "Next close",
            align: "right",
            cell: (p) => (p.next ? p.next.close.toFixed(2) : "—"),
          },
          { header: "Next", align: "right", cell: (p) => <Pct value={p.next?.change_pct} /> },
          {
            header: "Day range",
            align: "right",
            cell: (p) =>
              p.next ? (
                <span className="text-xs whitespace-nowrap text-muted-foreground">
                  {signed(p.next.low_pct, 1)} … {signed(p.next.high_pct, 1)}
                </span>
              ) : (
                "—"
              ),
          },
          { header: "vs market", align: "right", cell: (p) => <Pct value={p.vs_market_pct} /> },
          { header: "To date", align: "right", cell: (p) => <Pct value={p.to_date?.change_pct} /> },
          ...(showPlan
            ? [{ header: "Plan", cell: (p: HotlistPick) => <PlanCell plan={p.plan} /> }]
            : []),
          {
            header: "Call",
            cell: (p) =>
              p.call_right === null ? (
                <span className="text-xs text-muted-foreground">—</span>
              ) : (
                <span
                  className={cn(
                    "text-xs font-medium whitespace-nowrap",
                    p.call_right
                      ? "text-emerald-700 dark:text-emerald-300"
                      : "text-rose-700 dark:text-rose-300",
                  )}
                >
                  {p.call_right ? "✓ Right" : "✗ Wrong"}
                </span>
              ),
          },
          {
            header: "Why it was listed",
            className: "min-w-72 max-w-md text-xs text-muted-foreground",
            cell: (p) => <span className="line-clamp-2">{p.rationale ?? "—"}</span>,
          },
        ]}
      />
    </Section>
  );
}

const PLAN_LABEL: Record<PlanOutcome["status"], string> = {
  not_triggered: "Entry not reached",
  open: "In the trade",
  stop: "Stopped out",
  target: "Target hit",
  time: "Time exit",
};

function PlanCell({ plan }: { plan: PlanOutcome | null }) {
  if (!plan) return <span className="text-xs text-muted-foreground">No viable plan</span>;
  return (
    <div className="grid text-xs whitespace-nowrap">
      <span
        className={cn(
          "font-medium",
          plan.status === "target" && "text-emerald-700 dark:text-emerald-300",
          plan.status === "stop" && "text-rose-700 dark:text-rose-300",
        )}
      >
        {PLAN_LABEL[plan.status]}
        {plan.r !== null ? ` · ${plan.r > 0 ? "+" : ""}${plan.r.toFixed(2)}R` : ""}
      </span>
      <span className="text-muted-foreground tabular-nums">
        in {plan.entry.toFixed(1)} · stop {plan.stop.toFixed(1)}
        {plan.target !== null ? ` · tgt ${plan.target.toFixed(1)}` : ""}
      </span>
    </div>
  );
}
