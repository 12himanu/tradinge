"use client";

import { useState } from "react";

import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

import { pct } from "./queries";
import type { EquityPoint } from "./types";

type SeriesKey = "strategy" | "gross" | "filtered" | "benchmark";

export type Series<K extends string> = {
  key: K;
  label: string;
  stroke: string;
  swatch: string;
  dash?: string;
};

/** Fixed categorical order (validated reference palette), light and dark steps; benchmark neutral. */
export const SERIES: Series<SeriesKey>[] = [
  {
    key: "strategy",
    label: "Model, after costs",
    stroke: "stroke-[#2a78d6] dark:stroke-[#3987e5]",
    swatch: "bg-[#2a78d6] dark:bg-[#3987e5]",
  },
  {
    key: "gross",
    label: "Same trades, before costs",
    stroke: "stroke-[#eb6834] dark:stroke-[#d95926]",
    swatch: "bg-[#eb6834] dark:bg-[#d95926]",
    dash: "6 4",
  },
  {
    key: "filtered",
    label: "Model with market filter",
    stroke: "stroke-[#1baf7a] dark:stroke-[#199e70]",
    swatch: "bg-[#1baf7a] dark:bg-[#199e70]",
  },
  {
    key: "benchmark",
    label: "Every share, equal weight",
    stroke: "stroke-zinc-500 dark:stroke-zinc-400",
    swatch: "bg-zinc-500 dark:bg-zinc-400",
    dash: "2 3",
  },
];

const W = 760;
const H = 280;
const PAD = { top: 12, right: 12, bottom: 26, left: 44 };

/** Growth of NPR 100 for each variant, with a crosshair tooltip. One axis, log scale. */
export function EquityChart<K extends string = SeriesKey>({
  points,
  series = SERIES as unknown as Series<K>[],
  label = "Growth of NPR 100 for the model and the benchmark",
}: {
  points: ({ date: string } & Record<K, number>)[] | EquityPoint[];
  series?: Series<K>[];
  label?: string;
}) {
  const rows = points as ({ date: string } & Record<K, number>)[];
  const [hover, setHover] = useState<number | null>(null);
  if (rows.length < 2) return null;

  const values = rows.flatMap((p) => series.map((s) => p[s.key]));
  const lo = Math.log(Math.min(...values) * 0.95);
  const hi = Math.log(Math.max(...values) * 1.05);
  const x = (i: number) => PAD.left + (i / (rows.length - 1)) * (W - PAD.left - PAD.right);
  const y = (v: number) =>
    PAD.top + (1 - (Math.log(v) - lo) / (hi - lo)) * (H - PAD.top - PAD.bottom);
  const ticks = niceTicks(Math.exp(lo), Math.exp(hi));
  const years = rows
    .map((p, i) => ({ i, year: p.date.slice(0, 4) }))
    .filter((p, k, all) => k === 0 || p.year !== all[k - 1].year)
    .slice(1);

  const onMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * W;
    const i = Math.round(((px - PAD.left) / (W - PAD.left - PAD.right)) * (rows.length - 1));
    setHover(Math.max(0, Math.min(rows.length - 1, i)));
  };
  const active = hover === null ? null : rows[hover];

  return (
    <figure className="grid gap-2">
      <Legend series={series} />
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full touch-none"
          role="img"
          aria-label={label}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={y(t)}
                y2={y(t)}
                className={cn("stroke-border", t === 100 ? "" : "opacity-60")}
                strokeWidth={t === 100 ? 1.5 : 1}
              />
              <text
                x={PAD.left - 6}
                y={y(t) + 4}
                textAnchor="end"
                className="fill-muted-foreground text-[11px]"
              >
                {t}
              </text>
            </g>
          ))}
          {years.map(({ i, year }) => (
            <text
              key={year}
              x={x(i)}
              y={H - 8}
              textAnchor="middle"
              className="fill-muted-foreground text-[11px]"
            >
              {year}
            </text>
          ))}
          {series.map((s) => (
            <polyline
              key={s.key}
              fill="none"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray={s.dash}
              className={s.stroke}
              points={rows.map((p, i) => `${x(i)},${y(p[s.key])}`).join(" ")}
            />
          ))}
          {active && hover !== null ? (
            <g>
              <line
                x1={x(hover)}
                x2={x(hover)}
                y1={PAD.top}
                y2={H - PAD.bottom}
                className="stroke-muted-foreground"
                strokeWidth={1}
              />
              {series.map((s) => (
                <circle
                  key={s.key}
                  cx={x(hover)}
                  cy={y(active[s.key])}
                  r={4}
                  className={cn(s.stroke, "fill-background")}
                  strokeWidth={2}
                />
              ))}
            </g>
          ) : null}
        </svg>
        {active && hover !== null ? (
          <div
            className="pointer-events-none absolute top-2 rounded-md border bg-popover px-3 py-2 text-xs shadow-md"
            style={hover / rows.length > 0.55 ? { left: 56 } : { right: 16 }}
          >
            <p className="mb-1 font-medium">{formatDate(active.date)}</p>
            {series.map((s) => (
              <p key={s.key} className="flex items-center justify-between gap-4 tabular-nums">
                <span className="flex items-center gap-1.5">
                  <span className={cn("inline-block size-2 rounded-full", s.swatch)} aria-hidden />
                  {s.label}
                </span>
                <span>{active[s.key].toFixed(1)}</span>
              </p>
            ))}
          </div>
        ) : null}
      </div>
      <figcaption className="text-xs text-muted-foreground">
        NPR 100 invested at the start; log scale, so equal heights are equal percentage moves.
      </figcaption>
    </figure>
  );
}

