"use client";

import { cn } from "@/lib/utils";
import type { ScanLevel } from "@/lib/api/types";
import { formatDate } from "@/lib/format";
import type { ClosedTrade } from "@/features/pulse/types";

import { count, millions, npr, rMultiple, signed, toneOf, type StockProfile } from "./profile";

/** What a professional checks before the chart: how it has moved, where it sits, how it trades. */
export function TraderPanels({ profile, levels }: { profile: StockProfile; levels: ScanLevel[] }) {
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      <Panel title="Performance">
        <dl className="grid grid-cols-3 gap-2 text-sm">
          {profile.performance.map((period) => (
            <div key={period.label}>
              <dt className="text-xs text-muted-foreground">{period.label}</dt>
              <dd className={cn("font-medium tabular-nums", toneOf(period.return_pct))}>
                {signed(period.return_pct)}
              </dd>
            </div>
          ))}
        </dl>
      </Panel>

      <Panel title="52-week range">
        {profile.range_52w ? (
          <div className="grid gap-2 text-sm">
            <div className="flex justify-between text-xs tabular-nums text-muted-foreground">
              <span>Low {npr(profile.range_52w.low)}</span>
              <span>High {npr(profile.range_52w.high)}</span>
            </div>
            <div
              className="relative h-2 rounded-full bg-gradient-to-r from-rose-500/30 via-muted to-emerald-500/30"
              role="img"
              aria-label={`At ${profile.range_52w.position_pct}% of its 52-week range`}
            >
              <span
                className="absolute -top-1 h-4 w-1 rounded bg-foreground"
                style={{ left: `calc(${profile.range_52w.position_pct}% - 2px)` }}
              />
            </div>
            <p className="text-xs">
              {profile.range_52w.from_high_pct.toFixed(1)}% from the high, +
              {profile.range_52w.from_low_pct.toFixed(1)}% from the low.{" "}
              <span className="text-muted-foreground">
                {profile.range_52w.position_pct >= 80
                  ? "Near the top of its year: strength, but little room before old sellers."
                  : profile.range_52w.position_pct <= 20
                    ? "Near the bottom of its year: cheap for a reason until it turns."
                    : "Mid-range."}
              </span>
            </p>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Not enough history.</p>
        )}
      </Panel>

      <Panel title="Trend">
        <ul className="grid grid-cols-2 gap-1 text-xs">
          <Check
            label="Above 21-day"
            value={profile.trend.above_ema21}
            extra={npr(profile.trend.ema21)}
          />
          <Check
            label="Above 50-day"
            value={profile.trend.above_ema50}
            extra={npr(profile.trend.ema50)}
          />
          <Check
            label="Above 200-day"
            value={profile.trend.above_ema200}
            extra={npr(profile.trend.ema200)}
          />
          <Check label="50-day over 200-day" value={profile.trend.golden_alignment} />
        </ul>
        <p className="mt-2 text-xs">
          <span className="font-medium tabular-nums">
            RSI {profile.trend.rsi14?.toFixed(0) ?? "—"}
          </span>{" "}
          <span className="text-muted-foreground">{profile.trend.summary}</span>
        </p>
      </Panel>

      <Panel title="Volatility">
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <Stat
            label="Normal day's range (ATR)"
            value={`${npr(profile.volatility.atr)} (${profile.volatility.atr_pct?.toFixed(2) ?? "—"}%)`}
          />
          <Stat
            label="Typical daily move"
            value={`±${profile.volatility.daily_move_pct?.toFixed(2) ?? "—"}%`}
          />
          <Stat
            label="Worst fall in a year"
            value={`${profile.volatility.max_drawdown_1y_pct?.toFixed(1) ?? "—"}%`}
          />
        </dl>
        <p className="mt-2 text-xs text-muted-foreground">
          A stop closer than one ATR is inside normal daily noise.
        </p>
      </Panel>

      <Panel title="Liquidity">
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <Stat label="Turnover a day" value={millions(profile.liquidity.average_turnover)} />
          <Stat label="Shares a day" value={count(profile.liquidity.average_volume)} />
          <Stat
            label="Volume today"
            value={
              profile.liquidity.volume_ratio === null
                ? "—"
                : `${profile.liquidity.volume_ratio.toFixed(2)}× average`
            }
          />
          <Stat
            label="Days without a trade (of 20)"
            value={String(profile.liquidity.sessions_without_trade)}
          />
        </dl>
        <p className="mt-2 text-xs text-muted-foreground">
          {profile.liquidity.average_turnover < 2e6
            ? "Thin: under NPR 2M a day, getting in and out at your price is hard."
            : "Liquid enough to get in and out near the quoted price."}
        </p>
      </Panel>

      <Panel title="Key levels">
        <KeyLevels levels={levels} price={profile.last_close} />
      </Panel>
    </div>
  );
}

