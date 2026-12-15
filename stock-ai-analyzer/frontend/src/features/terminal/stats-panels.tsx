"use client";

import { useState, type ReactNode } from "react";

import { Heatmap, Legend, LineChart, type ChartSeries } from "@/features/reports/charts";
import { cn } from "@/lib/utils";

import {
  useMarketMonitor,
  useTerminalStats,
  type SeriesStats,
  type StatsQuery,
  type TerminalStats,
} from "./api";
import { num, pct, tone } from "./format";
import { Note, Segmented } from "./monitor-panels";

/** Shares COMP draws at once, besides NEPSE. */
export const MAX_COMPARE = 6;

/**
 * Line colours for up to 12 series. Literal class names, so Tailwind generates them; the index
 * always gets the neutral grey.
 */
const COLORS = [
  { stroke: "stroke-[#f59e0b]", fill: "fill-[#f59e0b]", swatch: "bg-[#f59e0b]" },
  { stroke: "stroke-[#38bdf8]", fill: "fill-[#38bdf8]", swatch: "bg-[#38bdf8]" },
  { stroke: "stroke-[#34d399]", fill: "fill-[#34d399]", swatch: "bg-[#34d399]" },
  { stroke: "stroke-[#f472b6]", fill: "fill-[#f472b6]", swatch: "bg-[#f472b6]" },
  { stroke: "stroke-[#a78bfa]", fill: "fill-[#a78bfa]", swatch: "bg-[#a78bfa]" },
  { stroke: "stroke-[#fb7185]", fill: "fill-[#fb7185]", swatch: "bg-[#fb7185]" },
  { stroke: "stroke-[#facc15]", fill: "fill-[#facc15]", swatch: "bg-[#facc15]" },
  { stroke: "stroke-[#2dd4bf]", fill: "fill-[#2dd4bf]", swatch: "bg-[#2dd4bf]" },
] as const;
const INDEX_COLOR = { stroke: "stroke-zinc-400", fill: "fill-zinc-400", swatch: "bg-zinc-400" };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Read a command's extra words as share symbols. */
export function argSymbols(args: string | null | undefined): string[] {
  return (args ?? "")
    .toUpperCase()
    .split(/[\s,]+/)
    .filter((s) => /^[A-Z0-9][A-Z0-9.&-]{0,19}$/.test(s));
}

/**
 * `CORR` takes a list of shares or a sector. A sector is matched loosely against the market's
 * sector names ("BANKS" → "Commercial Banks"); anything else is read as symbols.
 */
export function corrQuery(
  symbol: string | null,
  args: string | null | undefined,
  sectors: string[],
  symbolSector: string | null,
): StatsQuery | null {
  const text = (args ?? "").trim().toLowerCase();
  if (text !== "") {
    const exact = sectors.find((s) => s.toLowerCase() === text);
    const loose = sectors.filter((s) => s.toLowerCase().includes(text));
    const sector = exact ?? (loose.length === 1 ? loose[0] : undefined);
    if (sector) return { sector };
    const symbols = [...(symbol ? [symbol] : []), ...argSymbols(args)];
    return symbols.length > 0 ? { symbols: [...new Set(symbols)] } : null;
  }
  if (symbolSector) return { sector: symbolSector };
  return null;
}

// ------------------------------------------------------------------------------------ shared

const UNADJUSTED =
  "Share prices are not adjusted for bonus shares, rights or dividends, so a share that issued " +
  "bonuses shows lower long-run returns and deeper drawdowns than its holders actually had. The " +
  "NEPSE index is not affected.";

function WithStats({
  query,
  children,
}: {
  query: StatsQuery | null;
  children: (data: TerminalStats) => ReactNode;
}) {
  const stats = useTerminalStats(query);
  if (query === null) return null;
  if (stats.isPending) return <Note>Working out the statistics…</Note>;
  if (stats.error) return <Note bad>{stats.error.message}</Note>;
  const { data, meta } = stats.data;
  return (
    <div className="text-xs">
      <p className="border-b border-zinc-800/70 px-3 py-1 text-[11px] text-zinc-500">
        Daily closes, as of {data.as_of}
        {data.benchmark ? ` · benchmark ${data.benchmark}` : " · no index stored, so no beta"}
        {meta.unknown.length > 0 ? (
          <span className="text-amber-400"> · not found: {meta.unknown.join(", ")}</span>
        ) : null}
      </p>
      {children(data)}
      <p className="px-3 pb-2 text-[11px] text-zinc-600">{UNADJUSTED}</p>
    </div>
  );
}

