"use client";

import { useState } from "react";

import { cn } from "@/lib/utils";

import {
  usePreNews,
  usePump,
  type PreNewsEvent,
  type PumpFlag,
  type PumpMarket,
  type PumpReading,
  type PumpResearch,
  type PumpStageKey,
  type PumpStock,
} from "./api";
import { crore, pct, tone } from "./format";
import { Note, Segmented, type PickSymbol } from "./monitor-panels";

/** Plain words for each stage: what it is, and what the study found. */
export const STAGES: Record<
  PumpStageKey,
  { label: string; what: string; tone: string; order: number }
> = {
  distribution: {
    label: "Early buyers selling",
    what: "The brokers who bought before the run are now selling, while the price is still near its high. This is how a pump usually ends.",
    tone: "border-rose-500/60 text-rose-300",
    order: 0,
  },
  collapse: {
    label: "Falling after a run",
    what: "The price is 20% or more below the top of its run.",
    tone: "border-rose-500/40 text-rose-300",
    order: 1,
  },
  markup: {
    label: "Fast run-up",
    what: "The price rose fast on heavy volume (25% in two weeks, or three limit-up days).",
    tone: "border-amber-500/60 text-amber-300",
    order: 2,
  },
  accumulation: {
    label: "Quiet buying",
    what: "A few brokers are collecting the share while the price is still near its low and volume is ordinary.",
    tone: "border-sky-500/50 text-sky-300",
    order: 3,
  },
};

const FLAGS: Record<
  "crossing" | "circular" | "hhi",
  { label: string; what: (f: PumpFlag) => string }
> = {
  crossing: {
    label: "Same broker both sides",
    what: (f) =>
      `${f.value_pct.toFixed(0)}% of the volume had one broker as buyer and seller (the market's top 1% starts at ${f.market_p99_pct.toFixed(0)}%). Often two clients of one broker; sometimes trades that only make volume.`,
  },
  circular: {
    label: "Back-and-forth pair",
    what: (f) =>
      `Brokers ${f.pair?.join(" and ") ?? "?"} sold the share to each other both ways: ${f.value_pct.toFixed(0)}% of the volume (top 1% from ${f.market_p99_pct.toFixed(0)}%).`,
  },
  hhi: {
    label: "Buying in few hands",
    what: (f) =>
      `Buying was unusually concentrated in a few brokers (index ${f.value_pct.toFixed(0)}, top 1% from ${f.market_p99_pct.toFixed(0)}).`,
  },
};

function Caveat({ research }: { research: PumpResearch }) {
  return (
    <p className="border-b border-zinc-800/70 px-3 py-1.5 text-[11px] leading-relaxed text-zinc-500">
      <span className="text-amber-400">Patterns, not proof.</span> A broker trades for many clients,
      so none of this shows who did what or that anything was illegal. Tested {research.tested}:
      after a fast run-up NEPSE shares fell 20%+ within a month {research.collapse_after_markup_pct}
      % of the time (any day: {research.collapse_any_day_pct}%). {research.ride_markup}{" "}
      {research.buy_accumulation} If something looks like manipulation, SEBON takes complaints.
    </p>
  );
}

/** Evidence chips for one reading. */
function Evidence({ r }: { r: PumpReading }) {
  const chips: Array<{ text: string; title?: string; bad?: boolean }> = [];
  const e = r.evidence;
  if (e.run_pct !== undefined) chips.push({ text: `run ${pct(e.run_pct)}` });
  if (e.from_high_pct !== undefined) chips.push({ text: `${pct(e.from_high_pct)} from high` });
  if (e.leaders_selling_days !== undefined && e.leaders_selling_days !== null)
    chips.push({
      text: `early buyers sold ${e.leaders_selling_days} of ${e.leaders_of} days`,
      bad: e.leaders_selling_days >= 3,
    });
  if (e.above_low_pct !== undefined)
    chips.push({ text: `${pct(e.above_low_pct)} above 20-day low` });
  if (e.volume_ratio !== undefined) chips.push({ text: `volume ${e.volume_ratio.toFixed(1)}×` });
  if (r.news_since_run === 0) chips.push({ text: "no company news during the run", bad: true });
  if (r.thin)
    chips.push({ text: "thinly traded", title: `median turnover ${crore(r.turnover_median)}` });
  for (const [key, flag] of Object.entries(r.flags) as Array<[keyof typeof FLAGS, PumpFlag]>) {
    chips.push({ text: FLAGS[key].label, title: FLAGS[key].what(flag), bad: true });
  }
  return (
    <span className="flex flex-wrap gap-1">
      {chips.map((c) => (
        <span
          key={c.text}
          title={c.title}
          className={cn(
            "rounded border px-1 py-px text-[10px]",
            c.bad ? "border-rose-500/40 text-rose-300" : "border-zinc-700 text-zinc-400",
          )}
        >
          {c.text}
        </span>
      ))}
    </span>
  );
}

