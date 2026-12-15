"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { InteractivePriceChart } from "@/components/charts/interactive-price-chart";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

import { signed } from "./queries";

/**
 * Small SVG charts for the report cards.
 *
 * Every chart measures its container and draws at that pixel width, so 1 SVG unit is 1 CSS
 * pixel: text stays 11–12px and bars stay thin at any screen size instead of scaling up with
 * the page. Colours follow the validated reference palette the strategy charts already use:
 * series in fixed order (blue, orange, green), the market always neutral grey, and red only for
 * negative bars on a diverging scale.
 */
export type ChartSeries<K extends string> = {
  key: K;
  label: string;
  stroke: string;
  fill: string;
  swatch: string;
  dash?: string;
};

export const PALETTE = {
  blue: {
    stroke: "stroke-[#2a78d6] dark:stroke-[#3987e5]",
    fill: "fill-[#2a78d6] dark:fill-[#3987e5]",
    swatch: "bg-[#2a78d6] dark:bg-[#3987e5]",
  },
  orange: {
    stroke: "stroke-[#eb6834] dark:stroke-[#d95926]",
    fill: "fill-[#eb6834] dark:fill-[#d95926]",
    swatch: "bg-[#eb6834] dark:bg-[#d95926]",
  },
  green: {
    stroke: "stroke-[#1baf7a] dark:stroke-[#199e70]",
    fill: "fill-[#1baf7a] dark:fill-[#199e70]",
    swatch: "bg-[#1baf7a] dark:bg-[#199e70]",
  },
  market: {
    stroke: "stroke-zinc-500 dark:stroke-zinc-400",
    fill: "fill-zinc-400 dark:fill-zinc-500",
    swatch: "bg-zinc-500 dark:bg-zinc-400",
  },
} as const;

const NEG_FILL = "fill-[#e34948] dark:fill-[#e66767]";
const NEG_STROKE = "stroke-[#e34948] dark:stroke-[#e66767]";
const POS_FILL = PALETTE.blue.fill;

/** The container's width in CSS pixels, kept current as the layout changes. */
function useWidth(fallback = 640): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.max(260, Math.round(entry.contentRect.width)));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