function seriesStyles(data: TerminalStats): ChartSeries<string>[] {
  let n = 0;
  return data.series.map((s) => ({
    key: s.key,
    label: s.key,
    ...(s.key === data.benchmark ? INDEX_COLOR : COLORS[n++ % COLORS.length]),
  }));
}

function returnOf(s: SeriesStats, label: string): number | null {
  return s.returns.find((r) => r.label === label)?.return_pct ?? null;
}

const th = "px-2 py-1 text-right font-normal";
const td = "px-2 py-0.5 text-right";

// -------------------------------------------------------------------------------------- COMP

export function ComparePanel({ symbol, args }: { symbol: string | null; args?: string | null }) {
  const symbols = [...new Set([...(symbol ? [symbol] : []), ...argSymbols(args)])].slice(
    0,
    MAX_COMPARE,
  );
  if (symbols.length === 0) {
    return <Note>Type e.g. NABIL COMP NICA SCB to compare up to six shares with NEPSE.</Note>;
  }
  return (
    <WithStats query={{ symbols }}>
      {(data) => {
        const styles = seriesStyles(data);
        const rows = data.compare.map((p) => ({ date: p.date, ...p.values }));
        return (
          <div className="space-y-2 p-3">
            <Legend series={styles} />
            <LineChart
              rows={rows as Array<{ date: string } & Record<string, number | null>>}
              series={styles}
              label={`Rebased to 100 on ${data.compare[0]?.date ?? "the first common session"}, last ${data.compare.length} common sessions`}
              baseline={100}
              format={(v) => v.toFixed(0)}
              height={240}
            />
            <div className="overflow-x-auto">
              <table className="w-full font-mono tabular-nums">
                <thead className="text-[11px] text-zinc-500">
                  <tr className="border-b border-zinc-800">
                    <th className="px-2 py-1 text-left font-normal">Series</th>
                    <th className={th}>Last</th>
                    <th className={th}>1M</th>
                    <th className={th}>3M</th>
                    <th className={th}>1Y</th>
                    <th className={th}>Vol/yr</th>
                    <th className={th}>Beta</th>
                    <th className={th}>Max fall</th>
                  </tr>
                </thead>
                <tbody>
                  {data.series.map((s) => (
                    <tr key={s.key} className="border-b border-zinc-900">
                      <td className="px-2 py-0.5 text-amber-200" title={s.label}>
                        {s.key}
                      </td>
                      <td className={cn(td, "text-zinc-100")}>{num(s.last_close)}</td>
                      {["1M", "3M", "1Y"].map((p) => (
                        <td key={p} className={cn(td, tone(returnOf(s, p)))}>
                          {pct(returnOf(s, p))}
                        </td>
                      ))}
                      <td className={cn(td, "text-zinc-300")}>
                        {s.annual_volatility_pct === null
                          ? "—"
                          : `${s.annual_volatility_pct.toFixed(1)}%`}
                      </td>
                      <td className={cn(td, "text-zinc-300")}>
                        {s.beta === null ? "—" : s.beta.toFixed(2)}
                      </td>
                      <td className={cn(td, "text-rose-400")}>
                        {s.drawdown ? pct(s.drawdown.max_pct) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      }}
    </WithStats>
  );
}

// -------------------------------------------------------------------------------------- CORR

const CORR_WINDOWS = [
  { key: "60", label: "60 sessions" },
  { key: "120", label: "120" },
  { key: "250", label: "250" },
] as const;

export function CorrelationPanel({
  symbol,
  args,
}: {
  symbol: string | null;
  args?: string | null;
}) {
  const [windowKey, setWindowKey] = useState<(typeof CORR_WINDOWS)[number]["key"]>("120");
  const monitor = useMarketMonitor();
  const sectors = monitor.data?.sectors.map((s) => s.sector) ?? [];
  const symbolSector = monitor.data?.shares.find((s) => s.symbol === symbol)?.sector ?? null;
  const base = corrQuery(symbol, args, sectors, symbolSector);

  if (base === null) {
    if (monitor.isPending && (args ?? "").trim() === "") return <Note>Looking up the sector…</Note>;
    return (
      <Note>
        Type CORR NABIL NICA SCB for a list, or CORR HYDRO (or any word only one sector name has)
        for a sector&apos;s largest shares.
      </Note>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 px-3 pt-2 text-xs">
        <span className="text-zinc-500">
          {base.sector ? `Sector: ${base.sector} (largest shares)` : "Your list"}
        </span>
        <Segmented
          options={[...CORR_WINDOWS]}
          value={windowKey}
          onChange={setWindowKey}
          label="Correlation window"
        />
      </div>
      <WithStats query={{ ...base, window: Number(windowKey) }}>
        {(data) => (
          <div className="space-y-2 p-3">
            <Heatmap
              labels={data.correlation.keys}
              values={data.correlation.matrix}
              label={`Correlation of daily returns over the last ${data.correlation.sessions} common sessions`}
            />
            <p className="text-[11px] text-zinc-500">
              {data.correlation.sessions} common daily returns. Near 1: they move together, so
              holding both adds little spread. Near 0: unrelated. Cells are blank under 20 common
              sessions.
            </p>
          </div>
        )}
      </WithStats>
    </div>
  );
}

// --------------------------------------------------------------------------------------- HRA

export function ReturnsPanel({ symbol }: { symbol: string | null }) {
  if (!symbol) return <Note>Type e.g. NABIL HRA.</Note>;
  return (
    <WithStats query={{ symbols: [symbol] }}>
      {(data) => {
        const share = data.series.find((s) => s.key === symbol) ?? data.series[0];
        const index = data.series.find((s) => s.key === data.benchmark && s.key !== share.key);
        const years = share.years.slice(-10).reverse();
        const indexYears = new Map(index?.years.map((y) => [y.year, y]) ?? []);
        return (
          <div className="space-y-3 p-3">
            <div className="overflow-x-auto">
              <table className="w-full font-mono tabular-nums">
                <thead className="text-[11px] text-zinc-500">
                  <tr className="border-b border-zinc-800">
                    <th className="px-2 py-1 text-left font-normal">Return</th>
                    {share.returns.map((r) => (
                      <th key={r.label} className={th}>
                        {r.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[share, ...(index ? [index] : [])].map((s) => (
                    <tr key={s.key} className="border-b border-zinc-900">
                      <td className="px-2 py-0.5 text-amber-200">{s.key}</td>
                      {s.returns.map((r) => (
                        <td
                          key={r.label}
                          className={cn(td, tone(r.return_pct))}
                          title={`${r.sessions} sessions`}
                        >
                          {pct(r.return_pct)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <dl className="grid grid-cols-2 gap-2 font-mono tabular-nums sm:grid-cols-4">
              <Stat
                label="Volatility / year"
                value={
                  share.annual_volatility_pct === null
                    ? "—"
                    : `${share.annual_volatility_pct.toFixed(1)}%`
                }
                sub={`${share.sessions_per_year.toFixed(0)} sessions a year`}
              />
              <Stat
                label="Worst fall"
                value={share.drawdown ? pct(share.drawdown.max_pct) : "—"}
                sub={
                  share.drawdown
                    ? `${share.drawdown.peak} → ${share.drawdown.trough}${share.drawdown.recovered ? `, back by ${share.drawdown.recovered}` : ", not yet recovered"}`
                    : "no fall"
                }
              />
              <Stat
                label="History"
                value={`${share.sessions}`}
                sub={`sessions since ${share.first_date}`}
              />
              <Stat
                label="Beta vs NEPSE"
                value={share.beta === null ? "—" : share.beta.toFixed(2)}
                sub={`${share.benchmark_sessions} common sessions`}
              />
            </dl>

            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              <div>
                <p className="mb-1 text-[11px] uppercase tracking-wider text-zinc-500">
                  Calendar years
                </p>
                <table className="w-full font-mono tabular-nums">
                  <thead className="text-[11px] text-zinc-500">
                    <tr className="border-b border-zinc-800">
                      <th className="px-2 py-1 text-left font-normal">Year</th>
                      <th className={th}>{share.key}</th>
                      <th className={th}>{index?.key ?? ""}</th>
                      <th className={th}>Ahead</th>
                    </tr>
                  </thead>
                  <tbody>
                    {years.map((y) => {
                      const iy = indexYears.get(y.year);
                      const ahead = iy ? y.return_pct - iy.return_pct : null;
                      return (
                        <tr key={y.year} className="border-b border-zinc-900">
                          <td className="px-2 py-0.5 text-zinc-300">
                            {y.year}
                            {y.partial ? <span className="text-zinc-600"> part</span> : null}
                          </td>
                          <td className={cn(td, tone(y.return_pct))}>{pct(y.return_pct)}</td>
                          <td className={cn(td, tone(iy?.return_pct))}>{pct(iy?.return_pct)}</td>
                          <td className={cn(td, tone(ahead))}>
                            {ahead === null ? "—" : pct(ahead)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <Seasonality share={share} />
            </div>
          </div>
        );
      }}
    </WithStats>
  );
}

function Seasonality({ share }: { share: SeriesStats }) {
  return (
    <div>
      <p className="mb-1 text-[11px] uppercase tracking-wider text-zinc-500">
        Seasonality (month-end to month-end)
      </p>
      <div className="grid grid-cols-4 gap-1 sm:grid-cols-6">
        {share.seasonality.map((m) => (
          <div
            key={m.month}
            className="rounded border border-zinc-800 bg-zinc-900/60 px-1.5 py-1 font-mono tabular-nums"
            title={
              m.average_pct === null
                ? `${m.years} complete months: too few to read`
                : `Median ${pct(m.median_pct)} over ${m.years} years`
            }
          >
            <p className="font-sans text-[11px] text-zinc-500">{MONTHS[m.month - 1]}</p>
            <p className={tone(m.average_pct)}>{pct(m.average_pct)}</p>
            <p className="text-[11px] text-zinc-500">
              {m.up_pct === null ? `n ${m.years}` : `${m.up_pct.toFixed(0)}% up · ${m.years}y`}
            </p>
          </div>
        ))}
      </div>
      <p className="mt-1 text-[11px] text-zinc-600">
        Average move in each calendar month, how often it rose, and over how many years. A pattern
        over a dozen years is still a small sample; treat it as background.
      </p>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded border border-zinc-800 bg-zinc-900/60 px-2 py-1.5">
      <dt className="font-sans text-[11px] text-zinc-500">{label}</dt>
      <dd className="text-lg text-zinc-100">{value}</dd>
      <dd className="font-sans text-[11px] text-zinc-600">{sub}</dd>
    </div>
  );
}

// -------------------------------------------------------------------------------------- BETA

export function BetaPanel({ symbol }: { symbol: string | null }) {
  if (!symbol) return <Note>Type e.g. NABIL BETA.</Note>;
  return (
    <WithStats query={{ symbols: [symbol] }}>
      {(data) => {
        const share = data.series.find((s) => s.key === symbol) ?? data.series[0];
        if (!data.benchmark)
          return <Note>No NEPSE index stored, so there is nothing to measure beta against.</Note>;
        return (
          <div className="space-y-3 p-3">
            <dl className="grid grid-cols-3 gap-2 font-mono tabular-nums">
              <Stat
                label="Beta"
                value={share.beta === null ? "—" : share.beta.toFixed(2)}
                sub="last year of common sessions"
              />
              <Stat
                label="Correlation"
                value={share.correlation === null ? "—" : share.correlation.toFixed(2)}
                sub="with NEPSE's daily moves"
              />
              <Stat
                label="Sample"
                value={String(share.benchmark_sessions)}
                sub="common daily returns"
              />
            </dl>
            <p className="text-zinc-400">
              {share.beta === null
                ? "Fewer than 20 common sessions with the index: too few for a beta."
                : `When NEPSE moves 1%, ${share.key} has typically moved ${share.beta.toFixed(2)}% the same way. ` +
                  (share.correlation !== null && share.correlation < 0.4
                    ? "The correlation is low, so most of its moves are its own, and the beta is a loose guide."
                    : "")}
            </p>
            <LineChart
              rows={share.rolling_beta.map((p) => ({ date: p.date, beta: p.value }))}
              series={[{ key: "beta", label: "Rolling beta", ...COLORS[0] }]}
              label="Beta over rolling 60-session windows"
              baseline={1}
              format={(v) => v.toFixed(2)}
              height={180}
            />
          </div>
        );
      }}
    </WithStats>
  );
}
