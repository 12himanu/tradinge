"use client";

import { useState } from "react";

import { LineChart, PALETTE } from "@/features/reports/charts";
import { cn } from "@/lib/utils";

import {
  useBrokers,
  type BrokerAccumulation,
  type BrokerRow,
  type MarketBrokers,
  type StockBrokers,
} from "./api";
import { crore, int, num, tone } from "./format";
import { Note, Segmented, type PickSymbol } from "./monitor-panels";
import { PumpCheck } from "./pump-panels";

const WINDOWS = [
  { key: "1", label: "1 session" },
  { key: "5", label: "5" },
  { key: "20", label: "20" },
] as const;

type WindowKey = (typeof WINDOWS)[number]["key"];

/** Says plainly what broker data is and is not, on every view of it. */
function ContextOnly({ coverage }: { coverage: StockBrokers["coverage"] }) {
  return (
    <p className="border-b border-zinc-800/70 px-3 py-1 text-[11px] text-zinc-500">
      Floorsheet {coverage.first} → {coverage.latest}, {coverage.sessions} session
      {coverage.sessions === 1 ? "" : "s"}
      {coverage.partial ? ` (${coverage.partial} incomplete)` : ""} ·{" "}
      <span className="text-amber-400">context only</span>: tested 2026-12-01 on 7 months, top-buyer
      concentration showed no edge; 5-session net buying by the top buyers did, before costs and in
      one falling market, so nothing here is a buy signal.
    </p>
  );
}

function brokerLabel(b: { broker_no: number; name: string | null }): string {
  return b.name ? `${b.broker_no} · ${b.name}` : String(b.broker_no);
}

export function BrokerPanel({ symbol, onPick }: { symbol: string | null; onPick: PickSymbol }) {
  const [windowKey, setWindowKey] = useState<WindowKey>("5");
  const [market, setMarket] = useState(symbol === null);
  const showMarket = market || symbol === null;
  return (
    <div className="text-xs">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <Segmented
          options={[
            ...(symbol ? [{ key: "share" as const, label: symbol }] : []),
            { key: "market" as const, label: "Whole market" },
          ]}
          value={showMarket ? "market" : "share"}
          onChange={(key) => setMarket(key === "market")}
          label="Scope"
        />
        <Segmented
          options={[...WINDOWS]}
          value={windowKey}
          onChange={setWindowKey}
          label="Sessions"
        />
      </div>
      {showMarket ? (
        <MarketView window={Number(windowKey)} />
      ) : (
        <ShareView symbol={symbol as string} window={Number(windowKey)} onPick={onPick} />
      )}
    </div>
  );
}

function ShareView({ symbol, window }: { symbol: string; window: number; onPick: PickSymbol }) {
  const brokers = useBrokers<StockBrokers>(symbol, window);
  if (brokers.isPending) return <Note>Reading the floorsheet…</Note>;
  if (brokers.error) return <Note bad>{brokers.error.message}</Note>;
  const d = brokers.data;
  const range = d.sessions.length
    ? d.sessions[0] === d.sessions[1]
      ? d.sessions[0]
      : `${d.sessions[0]} → ${d.sessions[1]}`
    : "—";

  return (
    <div>
      <ContextOnly coverage={d.coverage} />
      <div className="space-y-3 p-3">
        <p className="text-zinc-300">
          {symbol}, {range}: {int(d.volume)} shares changed hands between {d.brokers_active}{" "}
          brokers. The top 5 buyers took{" "}
          <b className="text-zinc-100">{d.buy_concentration_pct?.toFixed(0) ?? "—"}%</b> of the
          buying; the top 5 sellers gave{" "}
          <b className="text-zinc-100">{d.sell_concentration_pct?.toFixed(0) ?? "—"}%</b> of the
          selling.
        </p>
        {d.session_count < window ? (
          <p className="text-amber-300">
            Only {d.session_count} session{d.session_count === 1 ? "" : "s"} imported so far; the
            backfill fills the rest.
          </p>
        ) : null}
        <PumpCheck symbol={symbol} />
        {d.accumulation ? <Accumulation a={d.accumulation} /> : null}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <BrokerTable title="Net buyers" rows={d.top_buyers} />
          <BrokerTable title="Net sellers" rows={d.top_sellers} />
        </div>
        {d.series.length >= 2 && d.leaders.length > 0 ? (
          <LineChart
            rows={d.series.map((s) => ({ date: s.session, net: s.leaders_cumulative }))}
            series={[{ key: "net", label: "Top buyers' running net", ...PALETTE.blue }]}
            label={`Running net shares of this window's top buyers (${d.leaders.join(", ")}), over the last ${d.series.length} imported sessions`}
            baseline={0}
            format={(v) => int(v)}
            height={170}
          />
        ) : null}
      </div>
    </div>
  );
}