export function Legend<K extends string>({ series }: { series: ChartSeries<K>[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Legend">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span
            className={cn("inline-block h-0.5 w-4 rounded", s.swatch, s.dash && "opacity-80")}
            aria-hidden
          />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

function niceStep(span: number): number {
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}

function ticksFor(lo: number, hi: number): number[] {
  const step = niceStep(hi - lo);
  const out: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) out.push(+t.toFixed(6));
  return out;
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

function Tooltip({ left, children }: { left: boolean; children: ReactNode }) {
  return (
    <div
      className="pointer-events-none absolute top-2 z-10 min-w-44 rounded-md border bg-popover px-3 py-2 text-xs shadow-md"
      style={left ? { left: 56 } : { right: 12 }}
    >
      {children}
    </div>
  );
}

const shortDate = (iso: string) => formatDate(iso, "UTC").replace(/ \d{4}$/, "");

/** A horizontal reference line drawn on a line chart (an entry price, a stop). */
export type RefLine = { value: number; label: string; tone: "neutral" | "good" | "bad" };

/**
 * Lines over dates on one linear axis, with a crosshair tooltip. `baseline` draws the reference
 * (0 for returns, 100 for an index level) heavier than the grid; `marks` add labelled
 * horizontal lines and `events` label single dates.
 */
export function LineChart<K extends string>({
  rows,
  series,
  label,
  baseline,
  format = (v: number) => v.toFixed(2),
  height = 260,
  marks = [],
  events = [],
}: {
  rows: ({ date: string } & Record<K, number | null>)[];
  series: ChartSeries<K>[];
  label: string;
  baseline?: number;
  format?: (v: number) => string;
  height?: number;
  marks?: RefLine[];
  events?: { date: string; label: string }[];
}) {
  const [ref, W] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  if (rows.length < 2) {
    return <Empty>Not enough sessions yet to draw this. It fills in as the days go by.</Empty>;
  }

  const H = height;
  const P = { top: 14, right: marks.length ? 84 : 16, bottom: 24, left: 56 };
  const values = rows.flatMap((r) =>
    series.map((s) => r[s.key] as number | null).filter((v): v is number => v !== null),
  );
  const extra = [...marks.map((m) => m.value), ...(baseline !== undefined ? [baseline] : [])];
  let lo = Math.min(...values, ...extra);
  let hi = Math.max(...values, ...extra);
  const pad = (hi - lo || Math.abs(hi) || 1) * 0.08;
  lo -= pad;
  hi += pad;
  const x = (i: number) => P.left + (i / (rows.length - 1)) * (W - P.left - P.right);
  const y = (v: number) => P.top + (1 - (v - lo) / (hi - lo)) * (H - P.top - P.bottom);
  const ticks = ticksFor(lo, hi);
  const labelCount = Math.max(2, Math.min(rows.length, Math.floor((W - P.left - P.right) / 90)));
  const labelAt = [
    ...new Set(
      Array.from({ length: labelCount }, (_, k) =>
        Math.round((k / (labelCount - 1)) * (rows.length - 1)),
      ),
    ),
  ];

  const onMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - box.left;
    const i = Math.round(((px - P.left) / (W - P.left - P.right)) * (rows.length - 1));
    setHover(Math.max(0, Math.min(rows.length - 1, i)));
  };
  const active = hover === null ? null : rows[hover];
  const markTone = { neutral: PALETTE.market.stroke, good: PALETTE.green.stroke, bad: NEG_STROKE };

  return (
    <figure className="grid min-w-0 grid-cols-1 gap-2">
      {series.length > 1 ? <Legend series={series} /> : null}
      <div ref={ref} className="relative w-full min-w-0">
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          className="block max-w-full touch-none"
          role="img"
          aria-label={label}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={P.left}
                x2={W - P.right}
                y1={y(t)}
                y2={y(t)}
                className="stroke-border"
                strokeOpacity={baseline !== undefined && Math.abs(t - baseline) < 1e-9 ? 1 : 0.6}
              />
              <text
                x={P.left - 8}
                y={y(t) + 4}
                textAnchor="end"
                className="fill-muted-foreground text-[11px] tabular-nums"
              >
                {format(t)}
              </text>
            </g>
          ))}
          {baseline !== undefined ? (
            <line
              x1={P.left}
              x2={W - P.right}
              y1={y(baseline)}
              y2={y(baseline)}
              className="stroke-muted-foreground"
              strokeWidth={1}
            />
          ) : null}
          {labelAt.map((i) => (
            <text
              key={i}
              x={x(i)}
              y={H - 6}
              textAnchor={i === 0 ? "start" : i === rows.length - 1 ? "end" : "middle"}
              className="fill-muted-foreground text-[11px]"
            >
              {shortDate(rows[i].date)}
            </text>
          ))}
          {marks.map((m) => (
            <g key={m.label}>
              <line
                x1={P.left}
                x2={W - P.right}
                y1={y(m.value)}
                y2={y(m.value)}
                strokeDasharray="4 3"
                strokeWidth={1.25}
                className={markTone[m.tone]}
              />
              <text
                x={W - P.right + 6}
                y={y(m.value) + 4}
                className="fill-foreground text-[11px] tabular-nums"
              >
                {m.label}
              </text>
            </g>
          ))}
          {events.map((e) => {
            const i = rows.findIndex((r) => r.date === e.date);
            if (i < 0) return null;
            return (
              <g key={`${e.date}-${e.label}`}>
                <line
                  x1={x(i)}
                  x2={x(i)}
                  y1={P.top}
                  y2={H - P.bottom}
                  strokeDasharray="2 3"
                  className="stroke-muted-foreground"
                />
                <text
                  x={x(i) + 4}
                  y={P.top + 10}
                  className="fill-muted-foreground text-[11px] font-medium"
                >
                  {e.label}
                </text>
              </g>
            );
          })}
          {series.map((s) => (
            <polyline
              key={s.key}
              fill="none"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray={s.dash}
              className={s.stroke}
              points={rows
                .map((r, i) => {
                  const v = r[s.key] as number | null;
                  return v === null ? null : `${x(i)},${y(v)}`;
                })
                .filter(Boolean)
                .join(" ")}
            />
          ))}
          {active && hover !== null ? (
            <g>
              <line
                x1={x(hover)}
                x2={x(hover)}
                y1={P.top}
                y2={H - P.bottom}
                className="stroke-muted-foreground"
              />
              {series.map((s) => {
                const v = active[s.key] as number | null;
                return v === null ? null : (
                  <circle
                    key={s.key}
                    cx={x(hover)}
                    cy={y(v)}
                    r={4}
                    className={cn(s.stroke, "fill-background")}
                    strokeWidth={2}
                  />
                );
              })}
            </g>
          ) : null}
        </svg>
        {active && hover !== null ? (
          <Tooltip left={hover / rows.length > 0.55}>
            <p className="mb-1 font-medium">{formatDate(active.date, "UTC")}</p>
            {series.map((s) => {
              const v = active[s.key] as number | null;
              return (
                <p key={s.key} className="flex items-center justify-between gap-4 tabular-nums">
                  <span className="flex items-center gap-1.5">
                    <span
                      className={cn("inline-block size-2 rounded-full", s.swatch)}
                      aria-hidden
                    />
                    {s.label}
                  </span>
                  <span>{v === null ? "—" : format(v)}</span>
                </p>
              );
            })}
          </Tooltip>
        ) : null}
      </div>
    </figure>
  );
}

