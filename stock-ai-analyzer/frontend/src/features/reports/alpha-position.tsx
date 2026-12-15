"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

import { CandleChart, DivergingBars, type RefLine } from "./charts";
import { useAlphaPosition } from "./queries";
import { DataTable, Pct, ReportState, Section, Stat } from "./report-ui";
import type { AlphaPositionDetail } from "./types";

export const EXIT_LABEL: Record<string, string> = {
  stop: "Stop −15%",
  trail: "Trailing stop",
  illiquid: "Stopped trading",
  decay: "Model lost interest",
  term: "Term ended",
  delisted: "Delisted",
};

const STATUS_LABEL: Record<string, string> = {
  new: "Bought",
  holding: "Held",
  renewed: "Term renewed",
  watch: "On watch",
  sold: "Sold",
};

export function AlphaPositionView({ id }: { id: string }) {
  const query = useAlphaPosition(id);
  if (!query.data) {
    return (
      <ReportState
        pending={query.isPending}
        error={query.error}
        empty
        emptyTitle="Position not found"
        emptyText={
          <>
            It may have been removed by a re-run review.{" "}
            <Link href="/reports/alpha" className="underline">
              Back to the alpha report
            </Link>
            .
          </>
        }
      />
    );
  }
  return <AlphaPositionBody detail={query.data} />;
}

