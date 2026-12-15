"use client";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { BIAS_GLYPH, BIAS_TONE, DECISION_LABEL, DECISION_TONE } from "@/features/analysis/display";
import type { BaseRate, MarketScan, ScanSignal } from "@/lib/api/types";

import {
  edgeOf,
  evidenceWeight,
  hasDirectionalRates,
  percent,
  price,
  signalTypeLabel,
  SIGNAL_GLYPH,
  SIGNAL_TONE,
  titleCase,
  ZONE_EXPLANATION,
  ZONE_LABEL,
  ZONE_TONE,
} from "./display";

/**
 * The engine's whole reading of one stock, in the order a person reads a chart: where the market
 * stands, what could go wrong, what could go right, what it has been worth before, and only then
 * the arithmetic of a trade.
 *
 * Rendered full-width on the stock page, under the trade tickets.
 */
export function ScanReading({ scan }: { scan: MarketScan }) {
  const traps = (scan.signals ?? []).filter((signal) => signal.kind === "trap");
  const opportunities = (scan.signals ?? []).filter((signal) => signal.kind === "opportunity");
  const context = (scan.signals ?? []).filter((signal) => signal.kind === "context");

  return (
    <>
      <PlainEnglishSummary scan={scan} />
      <Standing scan={scan} />

      <Section
        title="Traps"
        blurb="Reasons the obvious read may be the wrong one."
        empty="Nothing structural is working against the read."
        count={traps.length}
      >
        {traps.map((signal, index) => (
          <SignalRow key={`${signal.type}-${index}`} signal={signal} />
        ))}
      </Section>

      <Section
        title="Opportunities"
        blurb="Places the move could be joined, in the direction of the bias."
        empty="No unfilled gaps or untested blocks in the direction of the bias."
        count={opportunities.length}
      >
        {opportunities.map((signal, index) => (
          <SignalRow key={`${signal.type}-${index}`} signal={signal} />
        ))}
      </Section>

      <BaseRates rates={scan.base_rates ?? []} />

      <Plans scan={scan} />

      <Factors scan={scan} />

      {context.length > 0 ? (
        <Section
          title="Context"
          blurb="Real, but neither a trap nor an opening."
          count={context.length}
        >
          {context.map((signal, index) => (
            <SignalRow key={`${signal.type}-${index}`} signal={signal} />
          ))}
        </Section>
      ) : null}

      {scan.warnings && scan.warnings.length > 0 ? (
        <Alert>
          <AlertTitle>Data caveats</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 pl-4">
              {scan.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}

      <p className="text-xs text-muted-foreground">
        Read from {scan.bar_count.toLocaleString()} stored daily bars, engine{" "}
        {scan.engine_version ?? "unknown"}. This is a reading, not advice, and it files no
        prediction — run a full analysis to put it on your record.
      </p>
    </>
  );
}

function PlainEnglishSummary({ scan }: { scan: MarketScan }) {
  const nextDay = scan.outlook?.find((horizon) => horizon.bars === 1);

  if (scan.error_code !== null) {
    return (
      <section
        aria-labelledby="plain-english"
        className="grid gap-2 rounded-md border bg-muted/30 p-3"
      >
        <h3 id="plain-english" className="text-sm font-semibold">
          In plain English
        </h3>
        <p className="text-sm">
          The scanner could not read this stock: {scan.error_message ?? scan.error_code}
        </p>
      </section>
    );
  }

  const direction =
    scan.bias === "bullish"
      ? "Recent price action leans upward."
      : scan.bias === "bearish"
        ? "Recent price action leans downward."
        : "Recent price action does not show a clear direction.";
  const location = scan.range_zone
    ? {
        premium: "The price is near the upper end of its recent range.",
        equilibrium: "The price is around the middle of its recent range.",
        discount: "The price is near the lower end of its recent range.",
      }[scan.range_zone]
    : null;

  return (
    <section
      aria-labelledby="plain-english"
      className="grid gap-2 rounded-md border bg-muted/30 p-3"
    >
      <h3 id="plain-english" className="text-sm font-semibold">
        In plain English
      </h3>
      <p className="text-sm">{direction}</p>
      {location ? <p className="text-sm">{location}</p> : null}
      {scan.decision ? (
        <p className="text-sm">
          The scanner’s current view is {DECISION_LABEL[scan.decision].toLowerCase()}
          {scan.decision_rationale ? `: ${scan.decision_rationale}` : "."}
        </p>
      ) : null}
      <p className="text-sm">
        It found {scan.trap_count} warning {scan.trap_count === 1 ? "sign" : "signs"} and{" "}
        {scan.opportunity_count} possible {scan.opportunity_count === 1 ? "opening" : "openings"}.
        {scan.has_viable_plan
          ? " At least one suggested plan passes the risk and fee checks."
          : " No suggested plan currently passes the risk and fee checks."}
      </p>
      <div className="rounded-md border bg-background px-3 py-2">
        <p className="text-sm font-medium">What happened on the next trading day before?</p>
        {hasDirectionalRates(nextDay) ? (
          <p className="mt-1 text-sm">
            Across {nextDay.sample.toLocaleString()} completed historical days, the price closed
            higher {percent(nextDay.up_rate)}, lower {percent(nextDay.down_rate)}, and unchanged{" "}
            {percent(nextDay.flat_rate)} of the time.
          </p>
        ) : (
          <p className="mt-1 text-sm">
            {nextDay?.up_rate !== null &&
            nextDay?.up_rate !== undefined &&
            (nextDay.down_rate === null ||
              nextDay.down_rate === undefined ||
              nextDay.flat_rate === null ||
              nextDay.flat_rate === undefined)
              ? "This saved scan has an older outcome breakdown. Run the scanner again to show higher, lower, and unchanged rates."
              : nextDay
                ? `There are ${nextDay.sample.toLocaleString()} past days, but not enough data to show reliable rates.`
                : "A next-day history rate is not available for this scan yet. Run the scanner again to update it."}
          </p>
        )}
        <p className="mt-1 text-xs text-muted-foreground">
          These are past price movements for this stock, not a forecast of this setup or guaranteed
          profit odds. Fees and your entry price can change the result.
        </p>
      </div>
    </section>
  );
}

function Standing({ scan }: { scan: MarketScan }) {
  return (
    <section className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {scan.bias ? (
          <Badge variant="outline" className={cn("gap-1", BIAS_TONE[scan.bias])}>
            <span aria-hidden>{BIAS_GLYPH[scan.bias]}</span>
            {titleCase(scan.bias)}
          </Badge>
        ) : null}
        {scan.decision ? (
          <Badge variant="outline" className={DECISION_TONE[scan.decision]}>
            {DECISION_LABEL[scan.decision]}
          </Badge>
        ) : null}
        {scan.range_zone ? (
          <Badge variant="outline" className={ZONE_TONE[scan.range_zone]}>
            {ZONE_LABEL[scan.range_zone]}
            {scan.range_position !== null ? ` · ${percent(scan.range_position)} up range` : ""}
          </Badge>
        ) : null}
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
        <Stat label="Last price" value={price(scan.last_price)} />
        <Stat label="Structure" value={scan.structure ? titleCase(scan.structure) : "—"} />
        <Stat
          label="Last event"
          value={scan.last_event ? titleCase(scan.last_event.replace(/_/g, " ")) : "—"}
        />
      </dl>

      {scan.decision_rationale ? (
        <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm">{scan.decision_rationale}</p>
      ) : null}

      {scan.range_zone ? (
        <p className="text-xs text-muted-foreground">{ZONE_EXPLANATION[scan.range_zone]}</p>
      ) : null}

      <div className="rounded-md border px-3 py-2">
        <div className="flex items-baseline justify-between">
          <span className="text-sm font-medium">Setup score</span>
          <span className="text-lg font-semibold tabular-nums">{scan.setup_score ?? "—"}</span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          A rank across the factors below, not a probability. Nothing here says how likely a trade
          is to work; historical rates show only what happened before, not the result of this trade.
        </p>
      </div>
    </section>
  );
}

function BaseRates({ rates }: { rates: BaseRate[] }) {
  if (rates.length === 0) {
    return (
      <Section
        title="What happened before"
        blurb="Every earlier time these signals fired on this symbol."
        empty="Not enough history on this symbol to measure anything honestly."
        count={0}
      />
    );
  }

  const horizon = rates[0]?.horizon_bars;

  return (
    <section className="grid gap-3">
      <header>
        <h3 className="text-sm font-semibold tracking-tight">What happened before</h3>
        <p className="text-xs text-muted-foreground">
          Every earlier time each signal fired on this symbol, raced forward {horizon} bars to a
          barrier one ATR either side. A tie counts as a loss. Unlike the unconditional daily rates,
          these are specific to the signal, but they still describe past outcomes rather than a
          promise about this trade.
        </p>
      </header>

      <div className="grid gap-2">
        {rates.map((rate) => {
          const weight = evidenceWeight(rate);
          const edge = edgeOf(rate);
          return (
            <div key={`${rate.type}-${rate.direction}`} className="rounded-md border px-3 py-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-sm font-medium">
                  {signalTypeLabel(rate.type)}{" "}
                  <span className="text-muted-foreground">({rate.direction})</span>
                </span>
                <span className="text-sm tabular-nums">
                  {percent(rate.favourable_rate, 1)} went its way
                </span>
              </div>

              <div
                className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-muted"
                role="img"
                aria-label={`${rate.favourable} favourable, ${rate.adverse} adverse, ${rate.unresolved} unresolved`}
              >
                <span
                  className="bg-emerald-500/70"
                  style={{ width: `${rate.favourable_rate * 100}%` }}
                />
                <span className="bg-rose-500/70" style={{ width: `${rate.adverse_rate * 100}%` }} />
              </div>

              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span>
                  {rate.favourable} for · {rate.adverse} against · {rate.unresolved} neither ·{" "}
                  <span className="tabular-nums">n={rate.sample_size}</span>
                </span>
                <span className={weight.tone}>{weight.label}</span>
              </div>

              <p className="mt-1 text-xs text-muted-foreground">
                {Math.abs(edge) < 0.05
                  ? "Effectively a coin flip on this symbol: no edge either way."
                  : edge > 0
                    ? `Leaned its way by ${percent(edge, 1)} of occurrences.`
                    : `Leaned against it by ${percent(-edge, 1)} of occurrences.`}
                {rate.median_barrier_pct !== null
                  ? ` Barrier was about ${rate.median_barrier_pct.toFixed(1)}% of price.`
                  : ""}
              </p>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Plans({ scan }: { scan: MarketScan }) {
  const plans = scan.plans ?? [];
  if (plans.length === 0) return null;

  return (
    <Section
      title="Trade plans"
      blurb="Entry, stop and targets, with reward measured after NEPSE fees."
      count={plans.length}
    >
      {plans.map((plan, index) => (
        <div key={`${plan.entry_type}-${index}`} className="rounded-md border px-3 py-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-sm font-medium">
              {titleCase(plan.entry_type)}
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {plan.direction}
              </span>
            </span>
            <Badge
              variant="outline"
              className={plan.viable ? SIGNAL_TONE.opportunity : SIGNAL_TONE.context}
            >
              {plan.viable ? "Viable" : "Not viable"}
            </Badge>
          </div>

          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
            <Stat label="Entry" value={price(plan.entry_price)} />
            <Stat label="Stop" value={price(plan.stop_price)} />
            <Stat
              label={plan.targets.length > 1 ? "Targets" : "Target"}
              value={plan.targets.map((target) => price(target)).join(" · ") || "—"}
            />
            {/* Net is the one that matters: it is what the decision gate reads, after NEPSE fees. */}
            <Stat
              label="R:R net"
              value={`${plan.rr_net.toFixed(2)} (${plan.rr_gross.toFixed(2)} gross)`}
            />
          </dl>

          <p className="mt-2 text-xs text-muted-foreground">
            Risk {plan.risk_pct.toFixed(2)}% · reward {plan.reward_pct.toFixed(2)}% ·{" "}
            {plan.quantity.toLocaleString()} shares, {plan.position_pct.toFixed(1)}% of the account
          </p>

          {plan.reasons.map((reason) => (
            <p key={reason} className="mt-1 text-xs text-muted-foreground">
              {reason}
            </p>
          ))}

          {plan.viable_at_price !== null && !plan.viable ? (
            <p className="mt-1 text-xs text-muted-foreground">
              Would be viable at {price(plan.viable_at_price)}.
            </p>
          ) : null}
        </div>
      ))}
    </Section>
  );
}

function Factors({ scan }: { scan: MarketScan }) {
  const factors = (scan.factors ?? []).filter((factor) => factor.available);
  if (factors.length === 0) return null;

  return (
    <Section
      title="What built the score"
      blurb="Each factor and the weight it carried."
      count={factors.length}
    >
      {factors.map((factor) => (
        <div key={factor.key} className="grid gap-1 rounded-md border px-3 py-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-medium">{factor.label}</span>
            <span className="text-xs tabular-nums text-muted-foreground">
              {percent(factor.effective_weight)} weight
            </span>
          </div>
          {factor.reason ? <p className="text-xs text-muted-foreground">{factor.reason}</p> : null}
        </div>
      ))}
    </Section>
  );
}

function SignalRow({ signal }: { signal: ScanSignal }) {
  const zone =
    signal.price_low !== null &&
    signal.price_high !== null &&
    signal.price_low !== signal.price_high
      ? `${price(signal.price_low)} – ${price(signal.price_high)}`
      : signal.price_low !== null
        ? price(signal.price_low)
        : null;

  return (
    <div className="grid gap-1 rounded-md border px-3 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium">
          <span aria-hidden className="mr-1">
            {SIGNAL_GLYPH[signal.kind]}
          </span>
          {signalTypeLabel(signal.type)}
        </span>
        {zone ? <span className="text-xs tabular-nums text-muted-foreground">{zone}</span> : null}
      </div>
      <p className="text-xs text-muted-foreground">{signal.headline}</p>
    </div>
  );
}

function Section({
  title,
  blurb,
  count,
  empty,
  children,
}: {
  title: string;
  blurb: string;
  count: number;
  empty?: string;
  children?: React.ReactNode;
}) {
  return (
    <section className="grid gap-2">
      <header>
        <h3 className="text-sm font-semibold tracking-tight">
          {title}
          {count > 0 ? <span className="ml-2 text-muted-foreground">{count}</span> : null}
        </h3>
        <p className="text-xs text-muted-foreground">{blurb}</p>
      </header>
      {count === 0 && empty ? (
        <p className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">
          {empty}
        </p>
      ) : (
        <div className="grid gap-2">{children}</div>
      )}
      <Separator className="mt-1" />
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