function Legend<K extends string>({ series }: { series: Series<K>[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Legend">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span className={cn("inline-block h-0.5 w-4 rounded", s.swatch)} aria-hidden />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

function niceTicks(min: number, max: number): number[] {
  const candidates = [25, 50, 75, 100, 150, 200, 300, 400, 600, 800, 1000, 1500, 2000];
  const inside = candidates.filter((t) => t >= min && t <= max);
  return inside.length > 6 ? inside.filter((_, i) => i % 2 === 0 || inside[i] === 100) : inside;
}

/**
 * Ten bars: the average 10-session return of each tenth of the market, lowest signal first. A
 * working signal climbs left to right. Diverging by sign, with a zero baseline.
 */
export function DecileBars({
  values,
  label,
  compact = false,
}: {
  values: number[];
  label: string;
  compact?: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (values.length !== 10) return null;
  const w = compact ? 120 : 420;
  const h = compact ? 36 : 160;
  const pad = compact ? 2 : 22;
  const top = Math.max(0.05, ...values);
  const bottom = Math.min(0, ...values);
  const span = top - bottom;
  const zero = pad / 2 + (top / span) * (h - pad);
  const slot = w / 10;
  const bar = slot - 2;

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className={cn("h-auto", compact ? "w-28" : "w-full")}
        role="img"
        aria-label={label}
      >
        {values.map((v, i) => {
          const y0 = zero;
          const y1 = zero - (v / span) * (h - pad);
          return (
            <rect
              key={i}
              x={i * slot + 1}
              y={Math.min(y0, y1)}
              width={bar}
              height={Math.max(1, Math.abs(y1 - y0))}
              rx={compact ? 1 : 3}
              className={cn(
                v >= 0
                  ? "fill-[#2a78d6] dark:fill-[#3987e5]"
                  : "fill-[#e34948] dark:fill-[#e66767]",
                hover !== null && hover !== i && "opacity-50",
              )}
              onPointerEnter={() => setHover(i)}
              onPointerLeave={() => setHover(null)}
            >
              <title>{`Tenth ${i + 1}: ${pct(v, 2)}`}</title>
            </rect>
          );
        })}
        <line
          x1={0}
          x2={w}
          y1={zero}
          y2={zero}
          className="stroke-muted-foreground"
          strokeWidth={1}
        />
        {compact ? null : (
          <>
            <text x={2} y={h - 4} className="fill-muted-foreground text-[11px]">
              lowest tenth
            </text>
            <text
              x={w - 2}
              y={h - 4}
              textAnchor="end"
              className="fill-muted-foreground text-[11px]"
            >
              highest tenth
            </text>
          </>
        )}
      </svg>
      {!compact && hover !== null ? (
        <p className="absolute top-0 right-0 rounded border bg-popover px-2 py-1 text-xs tabular-nums shadow">
          Tenth {hover + 1}: {pct(values[hover], 2)}
        </p>
      ) : null}
    </div>
  );
}
