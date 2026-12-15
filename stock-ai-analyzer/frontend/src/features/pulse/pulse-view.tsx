"use client";

import Link from "next/link";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMe } from "@/features/auth/queries";
import { VerdictBadge } from "@/features/market/trade-read";
import { formatDate, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { UserSettings } from "@/lib/api/types";

import { MarketFilterNote } from "./market-filter";
import { quickTrendCap, sizePosition, usePulse } from "./queries";
import type {
  AlignedStock,
  ClosedTrade,
  Mover,
  Pulse,
  PulseWindow,
  QuickTrade,
  ReviewStats,
  Scorecard,
  SetupHealth,
  TradeAction,
} from "./types";

const npr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const whole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

function money(value: number): string {
  return npr.format(value);
}

/** Signed percentage, with the sign as a glyph so direction never relies on colour alone. */
function pct(value: number): string {
  const sign = value > 0 ? "▲ +" : value < 0 ? "▼ " : "";
  return `${sign}${value.toFixed(2)}%`;
}

function tone(value: number): string {
  if (value > 0) return "text-emerald-700 dark:text-emerald-300";
  if (value < 0) return "text-rose-700 dark:text-rose-300";
  return "text-muted-foreground";
}

function r(value: number | null): string {
  if (value === null) return "—";
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}R`;
}

function millions(value: number): string {
  return `${(value / 1e6).toFixed(1)}M`;
}

const ACTION_LABEL: Record<TradeAction, string> = {
  buy_next_open: "Buy at next open",
  hold: "Hold",
  sell_next_open: "Sell at next open",
};

const ACTION_TONE: Record<TradeAction, string> = {
  buy_next_open: "border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  hold: "border-sky-600/40 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  sell_next_open: "border-rose-600/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
};

const REASON_LABEL: Record<ClosedTrade["reason"], string> = {
  stop: "Stopped",
  target: "Target",
  time: "Time exit",
};

export function PulseView() {
  const pulse = usePulse();
  const me = useMe();
  const settings = (me.data?.settings ?? {}) as UserSettings;

  if (pulse.isPending) {
    return (
      <div className="grid gap-3">
        {Array.from({ length: 4 }).map((_, index) => (
          <Skeleton key={index} className="h-28 w-full" />
        ))}
      </div>
    );
  }

  if (pulse.isError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Could not load the market pulse</AlertTitle>
        <AlertDescription>{pulse.error.message}</AlertDescription>
      </Alert>
    );
  }

  if (pulse.data === null) {
    return (
      <Alert>
        <AlertTitle>No pulse yet</AlertTitle>
        <AlertDescription>
          It is built after each evening&apos;s price sync. To build it now, run{" "}
          <code>php artisan market:pulse</code>.
        </AlertDescription>
      </Alert>
    );
  }

  const { data, meta } = pulse.data;

  return (
    <div className="grid gap-8">
      <p className="text-xs text-muted-foreground">
        Prices through {formatDate(data.as_of, "UTC")} · {data.stocks} ordinary shares · built{" "}
        {meta.built_at ? formatDateTime(meta.built_at) : "—"}
      </p>

      <QuickTrendSection pulse={data} settings={settings} health={meta.health} />

      <section className="grid gap-3" aria-labelledby="windows-heading">
        <div>
          <h2 id="windows-heading" className="text-lg font-semibold">
            Where the money is going
          </h2>
          <p className="text-sm text-muted-foreground">
            The market, its sectors and its strongest and weakest liquid shares, over the last
            session, five sessions and twenty sessions.
          </p>
        </div>
        <Tabs defaultValue="day">
          <TabsList>
            {data.windows.map((window) => (
              <TabsTrigger key={window.key} value={window.key}>
                {window.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {data.windows.map((window) => (
            <TabsContent key={window.key} value={window.key}>
              <WindowPanel window={window} />
            </TabsContent>
          ))}
        </Tabs>
      </section>

      <AlignedSection rows={data.aligned} />
    </div>
  );
}

// --------------------------------------------------------------------------- quick trend

function QuickTrendSection({
  pulse,
  settings,
  health,
}: {
  pulse: Pulse;
  settings: UserSettings;
  health: SetupHealth | undefined;
}) {
  const paused = health?.status === "paused";
  const market = pulse.market_filter;
  const cap = quickTrendCap(market);
  const selling = pulse.open_trades.filter((trade) => trade.action === "sell_next_open");
  const holding = pulse.open_trades.filter((trade) => trade.action === "hold");

  return (
    <section className="grid gap-4" aria-labelledby="quick-heading">
      <div>
        <h2 id="quick-heading" className="text-lg font-semibold">
          Quick trend: what to do at the next open
        </h2>
        <p className="max-w-3xl text-sm text-muted-foreground">{pulse.setup.summary}</p>
      </div>

      {health ? <HealthPanel health={health} /> : null}
      {market ? <MarketFilterNote filter={market} className="rounded-md border px-3 py-2" /> : null}

      <TradeGroup
        title={paused ? "New signals (watch only)" : "New signals"}
        empty="No new signal today. Sitting out is a position."
        trades={pulse.signals}
        settings={settings}
        watchOnly={paused}
        cap={cap}
        weakMarket={market?.status === "weak"}
      />
      <TradeGroup
        title="Sell these"
        empty="Nothing to sell."
        trades={selling}
        settings={settings}
      />
      <TradeGroup
        title="Running trades"
        empty="No quick-trend trade is running."
        trades={holding}
        settings={settings}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <ClosedTrades trades={pulse.closed_trades} record={pulse.track_record} />
        <section className="rounded-md border p-3 text-sm">
          <h3 className="font-medium">The rules, and how they were tested</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
            {pulse.setup.rules.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">{pulse.setup.tested}</p>
        </section>
      </div>
    </section>
  );
}

function TradeGroup({
  title,
  empty,
  trades,
  settings,
  watchOnly = false,
  cap,
  weakMarket = false,
}: {
  title: string;
  empty: string;
  trades: QuickTrade[];
  settings: UserSettings;
  watchOnly?: boolean;
  cap?: number;
  weakMarket?: boolean;
}) {
  return (
    <section className="rounded-md border">
      <header className="flex items-baseline justify-between border-b px-3 py-2">
        <h3 className="text-sm font-medium">{title}</h3>
        <span className="text-xs tabular-nums text-muted-foreground">{trades.length}</span>
      </header>
      {trades.length === 0 ? (
        <p className="px-3 py-3 text-xs text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y">
          {trades.map((trade) => (
            <TradeRow
              key={`${trade.symbol}-${trade.signal_date}`}
              trade={trade}
              settings={settings}
              watchOnly={watchOnly}
              cap={cap}
              weakMarket={weakMarket}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function TradeRow({
  trade,
  settings,
  watchOnly,
  cap,
  weakMarket,
}: {
  trade: QuickTrade;
  settings: UserSettings;
  watchOnly: boolean;
  cap?: number;
  weakMarket: boolean;
}) {
  const isNew = trade.action === "buy_next_open";
  const price = trade.entry ?? trade.reference_close;
  const sizing = isNew
    ? sizePosition(
        trade.risk_per_share,
        price,
        settings.account_size,
        settings.risk_per_trade_pct,
        settings.max_position_pct,
        cap,
      )
    : null;

  return (
    <li className="grid gap-2 px-3 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link href={`/stocks/${trade.symbol}`} className="font-medium hover:underline">
          {trade.symbol}
        </Link>
        {isNew && watchOnly ? (
          <Badge variant="outline">Watch only</Badge>
        ) : (
          <Badge variant="outline" className={ACTION_TONE[trade.action]}>
            {ACTION_LABEL[trade.action]}
          </Badge>
        )}
        {trade.breakeven ? <Badge variant="outline">Stop at entry</Badge> : null}
        {trade.read_verdict ? (
          <VerdictBadge verdict={trade.read_verdict} title={trade.read_headline} />
        ) : null}
        <span className="text-xs text-muted-foreground">
          {trade.sector ?? ""} · signal {formatDate(trade.signal_date, "UTC")}
        </span>
      </div>

      <p className="text-sm">{trade.advice}</p>
      {trade.read_headline &&
      trade.read_verdict !== "opportunity" &&
      trade.read_verdict !== "neutral" ? (
        <p className="text-xs text-muted-foreground">
          {trade.read_headline}{" "}
          <Link href={`/stocks/${trade.symbol}`} className="underline">
            Why
          </Link>
        </p>
      ) : null}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4 lg:grid-cols-6">
        <Stat label={isNew ? "Last close" : "Entry"} value={money(price)} />
        <Stat label="Stop" value={money(trade.stop)} />
        <Stat label="Target" value={money(trade.target)} />
        <Stat
          label="Risk"
          value={`${trade.risk_pct.toFixed(2)}% (${money(trade.risk_per_share)}/sh)`}
        />
        {isNew ? (
          <>
            <Stat label="Volume" value={`${trade.volume_ratio.toFixed(1)}× avg`} />
            <Stat
              label="Month / quarter"
              value={`${pct(trade.month_return_pct)} / ${pct(trade.quarter_return_pct)}`}
            />
          </>
        ) : (
          <>
            <Stat label="Last close" value={money(trade.last_close)} />
            <Stat label="Now" value={`${r(trade.r_now)} · ${trade.sessions_left} sessions left`} />
          </>
        )}
      </dl>

      {isNew && watchOnly ? (
        <p className="text-xs text-muted-foreground">
          The setup is paused after a losing year, so this is shown for watching, not buying.
        </p>
      ) : isNew ? (
        <p className="text-xs text-muted-foreground">
          {sizing
            ? sizing.shares > 0
              ? `Size: ${whole.format(sizing.shares)} shares ≈ NPR ${whole.format(sizing.value)}, NPR ${whole.format(sizing.atRisk)} at risk (${sizing.riskPct}% of your account${weakMarket ? ", half size for a weak market" : ""}).`
              : "Your risk budget is too small for one board lot at this stop."
            : "Set your account size in Settings to see how many shares to buy."}
        </p>
      ) : null}
    </li>
  );
}

/** The re-test's split by NEPSE backdrop on each signal day (P7-13c). */
const MARKET_SIDE: Record<string, string> = {
  strong: "index up",
  weak: "index down",
  unknown: "no index",
};

const HEALTH_LABEL: Record<SetupHealth["status"], string> = {
  active: "Still paying",
  paused: "Paused",
  unreviewed: "Not re-tested yet",
};

const HEALTH_TONE: Record<SetupHealth["status"], string> = {
  active: "border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  paused: "border-rose-600/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  unreviewed: "border-muted-foreground/30 bg-muted text-muted-foreground",
};

/** The weekly and monthly re-tests: is the setup still paying on recent history? */
function HealthPanel({ health }: { health: SetupHealth }) {
  return (
    <section className="rounded-md border text-sm" aria-labelledby="health-heading">
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <h3 id="health-heading" className="font-medium">
          Setup check
        </h3>
        <Badge variant="outline" className={HEALTH_TONE[health.status]}>
          {HEALTH_LABEL[health.status]}
        </Badge>
        <span className="text-xs text-muted-foreground">{health.reason}</span>
      </header>
      <div className="grid gap-4 p-3 sm:grid-cols-2">
        <ReviewColumn
          title="Weekly re-test"
          empty="Runs every Friday evening."
          review={health.weekly}
        />
        <ReviewColumn
          title="Monthly re-test"
          empty="Runs on the 1st of each month."
          review={health.monthly}
          byYear
        />
      </div>
    </section>
  );
}

function ReviewColumn({
  title,
  empty,
  review,
  byYear = false,
}: {
  title: string;
  empty: string;
  review: ReviewStats | null;
  byYear?: boolean;
}) {
  if (review === null) {
    return (
      <div>
        <h4 className="text-xs font-medium">{title}</h4>
        <p className="text-xs text-muted-foreground">{empty}</p>
      </div>
    );
  }
  return (
    <div className="grid gap-1">
      <h4 className="text-xs font-medium">
        {title}: {review.label}{" "}
        <span className="font-normal text-muted-foreground">
          ({formatDate(review.starts_on, "UTC")} to {formatDate(review.as_of, "UTC")})
        </span>
      </h4>
      <dl className="grid grid-cols-3 gap-x-4 gap-y-1 text-xs">
        <Stat label="Trades" value={whole.format(review.trades)} />
        <Stat
          label="Winners"
          value={review.win_rate === null ? "—" : `${review.win_rate.toFixed(0)}%`}
        />
        <Stat label="Average" value={r(review.average_r)} />
        <Stat label="Total" value={r(review.total_r)} />
        <Stat
          label="Profit factor"
          value={review.profit_factor === null ? "—" : review.profit_factor.toFixed(2)}
        />
        <Stat label="Months up" value={`${review.months_positive} of ${review.months}`} />
      </dl>
      {review.by_market && review.by_market.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          By market:{" "}
          {review.by_market.map((side) => (
            <span key={side.period} className={cn("mr-2 tabular-nums", tone(side.total_r))}>
              {MARKET_SIDE[side.period] ?? side.period} {r(side.average_r)} ({whole.format(side.trades)})
            </span>
          ))}
        </p>
      ) : null}
      {byYear && review.by_year.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          By year:{" "}
          {review.by_year.map((year) => (
            <span key={year.period} className={cn("mr-2 tabular-nums", tone(year.total_r))}>
              {year.period} {r(year.average_r)}
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function ClosedTrades({ trades, record }: { trades: ClosedTrade[]; record: Scorecard }) {
  return (
    <section className="rounded-md border text-sm">
      <header className="border-b px-3 py-2">
        <h3 className="font-medium">Finished in the last 20 sessions</h3>
        <p className="text-xs text-muted-foreground">
          Last ~6 months: <ScoreLine card={record} />
        </p>
      </header>
      {trades.length === 0 ? (
        <p className="px-3 py-3 text-xs text-muted-foreground">No trade finished recently.</p>
      ) : (
        <table className="w-full text-xs">
          <thead className="text-muted-foreground">
            <tr className="text-left">
              <th className="px-3 py-1 font-normal">Stock</th>
              <th className="px-3 py-1 font-normal">Exit</th>
              <th className="px-3 py-1 font-normal">How</th>
              <th className="px-3 py-1 text-right font-normal">Result</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {trades.map((trade) => (
              <tr key={`${trade.symbol}-${trade.signal_date}`}>
                <td className="px-3 py-1 font-medium">{trade.symbol}</td>
                <td className="px-3 py-1">{formatDate(trade.exit_date, "UTC")}</td>
                <td className="px-3 py-1">{REASON_LABEL[trade.reason]}</td>
                <td className={cn("px-3 py-1 text-right tabular-nums", tone(trade.r_net))}>
                  {r(trade.r_net)} ({pct(trade.return_pct)})
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function ScoreLine({ card }: { card: Scorecard }) {
  if (card.trades === 0) return <span>no finished trades</span>;
  return (
    <span className="tabular-nums">
      {card.trades} trades, {card.win_rate?.toFixed(0)}% winners, average {r(card.average_r)}, total{" "}
      {r(card.total_r)}
    </span>
  );
}

// --------------------------------------------------------------------------- windows

function WindowPanel({ window }: { window: PulseWindow }) {
  const { market } = window;
  const total = Math.max(1, market.advancers + market.decliners + market.unchanged);
  const strongest = window.sectors.slice(0, 6);
  const weakest = window.sectors.length > 9 ? window.sectors.slice(-3).reverse() : [];

  return (
    <div className="grid gap-4 pt-2">
      <div className="grid gap-3 sm:grid-cols-3">
        <Figure
          label="Typical share"
          value={pct(market.median_return_pct)}
          tone={tone(market.median_return_pct)}
          note={`since the close of ${formatDate(window.start, "UTC")}`}
        />
        <Figure
          label="Breadth"
          value={`${market.breadth_pct.toFixed(0)}% rising`}
          tone={tone(market.breadth_pct - 50)}
          note={`${market.advancers} up · ${market.decliners} down · ${market.unchanged} flat`}
        />
        <Figure
          label="Quick-trend trades finished"
          value={window.scorecard.trades === 0 ? "None" : r(window.scorecard.total_r)}
          tone={tone(window.scorecard.total_r)}
          note={
            window.scorecard.trades === 0
              ? "no exits in this window"
              : `${window.scorecard.trades} trades, ${window.scorecard.wins} won`
          }
        />
      </div>

      <div
        className="flex h-2 overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={`${market.advancers} rising, ${market.decliners} falling, ${market.unchanged} flat`}
      >
        <div className="bg-emerald-500" style={{ width: `${(market.advancers / total) * 100}%` }} />
        <div
          className="bg-muted-foreground/30"
          style={{ width: `${(market.unchanged / total) * 100}%` }}
        />
        <div className="bg-rose-500" style={{ width: `${(market.decliners / total) * 100}%` }} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="rounded-md border text-sm">
          <h3 className="border-b px-3 py-2 font-medium">Sectors</h3>
          <ul className="divide-y text-xs">
            {[...strongest, ...weakest].map((sector, index) => (
              <li
                key={sector.sector}
                className={cn(
                  "flex items-center justify-between gap-2 px-3 py-1.5",
                  index === strongest.length && "border-t-2",
                )}
              >
                <span>
                  {sector.sector}{" "}
                  <span className="text-muted-foreground">
                    ({sector.advancers}/{sector.stocks} up)
                  </span>
                </span>
                <span className={cn("tabular-nums", tone(sector.median_return_pct))}>
                  {pct(sector.median_return_pct)}
                </span>
              </li>
            ))}
          </ul>
        </section>
        <MoverList title="Strongest" movers={window.gainers} />
        <MoverList title="Weakest" movers={window.losers} />
      </div>
    </div>
  );
}

function Figure({
  label,
  value,
  tone: toneClass,
  note,
}: {
  label: string;
  value: string;
  tone: string;
  note: string;
}) {
  return (
    <div className="rounded-md border px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("text-xl font-semibold tabular-nums", toneClass)}>{value}</div>
      <div className="text-xs text-muted-foreground">{note}</div>
    </div>
  );
}

function MoverList({ title, movers }: { title: string; movers: Mover[] }) {
  return (
    <section className="rounded-md border text-sm">
      <h3 className="border-b px-3 py-2 font-medium">
        {title}{" "}
        <span className="text-xs font-normal text-muted-foreground">(turnover ≥ NPR 2M/day)</span>
      </h3>
      {movers.length === 0 ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">None.</p>
      ) : (
        <ul className="divide-y text-xs">
          {movers.map((mover) => (
            <li key={mover.symbol} className="flex items-center justify-between gap-2 px-3 py-1.5">
              <Link href={`/stocks/${mover.symbol}`} className="font-medium hover:underline">
                {mover.symbol}
              </Link>
              <span className="text-muted-foreground tabular-nums">{money(mover.close)}</span>
              <span className={cn("tabular-nums", tone(mover.return_pct))}>
                {pct(mover.return_pct)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// --------------------------------------------------------------------------- aligned

function AlignedSection({ rows }: { rows: AlignedStock[] }) {
  return (
    <section className="grid gap-3" aria-labelledby="aligned-heading">
      <div>
        <h2 id="aligned-heading" className="text-lg font-semibold">
          Rising on every timeframe
        </h2>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Up on the day, the week, the month and the quarter, and liquid. This is the pool where
          quick trends start: watch these for the next dip-and-turn signal, not for chasing
          today&apos;s price.
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No share is rising on every timeframe today.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full min-w-[36rem] text-xs">
            <thead className="text-muted-foreground">
              <tr className="text-left">
                <th className="px-3 py-1.5 font-normal">Stock</th>
                <th className="px-3 py-1.5 text-right font-normal">Close</th>
                <th className="px-3 py-1.5 text-right font-normal">Day</th>
                <th className="px-3 py-1.5 text-right font-normal">Week</th>
                <th className="px-3 py-1.5 text-right font-normal">Month</th>
                <th className="px-3 py-1.5 text-right font-normal">Quarter</th>
                <th className="px-3 py-1.5 text-right font-normal">Turnover/day</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((row) => (
                <tr key={row.symbol}>
                  <td className="px-3 py-1.5">
                    <Link href={`/stocks/${row.symbol}`} className="font-medium hover:underline">
                      {row.symbol}
                    </Link>{" "}
                    <span className="text-muted-foreground">{row.sector ?? ""}</span>
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{money(row.close)}</td>
                  {[row.day_pct, row.week_pct, row.month_pct, row.quarter_pct].map(
                    (value, index) => (
                      <td
                        key={index}
                        className={cn("px-3 py-1.5 text-right tabular-nums", tone(value))}
                      >
                        {pct(value)}
                      </td>
                    ),
                  )}
                  <td className="px-3 py-1.5 text-right tabular-nums">{millions(row.turnover)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
