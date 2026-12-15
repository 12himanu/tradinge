"use client";

import { Maximize2 } from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  IChartApi,
  IPriceLine,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  SeriesType,
  Time,
} from "lightweight-charts";

import { cn } from "@/lib/utils";

export type Candle = {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number | null;
};

/** A line drawn over the candles, one value per bar (null where it cannot be computed yet). */
export type Overlay = { key: string; label: string; color: string; values: Array<number | null> };

export type LevelTone =
  "buy" | "stop" | "target" | "support" | "resistance" | "neutral" | "good" | "bad";

/** A horizontal price: entry, stop, target, support, or any reference the page wants shown. */
export type Level = { price: number; label: string; tone: LevelTone };

/** Something that happened on a day: a paper order, an entry or an exit. */
export type Marker = { date: string; label: string; kind?: "buy" | "sell" | "note" };

const RANGES = [
  { key: "1M", bars: 21 },
  { key: "3M", bars: 63 },
  { key: "6M", bars: 126 },
  { key: "1Y", bars: 252 },
] as const;

type RangeKey = (typeof RANGES)[number]["key"] | "All";

const UP = "#10b981";
const DOWN = "#f43f5e";

/** lightweight-charts draws on canvas and cannot read the oklch theme variables, so hex here. */
const THEME = {
  light: { text: "#525252", grid: "#f0f0f0", border: "#e5e5e5", crosshair: "#a3a3a3" },
  dark: { text: "#a3a3a3", grid: "#262626", border: "#333333", crosshair: "#737373" },
};

const LEVEL_COLOR: Record<LevelTone, string> = {
  buy: "#0ea5e9",
  stop: "#f43f5e",
  target: "#10b981",
  support: "#a3a3a3",
  resistance: "#a3a3a3",
  neutral: "#737373",
  good: "#10b981",
  bad: "#f43f5e",
};

