"use client";

import { Badge } from "@/components/ui/badge";
import { DECISION_LABEL, DECISION_TONE } from "@/features/analysis/display";
import { MarketFilterNote } from "@/features/pulse/market-filter";
import { quickTrendCap, sizePosition, type Sizing } from "@/features/pulse/queries";
import type { MarketFilter } from "@/features/pulse/types";
import { cn } from "@/lib/utils";
import type { MarketScan, ScanPlan, UserSettings } from "@/lib/api/types";

import { count, npr, rMultiple, type PolicyRecord, type QuickTrendView } from "./profile";

const STATE_LABEL: Record<QuickTrendView["state"], string> = {
  signal: "Buy at next open",
  running: "Holding",
  exit: "Sell at next open",
  none: "No entry",
};

const STATE_TONE: Record<QuickTrendView["state"], string> = {
  signal: "border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  running: "border-sky-600/40 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  exit: "border-rose-600/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  none: "border-muted-foreground/30 bg-muted text-muted-foreground",
};

/**
 * The short-term ticket: buy, stop, sell, size, and how often trades like it have won.
 */
export function QuickTrendTicket({
  view,
  settings,
  paused,
  market,
}: {
  view: QuickTrendView;
  settings: UserSettings;
  paused: boolean;
  /** The NEPSE backdrop (P7-13c): halves the size of a new signal in a weak market. */
  market?: MarketFilter | null;
}) {
  const trade = view.trade;
  const isNew = view.state === "signal";
  const cap = quickTrendCap(market);
  const buy = trade ? (trade.entry ?? trade.reference_close) : null;
  const sizing =
    trade && isNew && !paused
      ? sizePosition(
          trade.risk_per_share,
          trade.reference_close,
          settings.account_size,
          settings.risk_per_trade_pct,
          settings.max_position_pct,
          cap,
        )
      : null;
  const ceiling = trade && isNew ? trade.initial_stop / (1 - 0.08) : null;

  return (
    <section className="grid gap-3 rounded-lg border p-4" aria-labelledby="quick-ticket">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="quick-ticket" className="font-semibold">
            Quick trend
          </h2>
          <p className="text-xs text-muted-foreground">
            Short swing: early entry, small stop, out within 15 sessions.
          </p>
        </div>
        <Badge variant="outline" className={paused && isNew ? "" : STATE_TONE[view.state]}>
          {paused && isNew ? "Watch only (setup paused)" : STATE_LABEL[view.state]}
        </Badge>
      </header>

      <p className="text-sm">{view.headline}</p>
      {market ? <MarketFilterNote filter={market} /> : null}

      {trade ? (
        <>
          <dl className="grid grid-cols-3 gap-2">
            <Level
              label={isNew ? "Buy (next open)" : "Bought at"}
              value={npr(buy)}
              note={ceiling ? `skip above ${npr(ceiling)}` : (trade.entry_date ?? undefined)}
              tone="buy"
            />
            <Level
              label="Stop loss"
              value={npr(trade.stop)}
              note={trade.breakeven ? "moved to entry" : "on a daily close"}
              tone="stop"
            />
            <Level
              label="Sell (target)"
              value={npr(trade.target)}
              note="limit order, 3× risk"
              tone="target"
            />
          </dl>
          <p className="text-sm">{trade.advice}</p>
          <p className="text-xs text-muted-foreground">
            Risk {trade.risk_pct.toFixed(2)}% ({npr(trade.risk_per_share)} a share)
            {!isNew
              ? ` · now ${rMultiple(trade.r_now)} · ${trade.sessions_left} sessions left`
              : ""}
          </p>
          {isNew ? (
            <SizeLine
              sizing={sizing}
              paused={paused}
              cap={cap}
              weakMarket={market?.status === "weak"}
            />
          ) : null}
        </>
      ) : null}

      <ProbabilityBox view={view} />

      <details className="rounded-md border px-3 py-2 text-sm" open={view.state === "none"}>
        <summary className="cursor-pointer font-medium">
          Entry rules today: {view.checklist.filter((check) => check.met).length} of{" "}
          {view.checklist.length} met
        </summary>
        <ul className="mt-2 grid gap-1">
          {view.checklist.map((check) => (
            <li key={check.rule} className="flex gap-2 text-xs">
              <span
                aria-hidden
                className={
                  check.met
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }
              >
                {check.met ? "✓" : "✗"}
              </span>
              <span>
                <span className="font-medium">{check.rule}</span>
                <span className="sr-only">{check.met ? " (met)" : " (not met)"}</span>
                <span className="text-muted-foreground"> {check.detail}</span>
              </span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

function ProbabilityBox({ view }: { view: QuickTrendView }) {
  const p = view.probability;
  return (
    <div className="rounded-md border bg-muted/30 px-3 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium">Chance of a winning trade, by our rules</span>
        <span className="text-2xl font-semibold tabular-nums">{p.estimate_pct.toFixed(0)}%</span>
      </div>
      <div
        className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={`Estimate ${p.estimate_pct}%, likely range ${p.low_pct}% to ${p.high_pct}%`}
      >
        <div className="relative h-full">
          <span
            className="absolute h-full rounded-full bg-sky-500/30"
            style={{ left: `${p.low_pct}%`, width: `${Math.max(1, p.high_pct - p.low_pct)}%` }}
          />
          <span className="absolute h-full w-1 bg-sky-600" style={{ left: `${p.estimate_pct}%` }} />
        </div>
      </div>
      <p className="mt-1 text-xs tabular-nums">
        Likely range {p.low_pct.toFixed(0)}–{p.high_pct.toFixed(0)}% · expected{" "}
        {rMultiple(p.expected_r)} a trade · on this stock {p.stock_wins} of {p.stock_trades} won
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        Winners average about +2R and losers about −1R, so the setup can pay with fewer than half
        its trades winning. {p.method}
      </p>
    </div>
  );
}

/**
 * The main engine's swing plan: what its decision is, and where it would buy, stop and sell.
 */
export function SwingTicket({
  scan,
  record,
  settings,
}: {
  scan: MarketScan;
  record: PolicyRecord;
  settings: UserSettings;
}) {
  const plans = (scan.plans ?? []).filter((plan) => plan.direction === "long");
  const plan = plans.find((candidate) => candidate.viable) ?? plans[0] ?? null;
  const isBuy = scan.decision === "buy";
  const factor = plan?.size_factor ?? 1;
  const sizing =
    plan && isBuy
      ? sizePosition(
          plan.entry_price - plan.stop_price,
          plan.entry_price,
          settings.account_size,
          (settings.risk_per_trade_pct ?? 1) * factor,
          settings.max_position_pct,
          null,
          scan.market_context?.max_position_value ?? null,
        )
      : null;
  const odds = plan?.measured_odds ?? null;

  return (
    <section className="grid gap-3 rounded-lg border p-4" aria-labelledby="swing-ticket">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="swing-ticket" className="font-semibold">
            Swing plan
          </h2>
          <p className="text-xs text-muted-foreground">
            The full engine read: structure, levels and risk gates.
          </p>
        </div>
        {scan.decision ? (
          <Badge variant="outline" className={DECISION_TONE[scan.decision]}>
            {DECISION_LABEL[scan.decision]}
          </Badge>
        ) : null}
      </header>

      {scan.decision_rationale ? <p className="text-sm">{scan.decision_rationale}</p> : null}

      {plan ? (
        <>
          <dl className="grid grid-cols-3 gap-2">
            <Level label="Buy" value={npr(plan.entry_price)} note={triggerText(plan)} tone="buy" />
            <Level
              label="Stop loss"
              value={npr(plan.stop_price)}
              note={`${plan.risk_pct.toFixed(2)}% risk`}
              tone="stop"
            />
            <Level
              label={plan.targets.length > 1 ? "Sell (targets)" : "Sell (target)"}
              value={plan.targets.map((target) => npr(target)).join(" · ") || "—"}
              note={`R:R ${plan.rr_net.toFixed(2)} after fees`}
              tone="target"
            />
          </dl>
          <p className="text-xs text-muted-foreground">
            {plan.viable
              ? "This plan clears every risk gate."
              : `Not viable: ${plan.reasons[0] ?? "fails a gate"}`}
            {!plan.viable && plan.viable_at_price !== null
              ? ` It becomes worth taking from about ${npr(plan.viable_at_price)}.`
              : ""}
          </p>
          {isBuy ? (
            <SizeLine sizing={sizing} paused={false} cap={null} note={plan.size_note || null} />
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">No long plan today.</p>
      )}

      {odds ? (
        <div className="rounded-md border bg-muted/30 px-3 py-2" data-testid="measured-odds">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-sm font-medium">Setups like this one won</span>
            <span className="text-2xl font-semibold tabular-nums">
              {(odds.win_rate * 100).toFixed(0)}%
            </span>
          </div>
          <p className="mt-1 text-xs tabular-nums">
            80% range {(odds.win_low * 100).toFixed(0)}–{(odds.win_high * 100).toFixed(0)}% ·
            average {rMultiple(odds.avg_r)} a trade · {count(odds.trades)} backtest trades,{" "}
            {odds.period}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Bucket: {odds.label}. After costs, slippage and tax; a backtest, not a promise.
          </p>
          {odds.live ? <p className="mt-1 text-xs">{odds.live.text}</p> : null}
        </div>
      ) : (
        // Readings made before measured odds existed: the market-wide record is all there is.
        <div className="rounded-md border bg-muted/30 px-3 py-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-sm font-medium">Chance of a winning trade, by our rules</span>
            <span className="text-2xl font-semibold tabular-nums">
              {record.win_rate.toFixed(0)}%
            </span>
          </div>
          <p className="mt-1 text-xs tabular-nums">
            {count(record.trades)} swing BUYs, {record.period} · average{" "}
            {rMultiple(record.average_r)} a trade
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Measured across the whole market, not this stock alone. {record.note}
          </p>
        </div>
      )}
    </section>
  );
}

function triggerText(plan: ScanPlan): string {
  const at = plan.trigger_price !== null ? npr(plan.trigger_price) : npr(plan.entry_price);
  switch (plan.trigger_type) {
    case "close_above":
      return `after a daily close above ${at}`;
    case "touch":
      return `limit order at ${at}`;
    case "immediate":
      return "at the market";
    default:
      return plan.trigger_type.replace(/_/g, " ");
  }
}

function SizeLine({
  sizing,
  paused,
  cap,
  weakMarket = false,
  note = null,
}: {
  sizing: Sizing | null;
  paused: boolean;
  /** Why the swing plan is sized below normal, from the engine; null at full size. */
  note?: string | null;
  /** The setup's risk cap in % of the account, or null for none (the swing plan). */
  cap: number | null;
  weakMarket?: boolean;
}) {
  if (paused) {
    return (
      <p className="text-xs text-muted-foreground">
        Shown for watching only while the setup is paused.
      </p>
    );
  }
  return (
    <p className="rounded-md bg-muted/40 px-3 py-2 text-xs">
      {sizing
        ? sizing.shares > 0
          ? `Size: ${count(sizing.shares)} shares ≈ NPR ${count(sizing.value)}, NPR ${count(sizing.atRisk)} at risk (${sizing.riskPct}% of your account${cap !== null ? `, capped at ${cap}% for this setup${weakMarket ? " while the market is weak" : ""}` : ""}).${note ? ` ${note}.` : ""}`
          : "Your risk budget is too small for one board lot at this stop."
        : "Set your account size in Settings to see how many shares to buy."}
    </p>
  );
}

function Level({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string;
  note?: string;
  tone: "buy" | "stop" | "target";
}) {
  const color = {
    buy: "border-sky-600/40 bg-sky-500/5",
    stop: "border-rose-600/40 bg-rose-500/5",
    target: "border-emerald-600/40 bg-emerald-500/5",
  }[tone];
  return (
    <div className={cn("rounded-md border px-3 py-2", color)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
      {note ? <dd className="text-xs text-muted-foreground">{note}</dd> : null}
    </div>
  );
}