// ------------------------------------------------------------------------------------- PUMP

export function PumpPanel({ onPick }: { onPick: PickSymbol }) {
  const pump = usePump<PumpMarket>(null);
  const [showQuiet, setShowQuiet] = useState(false);
  if (pump.isPending) return <Note>Reading the pump watch…</Note>;
  if (pump.error) return <Note bad>{pump.error.message}</Note>;
  const d = pump.data;

  const flaggedOnly = d.rows.filter((r) => r.stage === null);
  const groups = (Object.keys(STAGES) as PumpStageKey[])
    .sort((a, b) => STAGES[a].order - STAGES[b].order)
    .map((stage) => ({ stage, rows: d.rows.filter((r) => r.stage === stage) }));

  return (
    <div className="text-xs">
      <Caveat research={d.research} />
      <p className="px-3 pt-2 text-zinc-400">
        Session {d.session}. Click a share to study it. Holding or watching one of these? You get an
        alert when it changes stage.
      </p>
      <div className="space-y-3 p-3">
        {groups.map(({ stage, rows }) => {
          const quiet = stage === "accumulation";
          const shown = quiet && !showQuiet ? rows.slice(0, 8) : rows;
          return (
            <section key={stage}>
              <h3
                className={cn(
                  "mb-0.5 inline-block rounded border px-1.5 text-[11px] font-semibold",
                  STAGES[stage].tone,
                )}
              >
                {STAGES[stage].label} · {rows.length}
              </h3>
              <p className="mb-1 text-[11px] text-zinc-500">{STAGES[stage].what}</p>
              {rows.length === 0 ? (
                <p className="text-zinc-600">None today.</p>
              ) : (
                <ul className="space-y-1">
                  {shown.map((r) => (
                    <Row key={r.symbol} r={r} onPick={onPick} />
                  ))}
                </ul>
              )}
              {quiet && rows.length > 8 ? (
                <button
                  type="button"
                  onClick={() => setShowQuiet((v) => !v)}
                  className="mt-1 text-[11px] text-sky-300 hover:underline"
                >
                  {showQuiet ? "Show fewer" : `Show all ${rows.length}`}
                </button>
              ) : null}
            </section>
          );
        })}
        <section>
          <h3 className="mb-0.5 inline-block rounded border border-zinc-600 px-1.5 text-[11px] font-semibold text-zinc-300">
            Odd trading only · {flaggedOnly.length}
          </h3>
          <p className="mb-1 text-[11px] text-zinc-500">
            No pump-like price move, but the floorsheet showed something rare (top 1% of the
            market). Hover a red chip for what it means.
          </p>
          {flaggedOnly.length === 0 ? (
            <p className="text-zinc-600">None today.</p>
          ) : (
            <ul className="space-y-1">
              {flaggedOnly.map((r) => (
                <Row key={r.symbol} r={r} onPick={onPick} />
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function Row({ r, onPick }: { r: PumpMarket["rows"][number]; onPick: PickSymbol }) {
  return (
    <li className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => onPick(r.symbol)}
        className="w-16 shrink-0 text-left font-mono text-amber-300 hover:underline"
        title={r.name ?? r.symbol}
      >
        {r.symbol}
      </button>
      <span className="w-40 truncate text-zinc-400" title={r.name ?? undefined}>
        {r.name ?? r.sector ?? ""}
      </span>
      <Evidence r={r} />
    </li>
  );
}

// ---------------------------------------------------------------------- BRKR share block

/** The pump check for one share, shown in the BRKR share view. */
export function PumpCheck({ symbol }: { symbol: string }) {
  const pump = usePump<PumpStock>(symbol);
  if (pump.isPending || pump.error) return null;
  const d = pump.data;
  const r = d.current;
  const recent = d.history.filter((h) => h.stage !== null).slice(0, 10);
  return (
    <section aria-label="Pump check" className="rounded border border-zinc-800 bg-zinc-900/40 p-2">
      <p className="text-zinc-300">
        <span className="text-[11px] uppercase tracking-wider text-zinc-500">Pump check</span>{" "}
        {r === null || (r.stage === null && Object.keys(r.flags).length === 0) ? (
          <>Nothing pump-like on {d.session ?? "the latest session"}.</>
        ) : r.stage ? (
          <>
            <b className="text-zinc-100">{STAGES[r.stage].label}.</b> {STAGES[r.stage].what}
          </>
        ) : (
          <>No pump-like price move, but the floorsheet showed something rare.</>
        )}
      </p>
      {r ? (
        <div className="mt-1">
          <Evidence r={r} />
        </div>
      ) : null}
      {r
        ? (Object.entries(r.flags) as Array<[keyof typeof FLAGS, PumpFlag]>).map(([key, flag]) => (
            <p key={key} className="mt-1 text-[11px] text-zinc-400">
              <span className="text-rose-300">{FLAGS[key].label}:</span> {FLAGS[key].what(flag)}
            </p>
          ))
        : null}
      {recent.length > 0 ? (
        <p className="mt-1 text-[11px] text-zinc-500">
          Recent stages:{" "}
          {recent
            .map((h) => `${h.session} ${STAGES[h.stage as PumpStageKey].label.toLowerCase()}`)
            .join(" · ")}
        </p>
      ) : null}
      <p className="mt-1 text-[11px] text-zinc-500">
        Patterns, not proof: a broker trades for many clients. Quiet buying was tested as an entry
        and lost money after costs, so it is not a buy signal.
      </p>
    </section>
  );
}

// -------------------------------------------------------------------------------------- PRE

export function PreNewsPanel({ symbol, onPick }: { symbol: string | null; onPick: PickSymbol }) {
  const [scope, setScope] = useState<"share" | "market">(symbol ? "share" : "market");
  const showShare = scope === "share" && symbol !== null;
  const pre = usePreNews(showShare ? symbol : null);
  return (
    <div className="text-xs">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <Segmented
          options={[
            ...(symbol ? [{ key: "share" as const, label: symbol }] : []),
            { key: "market" as const, label: "All shares" },
          ]}
          value={showShare ? "share" : "market"}
          onChange={setScope}
          label="Scope"
        />
      </div>
      {pre.isPending ? (
        <Note>Reading the news…</Note>
      ) : pre.error ? (
        <Note bad>{pre.error.message}</Note>
      ) : (
        <>
          <p className="border-b border-zinc-800/70 px-3 py-1.5 text-[11px] leading-relaxed text-zinc-500">
            For each headline: how the share moved against NEPSE in the 10 sessions <i>before</i>{" "}
            it, how heavy the volume was, and who bought most. A run before news can mean leaked
            information, but also rumour, a sector move or chance; it never proves insider trading.
            Tested {pre.data.research.tested}: {pre.data.research.summary}
          </p>
          {pre.data.events.length === 0 ? (
            <Note>No linked headlines in the last 120 days.</Note>
          ) : (
            <ul className="divide-y divide-zinc-900 px-3">
              {pre.data.events.map((e) => (
                <EventRow key={`${e.id}-${e.symbol}`} e={e} onPick={onPick} />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function EventRow({ e, onPick }: { e: PreNewsEvent; onPick: PickSymbol }) {
  return (
    <li className="py-1.5">
      <div className="flex flex-wrap items-baseline gap-2">
        <button
          type="button"
          onClick={() => onPick(e.symbol)}
          className="font-mono text-amber-300 hover:underline"
        >
          {e.symbol}
        </button>
        <a
          href={e.url}
          target="_blank"
          rel="noreferrer"
          className="min-w-0 flex-1 truncate text-zinc-200 hover:underline"
          title={e.title}
        >
          {e.title}
        </a>
        <span className="text-[11px] text-zinc-500">{e.published_at.slice(0, 10)}</span>
        {e.worth_a_look ? (
          <span className="rounded border border-rose-500/50 px-1 text-[10px] text-rose-300">
            worth a look
          </span>
        ) : null}
      </div>
      <p className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-400">
        before: <span className={tone(e.pre_abnormal_pct)}>{pct(e.pre_abnormal_pct)}</span> vs NEPSE
        · volume {e.volume_ratio === null ? "—" : `${e.volume_ratio.toFixed(1)}×`} · after (5 days):{" "}
        <span className={tone(e.reaction_pct)}>{pct(e.reaction_pct)}</span>
        {e.top_buyers.length > 0 ? (
          <span className="font-sans">
            {" "}
            · top buyers before:{" "}
            {e.top_buyers.map((b) => `${b.broker_no}${b.name ? ` ${b.name}` : ""}`).join(", ")}
          </span>
        ) : null}
      </p>
    </li>
  );
}
