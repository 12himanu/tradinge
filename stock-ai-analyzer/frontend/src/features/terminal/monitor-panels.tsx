"use client";

import { useMemo, useState, type ReactNode } from "react";

import { LineChart, PALETTE } from "@/features/reports/charts";
import { cn } from "@/lib/utils";

import { useMarketMonitor, type MarketMonitor, type MonitorShare } from "./api";
import { crore, heat, int, num, pct, tone } from "./format";
import { squarify } from "./treemap";

/** Lets a panel push a share into its link group (click a row in MOST, a box in IMAP). */
export type PickSymbol = (symbol: string) => void;

type Window = "1d" | "1w" | "1m" | "3m";

const WINDOWS: Array<{ key: Window; label: string; field: keyof MonitorShare; span: number }> = [
  { key: "1d", label: "1D", field: "change_pct", span: 5 },
  { key: "1w", label: "1W", field: "return_1w_pct", span: 10 },
  { key: "1m", label: "1M", field: "return_1m_pct", span: 20 },
  { key: "3m", label: "3M", field: "return_3m_pct", span: 30 },
];

// ------------------------------------------------------------------------------------ shared

export function Note({ children, bad = false }: { children: ReactNode; bad?: boolean }) {
  return <p className={cn("p-3 text-xs", bad ? "text-rose-400" : "text-zinc-500")}>{children}</p>;
}

/** Loads the shared monitor reading and draws the panel under an "as of" line. */
function WithMonitor({ children }: { children: (data: MarketMonitor) => ReactNode }) {
  const monitor = useMarketMonitor();
  if (monitor.isPending) return <Note>Reading the market…</Note>;
  if (monitor.error) return <Note bad>{monitor.error.message}</Note>;
  const data = monitor.data;
  return (
    <div className="text-xs">
      <p className="border-b border-zinc-800/70 px-3 py-1 text-[11px] text-zinc-500">
        End of day, as of {data.as_of} · {data.breadth.shares} ordinary shares
        {data.skipped_partial ? ` · ${data.skipped_partial} is still syncing and is left out` : ""}
      </p>
      {children(data)}
    </div>
  );
}

