"use client";

import Link from "next/link";
import { useMemo, type ReactNode } from "react";

import {
  InteractivePriceChart,
  type Candle,
  type Overlay,
} from "@/components/charts/interactive-price-chart";
import { cn } from "@/lib/utils";

import { useDailyBars, useStockBySymbol, useStockDescription, type StockDescription } from "./api";
import { ema } from "./ema";
import { FUNCTIONS, findFunction, functionHref, type TerminalFunction } from "./functions";
import {
  BreadthPanel,
  HeatmapPanel,
  MostPanel,
  SectorPanel,
  type PickSymbol,
} from "./monitor-panels";
import { AlertsPanel, PortfolioPanel, WatchlistPanel } from "./book-panels";
import { BrokerPanel } from "./broker-panel";
import { GuidePanel } from "./guide-panel";
import { PreNewsPanel, PumpPanel } from "./pump-panels";
import type { ViewKey } from "./layout";
import { NewsPanel } from "./news-panel";
import { RelativeValuePanel, ScreenerPanel } from "./screen-panels";
import { BetaPanel, ComparePanel, CorrelationPanel, ReturnsPanel } from "./stats-panels";

// ------------------------------------------------------------------------------------ shared

const twoDp = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const whole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

function num(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : twoDp.format(value);
}

/** NPR in crore (1 Cr = 10M), the unit NEPSE traders read market caps in. */
function crore(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : `${twoDp.format(value / 1e7)} Cr`;
}