/**
 * Grouped columns per session around a zero baseline: each list's average next-session move,
 * with the market's median as the neutral column.
 */
export function ColumnsChart<K extends string>({
  rows,
  series,
  label,
  dateKey,
}: {
  rows: (Record<string, unknown> & Record<K, number | null>)[];
  series: ChartSeries<K>[];
  label: string;
  dateKey: string;
}) {
  const [ref, W] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  if (rows.length === 0) {
    return (
      <Empty>No graded sessions yet. Each session is graded once the next one is synced.</Empty>
    );
  }

  const H = 220;
  const P = { top: 12, right: 12, bottom: 24, left: 52 };
  const values = rows.flatMap((r) =>
    series.map((s) => r[s.key] as number | null).filter((v): v is number => v !== null),
  );
  const span = Math.max(0.5, ...values.map(Math.abs)) * 1.15;
  const lo = Math.min(0, ...values) < 0 ? -span : 0;
  const hi = Math.max(0, ...values) > 0 ? span : 0.5;
  const y = (v: number) => P.top + (1 - (v - lo) / (hi - lo)) * (H - P.top - P.bottom);
  const slot = (W - P.left - P.right) / rows.length;
  const gap = 2;
  const barW = Math.max(3, Math.min(14, (slot * 0.7) / series.length - gap));
  const ticks = ticksFor(lo, hi);
  const every = Math.max(1, Math.ceil(rows.length / Math.floor((W - P.left) / 70)));
  const active = hover === null ? null : rows[hover];

  return (
    <figure className="grid min-w-0 grid-cols-1 gap-2">
      <Legend series={series} />
      <div ref={ref} className="relative w-full min-w-0">
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          className="block max-w-full"
          role="img"
          aria-label={label}
          onPointerLeave={() => setHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={P.left}
                x2={W - P.right}
                y1={y(t)}
                y2={y(t)}
                className={t === 0 ? "stroke-muted-foreground" : "stroke-border"}
              />
              <text
                x={P.left - 8}
                y={y(t) + 4}
                textAnchor="end"
                className="fill-muted-foreground text-[11px] tabular-nums"
              >
                {t.toFixed(1)}%
              </text>
            </g>
          ))}
          {rows.map((row, i) => {
            const groupW = series.length * (barW + gap) - gap;
            const x0 = P.left + i * slot + (slot - groupW) / 2;
            return (
              <g key={String(row[dateKey])} onPointerEnter={() => setHover(i)}>
                <rect
                  x={P.left + i * slot}
                  y={P.top}
                  width={slot}
                  height={H - P.top - P.bottom}
                  className={cn("fill-muted", hover === i ? "opacity-70" : "opacity-0")}
                />
                {series.map((s, k) => {
                  const v = row[s.key] as number | null;
                  if (v === null) return null;
                  const top = Math.min(y(v), y(0));
                  return (
                    <rect
                      key={s.key}
                      x={x0 + k * (barW + gap)}
                      y={top}
                      width={barW}
                      height={Math.max(1, Math.abs(y(v) - y(0)))}
                      rx={2}
                      className={s.fill}
                    />
                  );
                })}
                {i % every === 0 ? (
                  <text
                    x={P.left + i * slot + slot / 2}
                    y={H - 6}
                    textAnchor="middle"
                    className="fill-muted-foreground text-[11px]"
                  >
                    {shortDate(String(row[dateKey]))}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
        {active && hover !== null ? (
          <Tooltip left={hover / rows.length > 0.55}>
            <p className="mb-1 font-medium">
              Named {formatDate(String(active[dateKey]), "UTC")} · next session
            </p>
            {series.map((s) => (
              <p key={s.key} className="flex items-center justify-between gap-4 tabular-nums">
                <span className="flex items-center gap-1.5">
                  <span className={cn("inline-block size-2 rounded-full", s.swatch)} aria-hidden />
                  {s.label}
                </span>
                <span>{signed(active[s.key] as number | null)}</span>
              </p>
            ))}
          </Tooltip>
        ) : null}
      </div>
    </figure>
  );
}

/**
 * One thin horizontal bar per item around zero, labelled with its name and value. Positive
 * blue, negative red, values written in text ink with a sign glyph so colour is never the only
 * cue. Items may link somewhere (a detail page).
 */
export function DivergingBars({
  items,
  label,
  reference,
  format = (v: number) => signed(v),
  minSpan = 0.5,
}: {
  items: { key: string; label: string; value: number; note?: string; href?: string }[];
  label: string;
  /** A dashed reference line, e.g. the market's move over the same period. */
  reference?: { value: number; label: string };
  /** How a value is written beside its bar; percentages by default. */
  format?: (v: number) => string;
  /** The smallest half-range drawn, so tiny moves do not fill the width. */
  minSpan?: number;
}) {
  const [ref, W] = useWidth();
  if (items.length === 0) return null;
  const row = 24;
  const labelW = Math.min(
    Math.max(90, W * 0.35),
    Math.max(70, ...items.map((i) => i.label.length * 7 + 16)),
  );
  const valueW = 76;
  const H = items.length * row + 6;
  const values = items.map((i) => i.value).concat(reference ? [reference.value] : []);
  const span = Math.max(minSpan, ...values.map(Math.abs)) * 1.05;
  const lo = Math.min(...values) < 0 ? -span : 0;
  const hi = Math.max(...values) > 0 ? span : 0.5;
  const plotL = labelW;
  const plotR = W - valueW;
  const x = (v: number) => plotL + ((v - lo) / (hi - lo)) * (plotR - plotL);

  return (
    <figure className="grid min-w-0 grid-cols-1 gap-1">
      <div ref={ref} className="w-full min-w-0">
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          className="block max-w-full"
          role="img"
          aria-label={label}
        >
          {items.map((item, i) => {
            const y0 = 3 + i * row;
            const left = Math.min(x(0), x(item.value));
            const content = (
              <>
                <title>{`${item.label}: ${format(item.value)}${item.note ? ` · ${item.note}` : ""}`}</title>
                <rect x={0} y={y0} width={W} height={row} className="fill-transparent" />
                <text
                  x={labelW - 10}
                  y={y0 + row / 2 + 4}
                  textAnchor="end"
                  className={cn(
                    "fill-foreground text-[12px] font-medium",
                    item.href && "group-hover:underline",
                  )}
                >
                  {item.label}
                </text>
                <rect
                  x={left}
                  y={y0 + 6}
                  width={Math.max(1.5, Math.abs(x(item.value) - x(0)))}
                  height={row - 12}
                  rx={2}
                  className={item.value >= 0 ? POS_FILL : NEG_FILL}
                />
                <text
                  x={plotR + 10}
                  y={y0 + row / 2 + 4}
                  className="fill-foreground text-[12px] tabular-nums"
                >
                  {format(item.value)}
                </text>
              </>
            );
            return item.href ? (
              <a key={item.key} href={item.href} className="group cursor-pointer">
                {content}
              </a>
            ) : (
              <g key={item.key}>{content}</g>
            );
          })}
          <line x1={x(0)} x2={x(0)} y1={0} y2={H} className="stroke-muted-foreground" />
          {reference ? (
            <line
              x1={x(reference.value)}
              x2={x(reference.value)}
              y1={0}
              y2={H}
              strokeDasharray="3 3"
              className={PALETTE.market.stroke}
              strokeWidth={1.5}
            />
          ) : null}
        </svg>
      </div>
      {reference ? (
        <figcaption className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="inline-block w-4 border-t-2 border-dashed border-zinc-500" aria-hidden />
          {reference.label}: {signed(reference.value)}
        </figcaption>
      ) : null}
    </figure>
  );
}

/** A tiny return path since entry, for a table cell. Zero is the entry price. */
export function Sparkline({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return <span className="text-xs text-muted-foreground">—</span>;
  const W = 88;
  const H = 26;
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const span = hi - lo || 1;
  const x = (i: number) => 2 + (i / (values.length - 1)) * (W - 6);
  const y = (v: number) => 3 + (1 - (v - lo) / span) * (H - 6);
  const last = values[values.length - 1];
  return (
    <svg
      width={W}
      height={H}
      viewBox={`0 0 ${W} ${H}`}
      className="block"
      role="img"
      aria-label={label}
    >
      <line x1={0} x2={W} y1={y(0)} y2={y(0)} className="stroke-border" strokeDasharray="2 2" />
      <polyline
        fill="none"
        strokeWidth={1.5}
        strokeLinejoin="round"
        className={last >= 0 ? PALETTE.blue.stroke : NEG_STROKE}
        points={values.map((v, i) => `${x(i)},${y(v)}`).join(" ")}
      />
      <circle
        cx={x(values.length - 1)}
        cy={y(last)}
        r={2.5}
        className={last >= 0 ? POS_FILL : NEG_FILL}
      />
    </svg>
  );
}

/**
 * Daily candles with the entry, stop and exit drawn as labelled lines: the position detail view.
 * Zoom, pan and the crosshair come from the shared interactive chart.
 */
export function CandleChart({
  bars,
  label,
  marks = [],
  events = [],
  height = 300,
}: {
  bars: { date: string; open: number; high: number; low: number; close: number; volume?: number | null }[];
  label: string;
  marks?: RefLine[];
  events?: { date: string; label: string }[];
  height?: number;
}) {
  if (bars.length < 2) return <Empty>Not enough price history to draw yet.</Empty>;

  return (
    <InteractivePriceChart
      bars={bars}
      label={label}
      height={height}
      defaultRange="All"
      levels={marks.map((mark) => ({ price: mark.value, label: mark.label, tone: mark.tone }))}
      markers={events.map((event) => ({ date: event.date, label: event.label, kind: markerKind(event.label) }))}
    />
  );
}

/** "Bought" / "Paper buys ×2" point up, "Sold" / "sells" point down, anything else is a dot. */
function markerKind(text: string): "buy" | "sell" | "note" {
  const lower = text.toLowerCase();
  const buy = /bu(y|ys|ying|ought)/.test(lower);
  const sell = /(sell|sells|sold)/.test(lower);
  if (buy && !sell) return "buy";
  if (sell && !buy) return "sell";
  return "note";
}

/** The negative pole of a diverging scale (losses, drawdowns), for a series of its own. */
export const NEGATIVE = {
  stroke: NEG_STROKE,
  fill: NEG_FILL,
  swatch: "bg-[#e34948] dark:bg-[#e66767]",
} as const;

/**
 * One dot per item on two linear axes (risk against return), each dot labelled directly so
 * identity never rests on colour alone. Zero lines are drawn heavier than the grid.
 */
export function ScatterChart({
  points,
  label,
  xLabel,
  yLabel,
  format = (v: number) => `${v.toFixed(1)}%`,
  height = 300,
}: {
  points: { key: string; label: string; x: number; y: number; fill: string; note?: string }[];
  label: string;
  xLabel: string;
  yLabel: string;
  format?: (v: number) => string;
  height?: number;
}) {
  const [ref, W] = useWidth();
  const [hover, setHover] = useState<string | null>(null);
  if (points.length === 0) return <Empty>Nothing to plot yet.</Empty>;
  const H = height;
  const P = { top: 16, right: 24, bottom: 40, left: 56 };
  const span = (vals: number[]) => {
    let lo = Math.min(0, ...vals);
    let hi = Math.max(0, ...vals);
    const pad = (hi - lo || 1) * 0.15;
    lo -= pad;
    hi += pad;
    return [lo, hi] as const;
  };
  const [xlo, xhi] = span(points.map((p) => p.x));
  const [ylo, yhi] = span(points.map((p) => p.y));
  const x = (v: number) => P.left + ((v - xlo) / (xhi - xlo)) * (W - P.left - P.right);
  const y = (v: number) => P.top + (1 - (v - ylo) / (yhi - ylo)) * (H - P.top - P.bottom);
  const active = points.find((p) => p.key === hover) ?? null;
  const midY = P.top + (H - P.top - P.bottom) / 2;

  return (
    <figure className="grid min-w-0 grid-cols-1 gap-2">
      <div ref={ref} className="relative w-full min-w-0">
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          className="block max-w-full"
          role="img"
          aria-label={label}
        >
          {ticksFor(ylo, yhi).map((t) => (
            <g key={`y${t}`}>
              <line
                x1={P.left}
                x2={W - P.right}
                y1={y(t)}
                y2={y(t)}
                className={Math.abs(t) < 1e-9 ? "stroke-muted-foreground" : "stroke-border"}
                strokeOpacity={Math.abs(t) < 1e-9 ? 1 : 0.6}
              />
              <text
                x={P.left - 8}
                y={y(t) + 4}
                textAnchor="end"
                className="fill-muted-foreground text-[11px] tabular-nums"
              >
                {format(t)}
              </text>
            </g>
          ))}
          {ticksFor(xlo, xhi).map((t) => (
            <g key={`x${t}`}>
              <line
                x1={x(t)}
                x2={x(t)}
                y1={P.top}
                y2={H - P.bottom}
                className={Math.abs(t) < 1e-9 ? "stroke-muted-foreground" : "stroke-border"}
                strokeOpacity={Math.abs(t) < 1e-9 ? 1 : 0.4}
              />
              <text
                x={x(t)}
                y={H - P.bottom + 16}
                textAnchor="middle"
                className="fill-muted-foreground text-[11px] tabular-nums"
              >
                {format(t)}
              </text>
            </g>
          ))}
          <text
            x={(P.left + W - P.right) / 2}
            y={H - 4}
            textAnchor="middle"
            className="fill-muted-foreground text-[11px]"
          >
            {xLabel}
          </text>
          <text
            x={12}
            y={midY}
            textAnchor="middle"
            transform={`rotate(-90 12 ${midY})`}
            className="fill-muted-foreground text-[11px]"
          >
            {yLabel}
          </text>
          {points.map((p) => {
            const right = x(p.x) > W - P.right - 110;
            return (
              <g
                key={p.key}
                onPointerEnter={() => setHover(p.key)}
                onPointerLeave={() => setHover(null)}
              >
                <circle cx={x(p.x)} cy={y(p.y)} r={14} className="fill-transparent" />
                <circle
                  cx={x(p.x)}
                  cy={y(p.y)}
                  r={hover === p.key ? 7 : 5.5}
                  className={cn(p.fill, "stroke-background")}
                  strokeWidth={2}
                />
                <text
                  x={x(p.x) + (right ? -10 : 10)}
                  y={y(p.y) + 4}
                  textAnchor={right ? "end" : "start"}
                  className="fill-foreground text-[11px] font-medium"
                >
                  {p.label}
                </text>
              </g>
            );
          })}
        </svg>
        {active ? (
          <Tooltip left={x(active.x) > W / 2}>
            <p className="font-medium">{active.label}</p>
            <p className="text-muted-foreground tabular-nums">
              {xLabel}: {format(active.x)}
            </p>
            <p className="text-muted-foreground tabular-nums">
              {yLabel}: {format(active.y)}
            </p>
            {active.note ? <p className="mt-1 text-muted-foreground">{active.note}</p> : null}
          </Tooltip>
        ) : null}
      </div>
    </figure>
  );
}

/**
 * A square matrix of values from −1 to 1 (correlations): blue for moving together, red for
 * moving apart, the strength as the cell's depth and the number written in every cell.
 */
export function Heatmap({
  labels,
  values,
  label,
}: {
  labels: string[];
  values: (number | null)[][];
  label: string;
}) {
  const [ref, W] = useWidth();
  if (labels.length < 2) {
    return <Empty>Needs at least two accounts with a few sessions each.</Empty>;
  }
  const labelW = Math.min(130, Math.max(80, ...labels.map((l) => l.length * 6.5 + 12)));
  const cell = Math.max(30, Math.min(64, (W - labelW) / labels.length));
  const H = cell * labels.length + 24;
  return (
    <figure className="grid min-w-0 grid-cols-1 gap-2">
      <div ref={ref} className="w-full min-w-0 overflow-x-auto">
        <svg
          width={labelW + cell * labels.length}
          height={H}
          className="block"
          role="img"
          aria-label={label}
        >
          {labels.map((l, i) => (
            <text
              key={`r${l}`}
              x={labelW - 8}
              y={i * cell + cell / 2 + 4}
              textAnchor="end"
              className="fill-foreground text-[11px]"
            >
              {l}
            </text>
          ))}
          {labels.map((l, j) => (
            <text
              key={`c${l}`}
              x={labelW + j * cell + cell / 2}
              y={cell * labels.length + 16}
              textAnchor="middle"
              className="fill-muted-foreground text-[10px]"
            >
              {l.length > 8 ? `${l.slice(0, 7)}…` : l}
            </text>
          ))}
          {values.map((row, i) =>
            row.map((v, j) => (
              <g key={`${i}-${j}`}>
                <title>
                  {`${labels[i]} × ${labels[j]}: ${v === null ? "not enough common days" : v.toFixed(2)}`}
                </title>
                <rect
                  x={labelW + j * cell + 1}
                  y={i * cell + 1}
                  width={cell - 2}
                  height={cell - 2}
                  rx={3}
                  className={v === null ? "fill-muted" : v >= 0 ? POS_FILL : NEG_FILL}
                  fillOpacity={v === null ? 1 : 0.1 + Math.min(1, Math.abs(v)) * 0.5}
                />
                <text
                  x={labelW + j * cell + cell / 2}
                  y={i * cell + cell / 2 + 4}
                  textAnchor="middle"
                  className="fill-foreground text-[10px] tabular-nums"
                >
                  {v === null ? "—" : v.toFixed(2)}
                </text>
              </g>
            )),
          )}
        </svg>
      </div>
    </figure>
  );
}

/** Counts in ordered buckets (daily returns): losses red, gains blue, with hover counts. */
export function Histogram({
  buckets,
  label,
  height = 180,
}: {
  buckets: { from: number; to: number; days: number }[];
  label: string;
  height?: number;
}) {
  const [ref, W] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const total = buckets.reduce((a, b) => a + b.days, 0);
  if (total === 0) return <Empty>No full sessions yet.</Empty>;
  const H = height;
  const P = { top: 12, right: 12, bottom: 24, left: 36 };
  const max = Math.max(...buckets.map((b) => b.days));
  const bw = (W - P.left - P.right) / buckets.length;
  const y = (v: number) => P.top + (1 - v / max) * (H - P.top - P.bottom);
  const active = hover === null ? null : buckets[hover];
  const last = buckets.length - 1;
  return (
    <figure className="grid min-w-0 grid-cols-1 gap-2">
      <div ref={ref} className="relative w-full min-w-0">
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          className="block max-w-full"
          role="img"
          aria-label={label}
          onPointerLeave={() => setHover(null)}
        >
          {ticksFor(0, max)
            .filter((t) => Number.isInteger(t))
            .map((t) => (
              <g key={t}>
                <line
                  x1={P.left}
                  x2={W - P.right}
                  y1={y(t)}
                  y2={y(t)}
                  className="stroke-border"
                  strokeOpacity={t === 0 ? 1 : 0.6}
                />
                <text
                  x={P.left - 6}
                  y={y(t) + 4}
                  textAnchor="end"
                  className="fill-muted-foreground text-[11px] tabular-nums"
                >
                  {t}
                </text>
              </g>
            ))}
          {buckets.map((b, i) => (
            <g key={b.from} onPointerEnter={() => setHover(i)}>
              <rect
                x={P.left + i * bw}
                y={P.top}
                width={bw}
                height={H - P.top - P.bottom}
                className="fill-transparent"
              />
              {b.days > 0 ? (
                <rect
                  x={P.left + i * bw + 1}
                  y={y(b.days)}
                  width={Math.max(1, bw - 2)}
                  height={y(0) - y(b.days)}
                  rx={2}
                  className={b.to <= 0 ? NEG_FILL : POS_FILL}
                  fillOpacity={hover === i ? 1 : 0.85}
                />
              ) : null}
            </g>
          ))}
          {buckets.map((b, i) =>
            i % 4 === 0 || i === last ? (
              <text
                key={`l${b.from}`}
                x={P.left + i * bw + (i === last ? bw : 0)}
                y={H - 6}
                textAnchor={i === last ? "end" : i === 0 ? "start" : "middle"}
                className="fill-muted-foreground text-[11px] tabular-nums"
              >
                {i === last ? `${b.to}%+` : `${b.from}%`}
              </text>
            ) : null,
          )}
        </svg>
        {active ? (
          <Tooltip left={hover !== null && hover > buckets.length / 2}>
            <p className="font-medium tabular-nums">
              {active.from}% to {active.to}%
            </p>
            <p className="text-muted-foreground">
              {active.days} session{active.days === 1 ? "" : "s"}
            </p>
          </Tooltip>
        ) : null}
      </div>
    </figure>
  );
}