export function Segmented<K extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: Array<{ key: K; label: string }>;
  value: K;
  onChange: (key: K) => void;
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex overflow-hidden rounded border border-zinc-700"
    >
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          aria-pressed={option.key === value}
          onClick={() => onChange(option.key)}
          className={cn(
            "px-2 py-0.5",
            option.key === value
              ? "bg-amber-500/20 text-amber-200"
              : "text-zinc-400 hover:bg-zinc-800",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function SectorSelect({
  sectors,
  value,
  onChange,
  id,
}: {
  sectors: string[];
  value: string;
  onChange: (value: string) => void;
  id: string;
}) {
  return (
    <>
      <label htmlFor={id} className="sr-only">
        Sector
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="max-w-48 rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-zinc-200"
      >
        <option value="">All sectors</option>
        {sectors.map((sector) => (
          <option key={sector} value={sector}>
            {sector}
          </option>
        ))}
      </select>
    </>
  );
}

// -------------------------------------------------------------------------------------- MOST

type MostView = "gainers" | "losers" | "turnover" | "surge";

const MOST_VIEWS: Array<{ key: MostView; label: string }> = [
  { key: "gainers", label: "Gainers" },
  { key: "losers", label: "Losers" },
  { key: "turnover", label: "Turnover" },
  { key: "surge", label: "Vol surge" },
];

const MOST_ROWS = 25;

/** The share list for one MOST tab; exported for its test. */
export function mostRows(shares: MonitorShare[], view: MostView, sector: string): MonitorShare[] {
  const pool = shares.filter(
    (s) => s.traded && !s.suspect && (sector === "" || s.sector === sector),
  );
  const by = (key: (s: MonitorShare) => number | null, dir: 1 | -1) =>
    pool
      .filter((s) => key(s) !== null)
      .sort((a, b) => dir * ((key(b) as number) - (key(a) as number)))
      .slice(0, MOST_ROWS);
  switch (view) {
    case "gainers":
      return by((s) => s.change_pct, 1).filter((s) => (s.change_pct ?? 0) > 0);
    case "losers":
      return by((s) => s.change_pct, -1).filter((s) => (s.change_pct ?? 0) < 0);
    case "turnover":
      return by((s) => s.turnover, 1);
    case "surge":
      return by((s) => s.volume_ratio, 1);
  }
}

export function MostPanel({ onPick }: { onPick: PickSymbol }) {
  const [view, setView] = useState<MostView>("gainers");
  const [sector, setSector] = useState("");
  return (
    <WithMonitor>
      {(data) => {
        const rows = mostRows(data.shares, view, sector);
        const suspect = data.shares.filter((s) => s.suspect).length;
        return (
          <div>
            <div className="flex flex-wrap items-center gap-2 px-3 py-2">
              <Segmented options={MOST_VIEWS} value={view} onChange={setView} label="Movers list" />
              <SectorSelect
                id="most-sector"
                sectors={data.sectors.map((s) => s.sector)}
                value={sector}
                onChange={setSector}
              />
            </div>
            <ShareTable rows={rows} onPick={onPick} highlight={view} />
            <p className="px-3 py-2 text-[11px] text-zinc-600">
              Turnover is close × volume (the bars carry no traded amount). Volume surge is the
              session&apos;s volume against its 20-session median.
              {suspect > 0
                ? ` ${suspect} share(s) with a move of 50% or more are left out as likely corporate actions.`
                : ""}
            </p>
          </div>
        );
      }}
    </WithMonitor>
  );
}

function ShareTable({
  rows,
  onPick,
  highlight,
}: {
  rows: MonitorShare[];
  onPick: PickSymbol;
  highlight: MostView;
}) {
  if (rows.length === 0) return <Note>No shares in this list today.</Note>;
  const th = "px-2 py-1 text-right font-normal";
  return (
    <table className="w-full font-mono tabular-nums">
      <thead className="text-[11px] text-zinc-500">
        <tr className="border-b border-zinc-800">
          <th className="px-3 py-1 text-left font-normal">Symbol</th>
          <th className={th}>Last</th>
          <th
            className={cn(
              th,
              (highlight === "gainers" || highlight === "losers") && "text-amber-300",
            )}
          >
            Chg
          </th>
          <th className={cn(th, "hidden sm:table-cell")}>Volume</th>
          <th className={cn(th, highlight === "turnover" && "text-amber-300")}>≈ Turnover</th>
          <th className={cn(th, "pr-3", highlight === "surge" && "text-amber-300")}>Vol ×</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((s) => (
          <tr
            key={s.symbol}
            onClick={() => onPick(s.symbol)}
            className="cursor-pointer border-b border-zinc-900 hover:bg-zinc-900"
            title={`${s.name} · ${s.sector ?? "no sector"} — click to load in linked panels`}
          >
            <td className="px-3 py-0.5 text-amber-200">
              <button
                type="button"
                className="text-left"
                onClick={(event) => {
                  event.stopPropagation();
                  onPick(s.symbol);
                }}
              >
                {s.symbol}
              </button>
            </td>
            <td className="px-2 py-0.5 text-right text-zinc-100">{num(s.close)}</td>
            <td className={cn("px-2 py-0.5 text-right", tone(s.change_pct))}>
              {pct(s.change_pct)}
            </td>
            <td className="hidden px-2 py-0.5 text-right text-zinc-300 sm:table-cell">
              {int(s.volume)}
            </td>
            <td className="px-2 py-0.5 text-right text-zinc-300">{crore(s.turnover)}</td>
            <td className="px-2 py-0.5 pr-3 text-right text-zinc-300">
              {s.volume_ratio === null ? "—" : `${s.volume_ratio.toFixed(1)}×`}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// -------------------------------------------------------------------------------------- IMAP

type SizeBy = "cap" | "turnover";

export function HeatmapPanel({ onPick }: { onPick: PickSymbol }) {
  const [windowKey, setWindowKey] = useState<Window>("1d");
  const [sizeBy, setSizeBy] = useState<SizeBy>("cap");
  return (
    <WithMonitor>
      {(data) => (
        <div>
          <div className="flex flex-wrap items-center gap-2 px-3 py-2">
            <Segmented
              options={WINDOWS}
              value={windowKey}
              onChange={setWindowKey}
              label="Return window"
            />
            <Segmented
              options={[
                { key: "cap", label: "Size: market cap" },
                { key: "turnover", label: "Size: turnover" },
              ]}
              value={sizeBy}
              onChange={setSizeBy}
              label="Box size"
            />
          </div>
          <Treemap data={data} windowKey={windowKey} sizeBy={sizeBy} onPick={onPick} />
          <p className="px-3 py-2 text-[11px] text-zinc-600">
            Colour saturates at ±{WINDOWS.find((w) => w.key === windowKey)?.span}%. Boxes are
            grouped by sector; click one to load the share in linked panels.
          </p>
        </div>
      )}
    </WithMonitor>
  );
}

const MAP_W = 1000;
const MAP_H = 560;

function Treemap({
  data,
  windowKey,
  sizeBy,
  onPick,
}: {
  data: MarketMonitor;
  windowKey: Window;
  sizeBy: SizeBy;
  onPick: PickSymbol;
}) {
  const win = WINDOWS.find((w) => w.key === windowKey) ?? WINDOWS[0];
  const layout = useMemo(() => {
    const size = (s: MonitorShare) => (sizeBy === "cap" ? (s.market_cap ?? 0) : s.turnover);
    const shares = data.shares.filter((s) => !s.suspect && size(s) > 0);
    const bySector = new Map<string, MonitorShare[]>();
    for (const share of shares) {
      const key = share.sector ?? "Other";
      bySector.set(key, [...(bySector.get(key) ?? []), share]);
    }
    const sectors = [...bySector.entries()].map(([sector, members]) => ({
      sector,
      members,
      total: members.reduce((sum, m) => sum + size(m), 0),
    }));
    return squarify(sectors, (s) => s.total, { x: 0, y: 0, w: MAP_W, h: MAP_H }).map((box) => ({
      ...box,
      children: squarify(box.item.members, size, {
        x: box.x + 1,
        y: box.y + 14,
        w: Math.max(0, box.w - 2),
        h: Math.max(0, box.h - 15),
      }),
    }));
  }, [data.shares, sizeBy]);

  if (layout.length === 0)
    return <Note>No sizes to draw: market caps or turnover are missing.</Note>;

  return (
    <svg
      viewBox={`0 0 ${MAP_W} ${MAP_H}`}
      className="h-auto w-full"
      role="img"
      aria-label={`Market heatmap, ${win.label} returns, sized by ${sizeBy === "cap" ? "market cap" : "turnover"}`}
    >
      {layout.map((sector) => (
        <g key={sector.item.sector}>
          <rect
            x={sector.x}
            y={sector.y}
            width={sector.w}
            height={sector.h}
            fill="rgb(9 9 11)"
            stroke="rgb(24 24 27)"
          />
          {sector.w > 60 ? (
            <text x={sector.x + 4} y={sector.y + 11} className="fill-zinc-400" fontSize={10}>
              {sector.item.sector.length * 6 > sector.w
                ? `${sector.item.sector.slice(0, Math.floor(sector.w / 6) - 1)}…`
                : sector.item.sector}
            </text>
          ) : null}
          {sector.children.map((box) => {
            const value = box.item[win.field] as number | null;
            const big = box.w > 44 && box.h > 26;
            return (
              <g
                key={box.item.symbol}
                onClick={() => onPick(box.item.symbol)}
                className="cursor-pointer"
              >
                <rect
                  x={box.x}
                  y={box.y}
                  width={Math.max(0, box.w - 1)}
                  height={Math.max(0, box.h - 1)}
                  fill={heat(value, win.span)}
                >
                  <title>
                    {`${box.item.symbol} · ${box.item.name}\n${win.label} ${pct(value)} · last ${num(box.item.close)}`}
                  </title>
                </rect>
                {big ? (
                  <text
                    x={box.x + box.w / 2}
                    y={box.y + box.h / 2}
                    textAnchor="middle"
                    className="pointer-events-none fill-zinc-50"
                    fontSize={Math.min(14, Math.max(9, box.w / 6))}
                  >
                    <tspan x={box.x + box.w / 2} dy="-0.2em">
                      {box.item.symbol}
                    </tspan>
                    <tspan
                      x={box.x + box.w / 2}
                      dy="1.2em"
                      fontSize={Math.min(12, Math.max(8, box.w / 7))}
                    >
                      {pct(value)}
                    </tspan>
                  </text>
                ) : null}
              </g>
            );
          })}
        </g>
      ))}
    </svg>
  );
}

// ------------------------------------------------------------------------------------- BRDTH

export function BreadthPanel() {
  return (
    <WithMonitor>
      {(data) => {
        const b = data.breadth;
        const traded = Math.max(1, b.advancers + b.decliners + b.unchanged);
        const history = data.breadth_history;
        return (
          <div className="space-y-3 p-3">
            <div>
              <div className="flex justify-between font-mono tabular-nums">
                <span className="text-emerald-400">▲ {b.advancers} up</span>
                <span className="text-zinc-500">{b.unchanged} unchanged</span>
                <span className="text-rose-400">{b.decliners} down ▼</span>
              </div>
              <div className="mt-1 flex h-2 overflow-hidden rounded bg-zinc-800" aria-hidden>
                <span
                  className="bg-emerald-500"
                  style={{ width: `${(b.advancers / traded) * 100}%` }}
                />
                <span
                  className="bg-zinc-600"
                  style={{ width: `${(b.unchanged / traded) * 100}%` }}
                />
                <span
                  className="bg-rose-500"
                  style={{ width: `${(b.decliners / traded) * 100}%` }}
                />
              </div>
              <p className="mt-1 text-[11px] text-zinc-500">
                Of {b.traded} shares that traded
                {data.index
                  ? `; NEPSE ${pct(data.index.return_1d_pct)} at ${num(data.index.close)}`
                  : ""}
                .
              </p>
            </div>

            <dl className="grid grid-cols-2 gap-2 font-mono tabular-nums sm:grid-cols-4">
              <Tile
                label="Above 50-day avg"
                value={b.above_sma50 ? `${b.above_sma50.pct.toFixed(0)}%` : "—"}
                sub={
                  b.above_sma50 ? `${b.above_sma50.count} of ${b.above_sma50.of}` : "too few bars"
                }
              />
              <Tile
                label="Above 200-day avg"
                value={b.above_sma200 ? `${b.above_sma200.pct.toFixed(0)}%` : "—"}
                sub={
                  b.above_sma200
                    ? `${b.above_sma200.count} of ${b.above_sma200.of}`
                    : "too few bars"
                }
              />
              <Tile
                label="New 52-week highs"
                value={String(b.new_highs)}
                sub="shares with a full year"
                good
              />
              <Tile
                label="New 52-week lows"
                value={String(b.new_lows)}
                sub="shares with a full year"
                bad
              />
            </dl>

            {history.length >= 2 ? (
              <>
                <LineChart
                  rows={history.map((h) => ({ date: h.date, ad: h.ad_line }))}
                  series={[{ key: "ad", label: "Advance/decline line", ...PALETTE.blue }]}
                  label={`Cumulative advancers minus decliners, last ${history.length} sessions`}
                  format={(v) => v.toFixed(0)}
                  baseline={0}
                  height={150}
                />
                <LineChart
                  rows={history.map((h) => ({ date: h.date, index: h.index_close }))}
                  series={[{ key: "index", label: "NEPSE index", ...PALETTE.market }]}
                  label="NEPSE index close over the same sessions"
                  format={(v) => v.toFixed(0)}
                  height={150}
                />
                <p className="text-[11px] text-zinc-600">
                  When the A/D line falls while the index holds up, fewer shares are carrying the
                  index: a narrow market. Averages are simple 50/200-session means of the close.
                </p>
              </>
            ) : (
              <Note>Not enough complete sessions yet for the A/D line.</Note>
            )}
          </div>
        );
      }}
    </WithMonitor>
  );
}

function Tile({
  label,
  value,
  sub,
  good,
  bad,
}: {
  label: string;
  value: string;
  sub: string;
  good?: boolean;
  bad?: boolean;
}) {
  return (
    <div className="rounded border border-zinc-800 bg-zinc-900/60 px-2 py-1.5">
      <dt className="font-sans text-[11px] text-zinc-500">{label}</dt>
      <dd
        className={cn(
          "text-lg",
          good ? "text-emerald-300" : bad ? "text-rose-300" : "text-zinc-100",
        )}
      >
        {value}
      </dd>
      <dd className="font-sans text-[11px] text-zinc-600">{sub}</dd>
    </div>
  );
}

// -------------------------------------------------------------------------------------- SECT

export function SectorPanel() {
  const [sortBy, setSortBy] = useState<Window>("1m");
  return (
    <WithMonitor>
      {(data) => {
        const totalCap = data.sectors.reduce((sum, s) => sum + s.market_cap, 0) || 1;
        const rows = [...data.sectors].sort(
          (a, b) => (b[`rs_${sortBy}_pct`] ?? -Infinity) - (a[`rs_${sortBy}_pct`] ?? -Infinity),
        );
        return (
          <div>
            <div className="flex flex-wrap items-center gap-2 px-3 py-2">
              <span className="text-zinc-500">Rank by strength vs NEPSE over</span>
              <Segmented
                options={WINDOWS}
                value={sortBy}
                onChange={setSortBy}
                label="Ranking window"
              />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full font-mono tabular-nums">
                <thead className="text-[11px] text-zinc-500">
                  <tr className="border-b border-zinc-800">
                    <th className="px-3 py-1 text-left font-normal">Sector</th>
                    <th className="px-2 py-1 text-right font-normal">Shares</th>
                    <th className="px-2 py-1 text-right font-normal">Cap %</th>
                    <th className="px-2 py-1 text-right font-normal">Up/Dn</th>
                    {WINDOWS.map((w) => (
                      <th
                        key={w.key}
                        className={cn(
                          "px-2 py-1 text-right font-normal",
                          w.key === sortBy && "text-amber-300",
                        )}
                      >
                        {w.label}
                      </th>
                    ))}
                    <th className="px-2 py-1 pr-3 text-right font-normal text-amber-300">
                      vs NEPSE
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.index ? (
                    <tr className="border-b border-zinc-800 text-zinc-400">
                      <td className="px-3 py-0.5 font-sans">NEPSE index</td>
                      <td colSpan={3} />
                      {WINDOWS.map((w) => (
                        <td
                          key={w.key}
                          className={cn(
                            "px-2 py-0.5 text-right",
                            tone(data.index?.[`return_${w.key}_pct`]),
                          )}
                        >
                          {pct(data.index?.[`return_${w.key}_pct`])}
                        </td>
                      ))}
                      <td />
                    </tr>
                  ) : null}
                  {rows.map((s) => (
                    <tr key={s.sector} className="border-b border-zinc-900">
                      <td
                        className="max-w-48 truncate px-3 py-0.5 font-sans text-zinc-200"
                        title={s.sector}
                      >
                        {s.sector}
                      </td>
                      <td className="px-2 py-0.5 text-right text-zinc-400">{s.shares}</td>
                      <td className="px-2 py-0.5 text-right text-zinc-400">
                        {((s.market_cap / totalCap) * 100).toFixed(1)}
                      </td>
                      <td className="px-2 py-0.5 text-right">
                        <span className="text-emerald-400">{s.advancers}</span>
                        <span className="text-zinc-600">/</span>
                        <span className="text-rose-400">{s.decliners}</span>
                      </td>
                      {WINDOWS.map((w) => (
                        <td
                          key={w.key}
                          className={cn("px-2 py-0.5 text-right", tone(s[`return_${w.key}_pct`]))}
                        >
                          {pct(s[`return_${w.key}_pct`])}
                        </td>
                      ))}
                      <td
                        className={cn("px-2 py-0.5 pr-3 text-right", tone(s[`rs_${sortBy}_pct`]))}
                      >
                        {pct(s[`rs_${sortBy}_pct`])}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="px-3 py-2 text-[11px] text-zinc-600">
              Sector returns are weighted by today&apos;s market caps (merolagani). &ldquo;vs
              NEPSE&rdquo; is the sector&apos;s return minus the index&apos;s over the ranking
              window, in percentage points.
            </p>
          </div>
        );
      }}
    </WithMonitor>
  );
}
