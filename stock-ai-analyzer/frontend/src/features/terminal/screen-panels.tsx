"use client";

import { Download, Plus, Save, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { cn } from "@/lib/utils";

import { useDeleteScreen, useSaveScreen, useSavedScreens, useScreenUniverse } from "./api";
import { crore, num, pct, tone } from "./format";
import { Note, type PickSymbol } from "./monitor-panels";
import {
  FIELDS,
  PEER_METRICS,
  PRESETS,
  applyScreen,
  fieldDef,
  peerStats,
  toCsv,
  type Filter,
  type ScreenRow,
  type Sort,
} from "./screen";

const MAX_ROWS = 200;

/** Fundamentals older than this are flagged, as on DES. */
const STALE_DAYS = 100;

const input =
  "rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-zinc-200 focus:border-amber-500 focus:outline-none";
const button =
  "inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-0.5 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40";

type Column = {
  key: keyof ScreenRow & string;
  label: string;
  render: (r: ScreenRow) => string;
  tone?: boolean;
};

const COLUMNS: Column[] = [
  { key: "close", label: "Last", render: (r) => num(r.close) },
  { key: "change_pct", label: "1D", render: (r) => pct(r.change_pct), tone: true },
  { key: "return_3m_pct", label: "3M", render: (r) => pct(r.return_3m_pct), tone: true },
  { key: "market_cap", label: "Cap", render: (r) => crore(r.market_cap) },
  { key: "pe_ratio", label: "P/E", render: (r) => num(r.pe_ratio) },
  { key: "pbv", label: "P/BV", render: (r) => num(r.pbv) },
  {
    key: "dividend_yield_pct",
    label: "Yield",
    render: (r) => (r.dividend_yield_pct === null ? "—" : `${r.dividend_yield_pct.toFixed(1)}%`),
  },
  { key: "rsi14", label: "RSI", render: (r) => (r.rsi14 === null ? "—" : r.rsi14.toFixed(0)) },
  { key: "vs_sma200_pct", label: "vs 200d", render: (r) => pct(r.vs_sma200_pct), tone: true },
  {
    key: "range_52w_pct",
    label: "52w pos",
    render: (r) => (r.range_52w_pct === null ? "—" : `${r.range_52w_pct.toFixed(0)}%`),
  },
  {
    key: "decision",
    label: "Scan",
    render: (r) => (r.decision ? `${r.decision.toUpperCase()} ${r.setup_score ?? ""}` : "—"),
  },
  {
    key: "quant_pct",
    label: "Quant",
    render: (r) => (r.quant_pct === null ? "—" : r.quant_pct.toFixed(0)),
  },
];

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

// --------------------------------------------------------------------------------------- EQS

export function ScreenerPanel({ args, onPick }: { args?: string | null; onPick: PickSymbol }) {
  const universe = useScreenUniverse();
  const saved = useSavedScreens();
  const save = useSaveScreen();
  const remove = useDeleteScreen();

  const [filters, setFilters] = useState<Filter[]>(PRESETS[0].filters);
  const [sort, setSort] = useState<Sort | null>(PRESETS[0].sort);
  const [name, setName] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const applied = useRef<string | null>(null);

  // `EQS <name>` opens that saved screen (or preset) once the list has loaded.
  useEffect(() => {
    const wanted = (args ?? "").trim().toLowerCase();
    if (wanted === "" || applied.current === wanted || !saved.data) return;
    applied.current = wanted;
    const found =
      saved.data.find((s) => s.name.toLowerCase() === wanted) ??
      PRESETS.find((p) => p.name.toLowerCase() === wanted);
    /* eslint-disable react-hooks/set-state-in-effect -- applying a command, once per name */
    if (found) {
      setFilters(found.filters);
      setSort(found.sort);
      setName("id" in found ? found.name : "");
      setNote(null);
    } else {
      setNote(`No saved screen called "${args?.trim()}".`);
    }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [args, saved.data]);

  const sectors = useMemo(
    () =>
      [
        ...new Set(
          (universe.data?.rows ?? []).map((r) => r.sector).filter((s): s is string => !!s),
        ),
      ].sort(),
    [universe.data],
  );
  const results = useMemo(
    () => applyScreen(universe.data?.rows ?? [], filters, sort),
    [universe.data, filters, sort],
  );

  if (universe.isPending) return <Note>Loading the market…</Note>;
  if (universe.error) return <Note bad>{universe.error.message}</Note>;
  const data = universe.data;

  function setFilter(i: number, next: Filter) {
    setFilters((all) => all.map((f, j) => (j === i ? next : f)));
  }

  function changeField(i: number, field: string) {
    const def = fieldDef(field);
    if (!def) return;
    setFilter(i, {
      field,
      op: def.kind === "number" ? "gte" : "eq",
      value:
        def.kind === "number"
          ? 0
          : def.kind === "boolean"
            ? true
            : field === "sector"
              ? (sectors[0] ?? "")
              : "buy",
    });
  }

  function sortBy(key: string) {
    setSort((s) =>
      s?.field === key
        ? { field: key, dir: s.dir === "asc" ? "desc" : "asc" }
        : { field: key, dir: "desc" },
    );
  }

  async function onSave() {
    const trimmed = name.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/.test(trimmed)) {
      setNote(
        "Name it with letters, digits, spaces or dashes (up to 40), so EQS <name> can open it.",
      );
      return;
    }
    try {
      await save.mutateAsync({ name: trimmed, filters, sort });
      setNote(`Saved. Type EQS ${trimmed} to open it.`);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not save.");
    }
  }

  const current = saved.data?.find((s) => s.name.toLowerCase() === name.trim().toLowerCase());

  return (
    <div className="text-xs">
      <p className="border-b border-zinc-800/70 px-3 py-1 text-[11px] text-zinc-500">
        Prices as of {data.as_of} · scanner {data.scan_as_of ?? "not run"} · quant{" "}
        {data.quant_as_of ?? "not run"}
      </p>

      <div className="flex flex-wrap items-center gap-1.5 px-3 py-2">
        {PRESETS.map((preset) => (
          <button
            key={preset.name}
            type="button"
            title={preset.hint}
            className={button}
            onClick={() => {
              setFilters(preset.filters);
              setSort(preset.sort);
              setName("");
              setNote(null);
            }}
          >
            {preset.name}
          </button>
        ))}
        {saved.data && saved.data.length > 0 ? (
          <>
            <label htmlFor="eqs-saved" className="sr-only">
              Saved screens
            </label>
            <select
              id="eqs-saved"
              className={input}
              value=""
              onChange={(event) => {
                const screen = saved.data.find((s) => String(s.id) === event.target.value);
                if (!screen) return;
                setFilters(screen.filters);
                setSort(screen.sort);
                setName(screen.name);
                setNote(null);
              }}
            >
              <option value="">Saved screens…</option>
              {saved.data.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </>
        ) : null}
      </div>

      <ul className="space-y-1 px-3" aria-label="Filters">
        {filters.map((filter, i) => {
          const def = fieldDef(filter.field);
          return (
            <li key={i} className="flex flex-wrap items-center gap-1.5">
              <select
                aria-label="Field"
                className={input}
                value={filter.field}
                onChange={(event) => changeField(i, event.target.value)}
              >
                {(["Price", "Fundamentals", "Technicals", "Signals"] as const).map((group) => (
                  <optgroup key={group} label={group}>
                    {FIELDS.filter((f) => f.group === group).map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              {def?.kind === "number" ? (
                <>
                  <select
                    aria-label="Comparison"
                    className={input}
                    value={filter.op}
                    onChange={(event) =>
                      setFilter(i, { ...filter, op: event.target.value as Filter["op"] })
                    }
                  >
                    <option value="gte">at least</option>
                    <option value="lte">at most</option>
                  </select>
                  <input
                    aria-label="Value"
                    type="number"
                    step="any"
                    className={cn(input, "w-24 font-mono")}
                    value={typeof filter.value === "number" ? filter.value : 0}
                    onChange={(event) =>
                      setFilter(i, { ...filter, value: Number(event.target.value) })
                    }
                  />
                  {def.unit ? <span className="text-zinc-500">{def.unit}</span> : null}
                </>
              ) : def?.kind === "boolean" ? (
                <select
                  aria-label="Value"
                  className={input}
                  value={filter.value ? "yes" : "no"}
                  onChange={(event) =>
                    setFilter(i, { ...filter, value: event.target.value === "yes" })
                  }
                >
                  <option value="yes">yes</option>
                  <option value="no">no</option>
                </select>
              ) : (
                <select
                  aria-label="Value"
                  className={input}
                  value={String(filter.value)}
                  onChange={(event) => setFilter(i, { ...filter, value: event.target.value })}
                >
                  {(filter.field === "sector"
                    ? sectors
                    : filter.field === "bias"
                      ? ["bullish", "bearish", "neutral"]
                      : ["buy", "wait", "hold", "sell", "avoid"]
                  ).map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                aria-label="Remove filter"
                className="rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                onClick={() => setFilters((all) => all.filter((_, j) => j !== i))}
              >
                <X className="size-3.5" />
              </button>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center gap-1.5 px-3 py-2">
        <button
          type="button"
          className={button}
          disabled={filters.length >= 20}
          onClick={() =>
            setFilters((all) => [...all, { field: "return_1m_pct", op: "gte", value: 0 }])
          }
        >
          <Plus className="size-3.5" aria-hidden /> Filter
        </button>
        <label htmlFor="eqs-name" className="sr-only">
          Screen name
        </label>
        <input
          id="eqs-name"
          className={cn(input, "w-36")}
          placeholder="Name to save as"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <button
          type="button"
          className={button}
          disabled={save.isPending || name.trim() === ""}
          onClick={() => void onSave()}
        >
          <Save className="size-3.5" aria-hidden /> {current ? "Replace" : "Save"}
        </button>
        {current ? (
          <button
            type="button"
            className={button}
            disabled={remove.isPending}
            onClick={() => {
              remove.mutate(current.id);
              setName("");
              setNote(`Deleted "${current.name}".`);
            }}
          >
            <Trash2 className="size-3.5" aria-hidden /> Delete
          </button>
        ) : null}
        <button
          type="button"
          className={cn(button, "ml-auto")}
          disabled={results.length === 0}
          onClick={() => download(`screen-${data.as_of}.csv`, toCsv(results))}
        >
          <Download className="size-3.5" aria-hidden /> CSV
        </button>
      </div>
      {note ? <p className="px-3 pb-1 text-amber-300">{note}</p> : null}

      <p className="px-3 pb-1 text-zinc-400" aria-live="polite">
        {results.length} of {data.rows.length} shares match
        {results.length > MAX_ROWS ? `; showing the first ${MAX_ROWS}` : ""}. A share with no value
        for a filtered field does not match it.
      </p>
      <ResultsTable rows={results.slice(0, MAX_ROWS)} sort={sort} onSort={sortBy} onPick={onPick} />
    </div>
  );
}

function ResultsTable({
  rows,
  sort,
  onSort,
  onPick,
}: {
  rows: ScreenRow[];
  sort: Sort | null;
  onSort: (key: string) => void;
  onPick: PickSymbol;
}) {
  if (rows.length === 0) return <Note>No share passes every filter.</Note>;
  const arrow = (key: string) => (sort?.field === key ? (sort.dir === "asc" ? " ▲" : " ▼") : "");
  return (
    <div className="overflow-x-auto">
      <table className="w-full font-mono tabular-nums">
        <thead className="text-[11px] text-zinc-500">
          <tr className="border-b border-zinc-800">
            <th className="px-3 py-1 text-left font-normal">
              <button type="button" onClick={() => onSort("symbol")}>
                Symbol{arrow("symbol")}
              </button>
            </th>
            {COLUMNS.map((c) => (
              <th
                key={c.key}
                className="px-2 py-1 text-right font-normal"
                aria-sort={
                  sort?.field === c.key
                    ? sort.dir === "asc"
                      ? "ascending"
                      : "descending"
                    : undefined
                }
              >
                <button
                  type="button"
                  className={cn(sort?.field === c.key && "text-amber-300")}
                  onClick={() => onSort(c.key)}
                >
                  {c.label}
                  {arrow(c.key)}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.symbol} className="border-b border-zinc-900 hover:bg-zinc-900">
              <td className="px-3 py-0.5">
                <button
                  type="button"
                  className="text-amber-200"
                  title={`${r.name} · ${r.sector ?? "no sector"}`}
                  onClick={() => onPick(r.symbol)}
                >
                  {r.symbol}
                </button>
              </td>
              {COLUMNS.map((c) => {
                const value = r[c.key];
                return (
                  <td
                    key={c.key}
                    className={cn(
                      "px-2 py-0.5 text-right",
                      c.tone ? tone(typeof value === "number" ? value : null) : "text-zinc-300",
                    )}
                  >
                    {c.render(r)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------------------- RV

function stale(asOf: string | null, today: string): boolean {
  if (!asOf) return true;
  return (Date.parse(today) - Date.parse(asOf)) / 86_400_000 > STALE_DAYS;
}

function zText(z: number | null): string {
  return z === null ? "" : `${z > 0 ? "+" : ""}${z.toFixed(1)}σ`;
}

export function RelativeValuePanel({
  symbol,
  onPick,
}: {
  symbol: string | null;
  onPick: PickSymbol;
}) {
  const universe = useScreenUniverse();
  if (!symbol) return <Note>Type e.g. NABIL RV.</Note>;
  if (universe.isPending) return <Note>Loading the market…</Note>;
  if (universe.error) return <Note bad>{universe.error.message}</Note>;

  const data = universe.data;
  const me = data.rows.find((r) => r.symbol === symbol);
  if (!me) return <Note bad>{symbol} is not among the current ordinary shares.</Note>;
  if (!me.sector)
    return <Note>{symbol} has no sector on record, so it has no peers to compare with.</Note>;

  const peers = data.rows
    .filter((r) => r.sector === me.sector)
    .sort((a, b) => (b.market_cap ?? 0) - (a.market_cap ?? 0));
  const stats = Object.fromEntries(
    PEER_METRICS.map((m) => [m.key, peerStats(peers, m.key)]),
  ) as Record<(typeof PEER_METRICS)[number]["key"], ReturnType<typeof peerStats>>;

  const reading = PEER_METRICS.filter((m) => m.cheapIsLow !== null)
    .map((m) => {
      const z = stats[m.key].z[symbol];
      if (z === null || z === undefined || Math.abs(z) < 0.5) return null;
      const cheap = m.cheapIsLow ? z < 0 : z > 0;
      return `${m.label} ${cheap ? "cheaper" : "dearer"} than the sector (${zText(z)})`;
    })
    .filter(Boolean);

  return (
    <div className="space-y-2 text-xs">
      <p className="border-b border-zinc-800/70 px-3 py-1 text-[11px] text-zinc-500">
        {me.sector} · {peers.length} shares · prices as of {data.as_of}
      </p>
      <p className="px-3 text-zinc-300">
        {reading.length > 0
          ? `${symbol}: ${reading.join("; ")}.`
          : `${symbol} sits close to the sector on valuation.`}
        {me.pe_ratio !== null && me.pe_ratio <= 0 ? " It made a loss, so its P/E is left out." : ""}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full font-mono tabular-nums">
          <thead className="text-[11px] text-zinc-500">
            <tr className="border-b border-zinc-800">
              <th className="px-3 py-1 text-left font-normal">Share</th>
              {PEER_METRICS.map((m) => (
                <th key={m.key} className="px-2 py-1 text-right font-normal" colSpan={2}>
                  {m.label}
                </th>
              ))}
              <th className="px-2 py-1 pr-3 text-right font-normal">Data</th>
            </tr>
            <tr className="border-b border-zinc-800 text-zinc-400">
              <td className="px-3 py-0.5 font-sans">Sector median</td>
              {PEER_METRICS.map((m) => (
                <td
                  key={m.key}
                  className="px-2 py-0.5 text-right"
                  colSpan={2}
                  title={`${stats[m.key].n} shares with a value`}
                >
                  {stats[m.key].median === null
                    ? "—"
                    : m.key === "return_3m_pct"
                      ? pct(stats[m.key].median)
                      : m.key === "dividend_yield_pct"
                        ? `${(stats[m.key].median as number).toFixed(1)}%`
                        : num(stats[m.key].median)}
                  <span className="text-zinc-600"> n{stats[m.key].n}</span>
                </td>
              ))}
              <td />
            </tr>
          </thead>
          <tbody>
            {peers.map((p) => (
              <tr
                key={p.symbol}
                className={cn(
                  "border-b border-zinc-900",
                  p.symbol === symbol ? "bg-amber-500/10" : "hover:bg-zinc-900",
                )}
              >
                <td className="px-3 py-0.5">
                  <button
                    type="button"
                    className="text-amber-200"
                    title={p.name}
                    onClick={() => onPick(p.symbol)}
                  >
                    {p.symbol}
                  </button>
                </td>
                {PEER_METRICS.map((m) => {
                  const value = p[m.key];
                  const z = stats[m.key].z[p.symbol] ?? null;
                  return [
                    <td
                      key={`${m.key}-v`}
                      className={cn(
                        "px-2 py-0.5 text-right",
                        m.key === "return_3m_pct" ? tone(value) : "text-zinc-200",
                      )}
                    >
                      {value === null
                        ? "—"
                        : m.key === "return_3m_pct"
                          ? pct(value)
                          : m.key === "dividend_yield_pct"
                            ? `${value.toFixed(1)}%`
                            : m.key === "pe_ratio" && value <= 0
                              ? "loss"
                              : num(value)}
                    </td>,
                    <td
                      key={`${m.key}-z`}
                      className="py-0.5 pr-2 text-right text-[11px] text-zinc-500"
                    >
                      {zText(z)}
                    </td>,
                  ];
                })}
                <td className="px-2 py-0.5 pr-3 text-right text-[11px]">
                  {stale(p.fundamentals_as_of, data.as_of) ? (
                    <span className="text-amber-400">stale</span>
                  ) : (
                    <span className="text-zinc-600">{p.fundamentals_as_of?.slice(5)}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="px-3 pb-2 text-[11px] text-zinc-600">
        σ is how many standard deviations a share sits from the sector&apos;s average, shown with at
        least {5} peers. P/E and P/BV low, or yield high, reads as cheaper. Cheap is not the same as
        a buy: a share is often cheap for a reason.
      </p>
    </div>
  );
}