function formatNumber(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "–";
  return value.toLocaleString("en-IN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function formatVolume(value: number | null | undefined): string {
  if (!value) return "–";
  if (value >= 1e7) return `${(value / 1e7).toFixed(2)} Cr`;
  if (value >= 1e5) return `${(value / 1e5).toFixed(2)} L`;
  return value.toLocaleString("en-IN");
}

/**
 * Daily candles you can zoom, pan and read: a crosshair with the bar's OHLC, range buttons, and
 * switches for the averages, volume and price levels (P5-12).
 *
 * The charting library is loaded on first render, so it never weighs on pages without a chart, and
 * where a canvas is not available (tests, very old browsers) the frame and legend still render.
 */
export function InteractivePriceChart({
  bars,
  label,
  overlays = [],
  levels = [],
  markers = [],
  height = 360,
  defaultRange = "6M",
  className,
  theme: forcedTheme,
}: {
  bars: Candle[];
  label: string;
  overlays?: Overlay[];
  levels?: Level[];
  markers?: Marker[];
  height?: number;
  defaultRange?: RangeKey;
  className?: string;
  /** Pins the canvas palette, for surfaces that are always dark (the terminal). */
  theme?: "light" | "dark";
}) {
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candles = useRef<ISeriesApi<SeriesType> | null>(null);
  const volume = useRef<ISeriesApi<SeriesType> | null>(null);
  const lines = useRef<Map<string, ISeriesApi<SeriesType>>>(new Map());
  const priceLines = useRef<IPriceLine[]>([]);
  const markerApi = useRef<ISeriesMarkersPluginApi<Time> | null>(null);

  const { resolvedTheme } = useTheme();
  const theme = forcedTheme ?? (resolvedTheme === "dark" ? "dark" : "light");
  const hasVolume = useMemo(() => bars.some((bar) => (bar.volume ?? 0) > 0), [bars]);

  const [ready, setReady] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [range, setRange] = useState<RangeKey>(defaultRange);
  const [showVolume, setShowVolume] = useState(true);
  const [showLevels, setShowLevels] = useState(true);
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  const indexByDate = useMemo(() => new Map(bars.map((bar, index) => [bar.date, index])), [bars]);
  const ranges = RANGES.filter((item) => item.bars < bars.length);

  // Build the chart once per data set and theme; the switches below only change visibility.
  useEffect(() => {
    const element = container.current;
    if (!element || bars.length < 2) return;
    let disposed = false;
    const seriesMap = lines.current;

    void import("lightweight-charts")
      .then((lib) => {
        if (disposed) return;
        const colors = THEME[theme];
        const api = lib.createChart(element, {
          autoSize: true,
          layout: {
            background: { type: lib.ColorType.Solid, color: "transparent" },
            textColor: colors.text,
            fontFamily: "var(--font-sans), system-ui, sans-serif",
            fontSize: 11,
            attributionLogo: true,
          },
          grid: { vertLines: { color: colors.grid }, horzLines: { color: colors.grid } },
          rightPriceScale: { borderColor: colors.border },
          timeScale: { borderColor: colors.border, rightOffset: 3, minBarSpacing: 2 },
          crosshair: {
            mode: lib.CrosshairMode.Normal,
            vertLine: { color: colors.crosshair, labelBackgroundColor: "#404040" },
            horzLine: { color: colors.crosshair, labelBackgroundColor: "#404040" },
          },
          localization: { priceFormatter: (price: number) => formatNumber(price) },
        });

        const candleSeries = api.addSeries(lib.CandlestickSeries, {
          upColor: UP,
          downColor: DOWN,
          borderUpColor: UP,
          borderDownColor: DOWN,
          wickUpColor: UP,
          wickDownColor: DOWN,
          priceLineVisible: false,
        });
        candleSeries.setData(
          bars.map((bar) => ({
            time: bar.date as Time,
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
          })),
        );

        if (hasVolume) {
          const volumeSeries = api.addSeries(lib.HistogramSeries, {
            priceScaleId: "",
            priceFormat: { type: "volume" },
            lastValueVisible: false,
            priceLineVisible: false,
          });
          volumeSeries.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
          volumeSeries.setData(
            bars.map((bar) => ({
              time: bar.date as Time,
              value: bar.volume ?? 0,
              color: bar.close >= bar.open ? `${UP}55` : `${DOWN}55`,
            })),
          );
          volume.current = volumeSeries;
        }

        for (const overlay of overlays) {
          const series = api.addSeries(lib.LineSeries, {
            color: overlay.color,
            lineWidth: 2,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
          });
          series.setData(
            bars.flatMap((bar, index) => {
              const value = overlay.values[index];
              return value === null || value === undefined
                ? []
                : [{ time: bar.date as Time, value }];
            }),
          );
          seriesMap.set(overlay.key, series);
        }

        const known = markers.filter((marker) => indexByDate.has(marker.date));
        if (known.length > 0) {
          markerApi.current = lib.createSeriesMarkers(
            candleSeries,
            [...known]
              .sort((a, b) => a.date.localeCompare(b.date))
              .map((marker) => ({
                time: marker.date as Time,
                position: marker.kind === "sell" ? ("aboveBar" as const) : ("belowBar" as const),
                shape:
                  marker.kind === "sell"
                    ? ("arrowDown" as const)
                    : marker.kind === "buy"
                      ? ("arrowUp" as const)
                      : ("circle" as const),
                color:
                  marker.kind === "sell" ? DOWN : marker.kind === "buy" ? "#0ea5e9" : "#737373",
                text: marker.label,
              })),
          );
        }

        api.subscribeCrosshairMove((param) => {
          const time = typeof param.time === "string" ? param.time : null;
          setHover(time === null ? null : (indexByDate.get(time) ?? null));
        });

        chart.current = api;
        candles.current = candleSeries;
        setReady(true);
      })
      .catch(() => {
        // No canvas (tests) or the library failed to load: the frame and legend stay useful.
      });

    return () => {
      disposed = true;
      chart.current?.remove();
      chart.current = null;
      candles.current = null;
      volume.current = null;
      markerApi.current = null;
      priceLines.current = [];
      seriesMap.clear();
      setReady(false);
    };
    // Overlays, levels and markers are compared by content below, not by identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars, theme, hasVolume, JSON.stringify(overlays.map((o) => o.key)), JSON.stringify(markers)]);

  // Price levels: drawn on the candle series, redrawn when they change or are switched off.
  const levelKey = JSON.stringify(levels);
  useEffect(() => {
    const series = candles.current;
    if (!ready || !series) return;
    for (const line of priceLines.current) series.removePriceLine(line);
    priceLines.current = showLevels
      ? levels
          .filter((level) => level.price > 0)
          .map((level) =>
            series.createPriceLine({
              price: level.price,
              color: LEVEL_COLOR[level.tone],
              lineWidth: level.tone === "support" || level.tone === "resistance" ? 1 : 2,
              lineStyle: level.tone === "support" || level.tone === "resistance" ? 3 : 2,
              axisLabelVisible: true,
              title: level.label,
            }),
          )
      : [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, showLevels, levelKey]);

  useEffect(() => {
    if (!ready) return;
    volume.current?.applyOptions({ visible: showVolume });
    candles.current
      ?.priceScale()
      .applyOptions({ scaleMargins: { top: 0.14, bottom: showVolume && hasVolume ? 0.22 : 0.06 } });
    for (const [key, series] of lines.current) series.applyOptions({ visible: !hidden.has(key) });
  }, [ready, showVolume, hidden, hasVolume]);

  useEffect(() => {
    const api = chart.current;
    if (!ready || !api) return;
    const span = RANGES.find((item) => item.key === range)?.bars;
    if (span === undefined || span >= bars.length) {
      api.timeScale().fitContent();
    } else {
      api.timeScale().setVisibleLogicalRange({ from: bars.length - span, to: bars.length + 2 });
    }
  }, [ready, range, bars.length]);

  if (bars.length < 2) {
    return <p className="text-sm text-muted-foreground">Not enough bars to draw a chart.</p>;
  }

  const index = hover ?? bars.length - 1;
  const bar = bars[index];
  const previous = index > 0 ? bars[index - 1] : null;
  const change = previous ? (bar.close / previous.close - 1) * 100 : null;
  const up = bar.close >= bar.open;

  return (
    <figure className={cn("grid min-w-0 gap-2", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Visible range">
          {[...ranges.map((item) => item.key), "All" as const].map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setRange(key)}
              aria-pressed={range === key}
              className={cn(
                "rounded-md px-2 py-1 text-xs font-medium tabular-nums transition-colors",
                range === key
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {key}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setRange("All");
              chart.current?.timeScale().fitContent();
            }}
            className="ml-1 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Fit the whole history"
            title="Fit the whole history"
          >
            <Maximize2 className="size-3.5" />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Chart layers">
          {overlays.map((overlay) => (
            <Toggle
              key={overlay.key}
              on={!hidden.has(overlay.key)}
              color={overlay.color}
              onClick={() =>
                setHidden((current) => {
                  const next = new Set(current);
                  if (next.has(overlay.key)) next.delete(overlay.key);
                  else next.add(overlay.key);
                  return next;
                })
              }
            >
              {overlay.label}
            </Toggle>
          ))}
          {hasVolume ? (
            <Toggle on={showVolume} onClick={() => setShowVolume((value) => !value)}>
              Volume
            </Toggle>
          ) : null}
          {levels.length > 0 ? (
            <Toggle on={showLevels} onClick={() => setShowLevels((value) => !value)}>
              Levels
            </Toggle>
          ) : null}
        </div>
      </div>

      <div className="relative min-w-0 overflow-hidden rounded-lg border bg-card">
        <div
          className="pointer-events-none absolute left-3 top-2 z-10 max-w-[calc(100%-5rem)] flex flex-wrap gap-x-3 gap-y-0.5 text-xs tabular-nums"
          aria-live="off"
          data-testid="chart-legend"
        >
          <span className="font-medium text-foreground">{bar.date}</span>
          <span className="text-muted-foreground">
            O <span className="text-foreground">{formatNumber(bar.open)}</span>
          </span>
          <span className="text-muted-foreground">
            H <span className="text-foreground">{formatNumber(bar.high)}</span>
          </span>
          <span className="text-muted-foreground">
            L <span className="text-foreground">{formatNumber(bar.low)}</span>
          </span>
          <span className="text-muted-foreground">
            C{" "}
            <span
              className={
                up ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
              }
            >
              {formatNumber(bar.close)}
            </span>
          </span>
          {change !== null ? (
            <span
              className={
                change >= 0
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-rose-600 dark:text-rose-400"
              }
            >
              {change >= 0 ? "+" : ""}
              {change.toFixed(2)}%
            </span>
          ) : null}
          {hasVolume ? (
            <span className="text-muted-foreground">
              Vol <span className="text-foreground">{formatVolume(bar.volume)}</span>
            </span>
          ) : null}
          {overlays
            .filter((overlay) => !hidden.has(overlay.key))
            .map((overlay) => (
              <span key={overlay.key} style={{ color: overlay.color }}>
                {overlay.label} {formatNumber(overlay.values[index])}
              </span>
            ))}
        </div>
        <div
          ref={container}
          style={{ height }}
          className="w-full"
          role="img"
          aria-label={`${label} from ${bars[0].date} to ${bars[bars.length - 1].date}, last close ${formatNumber(
            bars[bars.length - 1].close,
          )}${levels.map((level) => `, ${level.label} ${formatNumber(level.price)}`).join("")}`}
        />
      </div>
      <figcaption className="text-xs text-muted-foreground">
        Scroll to zoom, drag to pan, hover for the day&apos;s prices. Charts by TradingView
        lightweight-charts.
      </figcaption>
    </figure>
  );
}

function Toggle({
  on,
  color,
  onClick,
  children,
}: {
  on: boolean;
  color?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-colors",
        on ? "bg-muted text-foreground" : "text-muted-foreground opacity-60 hover:opacity-100",
      )}
    >
      {color ? (
        <span className="size-2 rounded-full" style={{ backgroundColor: color }} aria-hidden />
      ) : null}
      {children}
    </button>
  );
}