export function AlphaPositionBody({ detail: d }: { detail: AlphaPositionDetail }) {
  const open = d.closed_on === null;
  const lastWeek = d.weeks[d.weeks.length - 1];
  const stop = lastWeek?.trail_price ?? lastWeek?.stop_price ?? null;

  const marks: RefLine[] = [
    { value: d.entry_price, label: `Entry ${d.entry_price.toFixed(1)}`, tone: "neutral" },
  ];
  if (open && stop !== null)
    marks.push({ value: stop, label: `Stop ${stop.toFixed(1)}`, tone: "bad" });
  if (d.exit_price !== null)
    marks.push({ value: d.exit_price, label: `Exit ${d.exit_price.toFixed(1)}`, tone: "good" });
  const events = [
    { date: d.opened_on, label: "Bought" },
    ...(d.closed_on ? [{ date: d.closed_on, label: "Sold" }] : []),
  ];

  return (
    <div className="grid grid-cols-1 gap-8">
      <div className="grid grid-cols-1 gap-3">
        <Link
          href="/reports/alpha"
          className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden /> Alpha report
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{d.symbol}</h1>
          <Badge variant="outline">{open ? "Held" : "Sold"}</Badge>
          {d.sector ? <span className="text-sm text-muted-foreground">{d.sector}</span> : null}
          <Link href={`/stocks/${d.symbol}`} className="ml-auto text-sm underline">
            Full stock page
          </Link>
        </div>
        {d.name ? <p className="text-muted-foreground">{d.name}</p> : null}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label={open ? "Return since entry" : "Return on the trade"}
          value={<Pct value={d.return_pct} />}
          hint={`${d.entry_price.toFixed(2)} → ${d.price.toFixed(2)}${d.net_return_pct !== null ? ` · net ${d.net_return_pct.toFixed(2)}%` : ""}`}
        />
        <Stat
          label="Best / worst while held"
          value={
            <span className="text-lg">
              <Pct value={d.best_pct} digits={1} /> / <Pct value={d.worst_pct} digits={1} />
            </span>
          }
          hint={`high ${d.high_since_entry.toFixed(2)} · low ${d.low_since_entry.toFixed(2)}`}
        />
        <Stat
          label="Held"
          value={`${d.sessions} sessions`}
          hint={`${formatDate(d.opened_on, "UTC")} → ${d.closed_on ? formatDate(d.closed_on, "UTC") : "now"}`}
        />
        {open ? (
          <Stat
            label="Stop that would take it out"
            value={stop !== null ? stop.toFixed(2) : "—"}
            hint={
              stop !== null
                ? `${((stop / d.price - 1) * 100).toFixed(1)}% below the last close`
                : "set at the next review"
            }
          />
        ) : (
          <Stat
            label="Since it was sold"
            value={<Pct value={d.after_exit?.change_pct} />}
            hint={
              d.after_exit
                ? `${d.after_exit.sessions} sessions to ${formatDate(d.after_exit.last_date, "UTC")}: ${d.after_exit.change_pct > 0 ? "selling cost upside" : "selling saved a fall"}`
                : "no sessions since"
            }
          />
        )}
      </div>

      <Section
        title="Price since a month before entry"
        blurb="Daily candles. The dashed lines are the entry price, the current stop and, once sold, the exit."
      >
        <CandleChart
          bars={d.bars}
          label={`${d.symbol} daily candles`}
          marks={marks}
          events={events}
        />
      </Section>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <Section title="Why it came in" blurb={d.entry_why ?? undefined}>
          <div className="grid min-w-0 grid-cols-1 gap-3 rounded-lg border p-4">
            <div className="flex flex-wrap gap-4 text-sm">
              <span>
                Rank <strong>{d.entry_rank ?? "—"}</strong>
              </span>
              <span>
                Percentile <strong>{d.entry_percentile ?? "—"}</strong>
              </span>
            </div>
            {d.entry_reasons.length ? (
              <>
                <p className="text-xs text-muted-foreground">
                  What lifted its score most (contribution to the model&apos;s ranking signal):
                </p>
                <DivergingBars
                  label={`Factors behind ${d.symbol}'s entry`}
                  items={d.entry_reasons.map((r) => ({
                    key: r.key,
                    label: r.title,
                    value: r.contribution,
                  }))}
                  format={(v) => `${v > 0 ? "+" : ""}${v.toFixed(3)}`}
                  minSpan={0}
                />
              </>
            ) : null}
          </div>
        </Section>

        <Section title={open ? "Exit rules watching it" : "Why it left"}>
          <div className="grid grid-cols-1 gap-2 rounded-lg border p-4 text-sm">
            {open ? (
              <ul className="grid list-disc gap-1 pl-5 text-muted-foreground">
                <li>Hard stop 15% below entry ({(d.entry_price * 0.85).toFixed(2)}).</li>
                <li>
                  Trailing stop 20% below the highest close since entry (
                  {(d.high_since_entry * 0.8).toFixed(2)} now).
                </li>
                <li>Leaves if the model ranks it below the 30th percentile after 4 weeks.</li>
                <li>Leaves at the end of its 13-week term unless still a top-20% pick.</li>
                <li>Leaves after 10 sessions without trading.</li>
              </ul>
            ) : (
              <>
                <p className="font-medium">{EXIT_LABEL[d.exit_code ?? ""] ?? d.exit_code}</p>
                <p className="text-muted-foreground">{d.exit_why}</p>
              </>
            )}
          </div>
        </Section>
      </div>

      <Section
        title="Every weekly review while held"
        blurb="What each Friday review said about this share."
      >
        <DataTable
          rows={d.weeks}
          rowKey={(w) => w.as_of}
          empty="No reviews yet."
          columns={[
            {
              header: "Review",
              cell: (w) => (
                <Link
                  href={`/reports/alpha/reviews/${w.as_of}`}
                  className="whitespace-nowrap hover:underline"
                >
                  {formatDate(w.as_of, "UTC")}
                </Link>
              ),
            },
            {
              header: "Status",
              cell: (w) => (
                <Badge
                  variant="outline"
                  className={cn(w.status === "sold" && "border-violet-600/40")}
                >
                  {STATUS_LABEL[w.status] ?? w.status}
                </Badge>
              ),
            },
            { header: "Price", align: "right", cell: (w) => w.price?.toFixed(2) ?? "—" },
            { header: "Return", align: "right", cell: (w) => <Pct value={w.return_pct} /> },
            { header: "Net", align: "right", cell: (w) => <Pct value={w.net_return_pct} /> },
            { header: "Percentile", align: "right", cell: (w) => w.percentile ?? "—" },
            {
              header: "Stop",
              align: "right",
              cell: (w) => (w.trail_price ?? w.stop_price)?.toFixed(2) ?? "—",
            },
            {
              header: "Note",
              className: "min-w-64 text-xs text-muted-foreground",
              cell: (w) => w.note ?? "—",
            },
          ]}
        />
      </Section>

      <Section title="Daily prices" blurb="Every session from a month before the entry.">
        <DataTable
          rows={[...d.bars].reverse()}
          rowKey={(b) => b.date}
          columns={[
            {
              header: "Date",
              cell: (b) => (
                <span className="whitespace-nowrap">
                  {formatDate(b.date, "UTC")}
                  {b.date === d.opened_on ? (
                    <Badge variant="outline" className="ml-2">
                      Bought
                    </Badge>
                  ) : null}
                  {b.date === d.closed_on ? (
                    <Badge variant="outline" className="ml-2">
                      Sold
                    </Badge>
                  ) : null}
                </span>
              ),
            },
            { header: "Open", align: "right", cell: (b) => b.open.toFixed(2) },
            { header: "High", align: "right", cell: (b) => b.high.toFixed(2) },
            { header: "Low", align: "right", cell: (b) => b.low.toFixed(2) },
            { header: "Close", align: "right", cell: (b) => b.close.toFixed(2) },
            {
              header: "vs entry",
              align: "right",
              cell: (b) =>
                b.date >= d.opened_on ? (
                  <Pct value={(b.close / d.entry_price - 1) * 100} />
                ) : (
                  <span className="text-muted-foreground">—</span>
                ),
            },
          ]}
        />
      </Section>
    </div>
  );
}