function KeyLevels({ levels, price }: { levels: ScanLevel[]; price: number }) {
  const zones = levels.filter((level) => level.type === "support" || level.type === "resistance");
  const above = zones
    .filter((level) => level.price_low > price)
    .sort((a, b) => a.price_low - b.price_low)
    .slice(0, 3);
  const below = zones
    .filter((level) => level.price_high < price)
    .sort((a, b) => b.price_high - a.price_high)
    .slice(0, 3);

  if (above.length === 0 && below.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        No support or resistance zones in the reading.
      </p>
    );
  }

  const row = (level: ScanLevel, side: "above" | "below") => {
    const edge = side === "above" ? level.price_low : level.price_high;
    return (
      <li
        key={`${level.type}-${level.price_low}`}
        className="flex justify-between gap-2 text-xs tabular-nums"
      >
        <span>
          {side === "above" ? "Resistance" : "Support"} {npr(level.price_low)}
          {level.price_high !== level.price_low ? `–${npr(level.price_high)}` : ""}
        </span>
        <span className="text-muted-foreground">
          {(((edge - price) / price) * 100).toFixed(1)}% · {level.touches ?? "?"} touches
        </span>
      </li>
    );
  };

  return (
    <ul className="grid gap-1">
      {[...above].reverse().map((level) => row(level, "above"))}
      <li className="border-y py-1 text-center text-xs font-medium tabular-nums">
        Now {npr(price)}
      </li>
      {below.map((level) => row(level, "below"))}
    </ul>
  );
}

export function QuickTrendHistory({ trades }: { trades: ClosedTrade[] }) {
  if (trades.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        The quick-trend setup has not traded this stock yet.
      </p>
    );
  }
  const reason = { stop: "Stopped", target: "Target hit", time: "Time exit" } as const;
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full min-w-[36rem] text-xs">
        <thead className="text-muted-foreground">
          <tr className="text-left">
            <th className="px-3 py-1.5 font-normal">Signal</th>
            <th className="px-3 py-1.5 font-normal">Exit</th>
            <th className="px-3 py-1.5 text-right font-normal">Bought</th>
            <th className="px-3 py-1.5 text-right font-normal">Sold</th>
            <th className="px-3 py-1.5 font-normal">How</th>
            <th className="px-3 py-1.5 text-right font-normal">Result</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {trades.map((trade) => (
            <tr key={trade.signal_date}>
              <td className="px-3 py-1.5">{formatDate(trade.signal_date, "UTC")}</td>
              <td className="px-3 py-1.5">{formatDate(trade.exit_date, "UTC")}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{npr(trade.entry)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{npr(trade.exit)}</td>
              <td className="px-3 py-1.5">{reason[trade.reason]}</td>
              <td className={cn("px-3 py-1.5 text-right tabular-nums", toneOf(trade.r_net))}>
                {rMultiple(trade.r_net)} ({signed(trade.return_pct)})
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border p-3">
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}

function Check({ label, value, extra }: { label: string; value: boolean | null; extra?: string }) {
  return (
    <li className="flex gap-1">
      <span
        aria-hidden
        className={
          value === null
            ? "text-muted-foreground"
            : value
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-rose-600 dark:text-rose-400"
        }
      >
        {value === null ? "–" : value ? "✓" : "✗"}
      </span>
      <span>
        {label}
        <span className="sr-only">{value === null ? " unknown" : value ? " yes" : " no"}</span>
        {extra ? <span className="text-muted-foreground"> {extra}</span> : null}
      </span>
    </li>
  );
}