const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}%`;

/**
 * The share's acc5 and its fifth of the market, next to what each fifth did in the P8-22 study.
 * Deliberately a measurement, not a call: one 7-month sample, gross of costs.
 */
export function Accumulation({ a }: { a: BrokerAccumulation }) {
  const r = a.research;
  const peers =
    a.group === "liquid" ? "the more liquid half of the market" : "all shares that traded";
  return (
    <section
      aria-label="Top-buyer accumulation"
      className="rounded border border-zinc-800 bg-zinc-900/40 p-2"
    >
      <p className="text-zinc-300">
        <span className="text-[11px] uppercase tracking-wider text-zinc-500">Accumulation</span>{" "}
        {a.sessions[0]} → {a.sessions[1]}: this window&rsquo;s top 5 net buyers took{" "}
        <b className="text-zinc-100">{a.acc5_pct.toFixed(1)}%</b> of the volume, rank {a.rank} of{" "}
        {a.of} among {peers}
        {a.quintile ? (
          <>
            {" "}
            (fifth <b className="text-zinc-100">{a.quintile}</b> of 5)
          </>
        ) : (
          " (too few peers to place in a fifth)"
        )}
        .
      </p>
      <div className="mt-2 flex flex-wrap items-end gap-1 font-mono tabular-nums">
        {r.quintiles_pct.map((v, i) => (
          <div
            key={i}
            className={cn(
              "min-w-16 rounded px-2 py-1 text-center",
              a.quintile === i + 1 ? "bg-blue-950 ring-1 ring-blue-500" : "bg-zinc-900",
            )}
          >
            <div className="text-[10px] text-zinc-500">
              Q{i + 1}
              {i === 0 ? " low" : i === 4 ? " high" : ""}
            </div>
            <div className={tone(v - r.baseline_pct)}>{signed(v)}</div>
          </div>
        ))}
        <div className="px-2 py-1 text-[11px] text-zinc-500">baseline {signed(r.baseline_pct)}</div>
      </div>
      <p className="mt-2 text-[11px] text-zinc-500">
        What each fifth did over the next {r.horizon_sessions} sessions in the study ({r.sample};
        tested {r.tested}): top minus bottom +{r.monthly_spread_pct.toFixed(2)}% a month, t{" "}
        {r.t.toFixed(1)}. Gross of costs (a round trip is about 1%), so even the top fifth lost
        money outright in that falling market; it only lost less. A filter to weigh, not a buy
        signal, until it holds through another kind of market.
      </p>
    </section>
  );
}

function BrokerTable({ title, rows }: { title: string; rows: BrokerRow[] }) {
  return (
    <div>
      <p className="mb-1 text-[11px] uppercase tracking-wider text-zinc-500">{title}</p>
      {rows.length === 0 ? (
        <p className="text-zinc-500">None.</p>
      ) : (
        <table className="w-full font-mono tabular-nums">
          <thead className="text-[11px] text-zinc-500">
            <tr className="border-b border-zinc-800">
              <th className="px-1 py-1 text-left font-normal">Broker</th>
              <th className="px-1 py-1 text-right font-normal">Net qty</th>
              <th className="px-1 py-1 text-right font-normal">Avg buy</th>
              <th className="px-1 py-1 text-right font-normal">Avg sell</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.broker_no} className="border-b border-zinc-900">
                <td
                  className="max-w-44 truncate px-1 py-0.5 font-sans text-zinc-200"
                  title={brokerLabel(b)}
                >
                  {brokerLabel(b)}
                </td>
                <td className={cn("px-1 py-0.5 text-right", tone(b.net_quantity))}>
                  {b.net_quantity > 0 ? "+" : ""}
                  {int(b.net_quantity)}
                </td>
                <td className="px-1 py-0.5 text-right text-zinc-300">{num(b.average_buy)}</td>
                <td className="px-1 py-0.5 text-right text-zinc-300">{num(b.average_sell)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function MarketView({ window }: { window: number }) {
  const brokers = useBrokers<MarketBrokers>(null, window);
  if (brokers.isPending) return <Note>Reading the floorsheet…</Note>;
  if (brokers.error) return <Note bad>{brokers.error.message}</Note>;
  const d = brokers.data;
  return (
    <div>
      <ContextOnly coverage={d.coverage} />
      <p className="px-3 pt-2 text-zinc-300">
        Market turnover {crore(d.turnover)} over {d.session_count} session
        {d.session_count === 1 ? "" : "s"}. Largest brokers by their share of it:
      </p>
      <div className="overflow-x-auto p-3">
        <table className="w-full font-mono tabular-nums">
          <thead className="text-[11px] text-zinc-500">
            <tr className="border-b border-zinc-800">
              <th className="px-2 py-1 text-left font-normal">Broker</th>
              <th className="px-2 py-1 text-right font-normal">Share</th>
              <th className="px-2 py-1 text-right font-normal">Bought</th>
              <th className="px-2 py-1 text-right font-normal">Sold</th>
              <th className="px-2 py-1 text-right font-normal">Net</th>
            </tr>
          </thead>
          <tbody>
            {d.brokers.map((b) => (
              <tr key={b.broker_no} className="border-b border-zinc-900">
                <td
                  className="max-w-56 truncate px-2 py-0.5 font-sans text-zinc-200"
                  title={brokerLabel(b)}
                >
                  {brokerLabel(b)}
                </td>
                <td className="px-2 py-0.5 text-right text-zinc-300">
                  {b.share_pct === null ? "—" : `${b.share_pct.toFixed(1)}%`}
                </td>
                <td className="px-2 py-0.5 text-right text-zinc-300">{crore(b.buy_amount)}</td>
                <td className="px-2 py-0.5 text-right text-zinc-300">{crore(b.sell_amount)}</td>
                <td className={cn("px-2 py-0.5 text-right", tone(b.net_amount))}>
                  {crore(b.net_amount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