function pct(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function tone(value: number | null | undefined): string {
  if (value === null || value === undefined || value === 0) return "text-zinc-400";
  return value > 0 ? "text-emerald-400" : "text-rose-400";
}

export function PanelNote({
  children,
  tone: noteTone = "muted",
}: {
  children: ReactNode;
  tone?: "muted" | "bad";
}) {
  return (
    <p className={cn("p-3 text-xs", noteTone === "bad" ? "text-rose-400" : "text-zinc-500")}>
      {children}
    </p>
  );
}

/** Resolves the panel's symbol, and says so plainly when it can't. */
function WithStock({
  symbol,
  children,
}: {
  symbol: string | null;
  children: (stockId: number) => ReactNode;
}) {
  const stock = useStockBySymbol(symbol);
  if (symbol === null) return <PanelNote>Type a symbol in the command bar, e.g. NABIL.</PanelNote>;
  if (stock.isPending) return <PanelNote>Looking up {symbol}…</PanelNote>;
  if (stock.error?.status === 404)
    return <PanelNote tone="bad">No share called {symbol}.</PanelNote>;
  if (stock.error) return <PanelNote tone="bad">{stock.error.message}</PanelNote>;
  return <>{children(stock.data.id)}</>;
}

// --------------------------------------------------------------------------------------- DES

const FUNDAMENTAL_ROWS: Array<{
  key: string;
  label: string;
  format: (v: number | string | null) => string;
}> = [
  {
    key: "market_cap",
    label: "Market cap",
    format: (v) => crore(typeof v === "number" ? v : null),
  },
  {
    key: "shares_outstanding",
    label: "Shares outstanding",
    format: (v) => (typeof v === "number" ? whole.format(v) : "—"),
  },
  { key: "eps", label: "EPS", format: (v) => (typeof v === "number" ? num(v) : "—") },
  { key: "pe_ratio", label: "P/E", format: (v) => (typeof v === "number" ? num(v) : "—") },
  { key: "book_value", label: "Book value", format: (v) => (typeof v === "number" ? num(v) : "—") },
  { key: "pbv", label: "P/BV", format: (v) => (typeof v === "number" ? num(v) : "—") },
  {
    key: "cash_dividend_pct",
    label: "Cash dividend",
    format: (v) => (typeof v === "number" ? `${num(v)}%` : "—"),
  },
  {
    key: "bonus_dividend_pct",
    label: "Bonus shares",
    format: (v) => (typeof v === "number" ? `${num(v)}%` : "—"),
  },
  {
    key: "paidup_value",
    label: "Paid-up value",
    format: (v) => (typeof v === "number" ? num(v) : "—"),
  },
  {
    key: "thirty_day_average_volume",
    label: "30-day avg volume",
    format: (v) => (typeof v === "number" ? whole.format(v) : "—"),
  },
];

function DescriptionPanel({ symbol }: { symbol: string | null }) {
  return <WithStock symbol={symbol}>{(id) => <DescriptionBody stockId={id} />}</WithStock>;
}

function DescriptionBody({ stockId }: { stockId: number }) {
  const description = useStockDescription(stockId);
  if (description.isPending) return <PanelNote>Loading…</PanelNote>;
  if (description.error) return <PanelNote tone="bad">{description.error.message}</PanelNote>;
  return <DescriptionView data={description.data} />;
}

export function DescriptionView({ data }: { data: StockDescription }) {
  const { stock, quote, fundamentals } = data;
  // merolagani sends the quarter as a bare number ("1"); traders read it as Q1.
  const quarter = fundamentals.eps_quarter;
  const epsPeriod = [
    fundamentals.eps_fiscal_year,
    typeof quarter === "number" || (typeof quarter === "string" && /^\d$/.test(quarter))
      ? `Q${quarter}`
      : quarter,
  ]
    .filter(Boolean)
    .join(" ");
  const dividendYear =
    typeof fundamentals.dividend_fiscal_year === "string"
      ? fundamentals.dividend_fiscal_year
      : null;

  return (
    <div className="space-y-3 p-3 text-xs">
      <div>
        <p className="text-sm font-semibold text-amber-300">
          {stock.symbol} <span className="font-normal text-zinc-300">{stock.name}</span>
        </p>
        <p className="text-zinc-500">
          {stock.sector ?? "Sector unknown"} · {stock.instrument_type.replace("_", " ")}
        </p>
      </div>

      {quote ? (
        <div>
          <p className="font-mono text-lg tabular-nums text-zinc-100">
            {num(quote.close)}{" "}
            <span className={cn("text-sm", tone(quote.change))}>
              {quote.change !== null && quote.change > 0
                ? "▲"
                : quote.change !== null && quote.change < 0
                  ? "▼"
                  : ""}{" "}
              {num(quote.change)} ({pct(quote.change_pct)})
            </span>
          </p>
          <p className="text-zinc-500">End of day, as of {quote.as_of}</p>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 font-mono tabular-nums sm:grid-cols-4">
            <Cell label="Open" value={num(quote.open)} />
            <Cell label="High" value={num(quote.high)} />
            <Cell label="Low" value={num(quote.low)} />
            <Cell label="Volume" value={quote.volume === null ? "—" : whole.format(quote.volume)} />
          </dl>
          <RangeBar quote={quote} />
        </div>
      ) : (
        <PanelNote>No daily bars stored for {stock.symbol} yet.</PanelNote>
      )}

      <div>
        <p className="mb-1 text-[11px] uppercase tracking-wider text-zinc-500">
          Fundamentals{" "}
          {data.fundamentals_as_of
            ? `· merolagani, read ${data.fundamentals_as_of}`
            : "· not synced"}
          {data.fundamentals_stale && data.fundamentals_as_of ? (
            <span className="ml-1 text-amber-400">(stale)</span>
          ) : null}
        </p>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-1 font-mono tabular-nums sm:grid-cols-2">
          {FUNDAMENTAL_ROWS.map((row) => (
            <Cell
              key={row.key}
              label={
                row.key === "eps" && epsPeriod
                  ? `EPS (${epsPeriod})`
                  : row.key === "cash_dividend_pct" && dividendYear
                    ? `Cash dividend (${dividendYear})`
                    : row.label
              }
              value={row.format(fundamentals[row.key] ?? null)}
              inline
            />
          ))}
        </dl>
      </div>
    </div>
  );
}

function Cell({
  label,
  value,
  inline = false,
}: {
  label: string;
  value: string;
  inline?: boolean;
}) {
  return inline ? (
    <div className="flex justify-between gap-3 border-b border-zinc-800/70 py-0.5">
      <dt className="font-sans text-zinc-500">{label}</dt>
      <dd className="text-zinc-100">{value}</dd>
    </div>
  ) : (
    <div>
      <dt className="font-sans text-zinc-500">{label}</dt>
      <dd className="text-zinc-100">{value}</dd>
    </div>
  );
}

function RangeBar({ quote }: { quote: NonNullable<StockDescription["quote"]> }) {
  const position = quote.range_position_pct;
  const label =
    quote.range_sessions < 250 ? `${quote.range_sessions}-session range` : "52-week range";
  return (
    <div className="mt-2">
      <div className="flex justify-between font-mono tabular-nums text-zinc-400">
        <span>{num(quote.low_52w)}</span>
        <span className="font-sans text-zinc-500">
          {label}
          {position === null ? "" : ` · ${position.toFixed(0)}% of the way up`}
        </span>
        <span>{num(quote.high_52w)}</span>
      </div>
      <div className="relative mt-1 h-1.5 rounded bg-zinc-800" aria-hidden>
        {position === null ? null : (
          <span
            className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-400"
            style={{ left: `${Math.min(100, Math.max(0, position))}%` }}
          />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------- GP

function ChartPanel({ symbol }: { symbol: string | null }) {
  return (
    <WithStock symbol={symbol}>
      {(id) => <ChartBody stockId={id} symbol={symbol as string} />}
    </WithStock>
  );
}

function ChartBody({ stockId, symbol }: { stockId: number; symbol: string }) {
  const bars = useDailyBars(stockId);
  const { candles, overlays } = useMemo(() => {
    const rows = bars.data?.data ?? [];
    const candles: Candle[] = rows.map((bar) => ({
      date: bar.time.slice(0, 10),
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: bar.volume,
    }));
    const closes = candles.map((c) => c.close);
    const overlays: Overlay[] = [
      { key: "ema21", label: "EMA 21", color: "#f59e0b", values: ema(closes, 21) },
      { key: "ema50", label: "EMA 50", color: "#38bdf8", values: ema(closes, 50) },
    ];
    return { candles, overlays };
  }, [bars.data]);

  if (bars.isPending) return <PanelNote>Loading bars…</PanelNote>;
  if (bars.error) return <PanelNote tone="bad">{bars.error.message}</PanelNote>;
  if (candles.length === 0) return <PanelNote>No daily bars stored for {symbol} yet.</PanelNote>;

  return (
    <div className="p-2">
      <InteractivePriceChart
        bars={candles}
        label={`${symbol} · daily · as of ${candles[candles.length - 1].date}`}
        overlays={overlays}
        height={300}
        theme="dark"
      />
    </div>
  );
}

// -------------------------------------------------------------------------------------- HELP

function HelpPanel() {
  const groups: Array<{ title: string; items: TerminalFunction[] }> = [
    { title: "Ready", items: FUNCTIONS.filter((fn) => fn.status === "ready") },
    { title: "Opens an existing page", items: FUNCTIONS.filter((fn) => fn.status === "page") },
    {
      title: "Coming in later Phase 8 steps",
      items: FUNCTIONS.filter((fn) => fn.status === "planned"),
    },
  ];
  return (
    <div className="space-y-3 p-3 text-xs">
      <div className="space-y-1 text-zinc-400">
        <p>
          Type <Kbd>SYMBOL FUNCTION</Kbd> and press <Kbd>Enter</Kbd>, e.g. <Kbd>NABIL GP</Kbd>. A
          symbol alone changes the share; a function alone keeps it.
        </p>
        <p>
          <Kbd>Ctrl K</Kbd> or <Kbd>/</Kbd> command bar · <Kbd>Ctrl 1–4</Kbd> focus a panel ·{" "}
          <Kbd>Esc</Kbd> leave the bar. Every panel follows the share in the Share box unless you
          pin it.
        </p>
        <p>All prices are end of day. Nothing here is live.</p>
      </div>
      {groups.map((group) => (
        <div key={group.title}>
          <p className="mb-1 text-[11px] uppercase tracking-wider text-zinc-500">{group.title}</p>
          <ul className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            {group.items.map((fn) => (
              <li key={fn.code} className="flex gap-2 py-0.5">
                <span className="w-12 shrink-0 font-mono text-amber-300">{fn.code}</span>
                <span className="text-zinc-300">
                  {fn.title}
                  {fn.step ? <span className="text-zinc-600"> · {fn.step}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border border-zinc-700 bg-zinc-900 px-1 font-mono text-[11px] text-zinc-200">
      {children}
    </kbd>
  );
}

// -------------------------------------------------------------------------- page and planned

function PagePanel({ fn, symbol }: { fn: TerminalFunction; symbol: string | null }) {
  const href = functionHref(fn, symbol);
  return (
    <div className="space-y-2 p-3 text-xs text-zinc-400">
      <p>{fn.hint}.</p>
      {href ? (
        <Link
          href={href}
          className="inline-block rounded border border-amber-500/50 px-2 py-1 text-amber-300 hover:bg-amber-500/10"
        >
          Open {fn.title} →
        </Link>
      ) : (
        <p>Pick a symbol first.</p>
      )}
      <p className="text-zinc-600">
        This tool has its own page today; a terminal panel for it is not built yet.
      </p>
    </div>
  );
}

function PlannedPanel({ fn }: { fn: TerminalFunction }) {
  return (
    <div className="space-y-1 p-3 text-xs text-zinc-400">
      <p className="text-zinc-300">{fn.hint}.</p>
      <p className="text-zinc-500">Not built yet: it arrives in Phase {fn.step}.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------------- dispatch

/** The body of a panel for its function code. */
export function PanelBody({
  code,
  symbol,
  args,
  onPick,
  onView,
}: {
  code: string;
  symbol: string | null;
  args?: string | null;
  onPick: PickSymbol;
  onView: (key: ViewKey) => void;
}) {
  const fn = findFunction(code);
  if (!fn) return <PanelNote tone="bad">Unknown function {code}. Type HELP.</PanelNote>;
  if (fn.status === "planned") return <PlannedPanel fn={fn} />;
  if (fn.status === "page") return <PagePanel fn={fn} symbol={symbol} />;
  switch (fn.code) {
    case "GUIDE":
      return <GuidePanel symbol={symbol} onView={onView} />;
    case "DES":
      return <DescriptionPanel symbol={symbol} />;
    case "GP":
      return <ChartPanel symbol={symbol} />;
    case "MOST":
      return <MostPanel onPick={onPick} />;
    case "IMAP":
      return <HeatmapPanel onPick={onPick} />;
    case "BRDTH":
      return <BreadthPanel />;
    case "SECT":
      return <SectorPanel />;
    case "COMP":
      return <ComparePanel symbol={symbol} args={args} />;
    case "CORR":
      return <CorrelationPanel symbol={symbol} args={args} />;
    case "HRA":
      return <ReturnsPanel symbol={symbol} />;
    case "BETA":
      return <BetaPanel symbol={symbol} />;
    case "EQS":
      return <ScreenerPanel args={args} onPick={onPick} />;
    case "RV":
      return <RelativeValuePanel symbol={symbol} onPick={onPick} />;
    case "WL":
      return <WatchlistPanel args={args} onPick={onPick} />;
    case "PORT":
      return <PortfolioPanel onPick={onPick} />;
    case "ALRT":
      return <AlertsPanel symbol={symbol} />;
    case "BRKR":
      return <BrokerPanel symbol={symbol} onPick={onPick} />;
    case "PUMP":
      return <PumpPanel onPick={onPick} />;
    case "PRE":
      return <PreNewsPanel symbol={symbol} onPick={onPick} />;
    case "N":
      return <NewsPanel symbol={symbol} company={false} onPick={onPick} />;
    case "CN":
      return <NewsPanel symbol={symbol} company onPick={onPick} />;
    default:
      return <HelpPanel />;
  }
}
