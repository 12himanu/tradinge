"use client";

import { Calculator, NotebookPen } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TradeForm, type TradePrefill } from "@/features/journal/trade-form";
import type { Stock, UserSettings } from "@/lib/api/types";
import { cn } from "@/lib/utils";

import { BUY_FEE_PCT, GAINS_TAX_PCT, tradeMath } from "./costs";
import { count, npr } from "./profile";

export type Preset = {
  key: string;
  label: string;
  entry: number;
  stop: number;
  target: number | null;
  /** Risk cap for this setup, as a % of the account (quick trend: 0.5). */
  maxRiskPct: number | null;
  /** Fraction of the normal risk this setup takes (swing plan scoring under 80: 0.5). */
  riskFactor?: number;
  strategy: string;
  reason: string;
};

type Fields = { entry: string; stop: string; target: string; riskPct: string; shares: string };

/**
 * Size a trade with NEPSE's real costs before placing it, then journal it with the same numbers.
 *
 * Prefilled from the tickets above (the page remounts it when their prices change), so the default is the tested plan; every field can be changed
 * to price your own idea.
 */
export function PositionCalculator({
  stock,
  presets,
  settings,
}: {
  stock: Stock;
  presets: Preset[];
  settings: UserSettings;
}) {
  const router = useRouter();
  const [active, setActive] = useState<string | null>(presets[0]?.key ?? null);
  const [journal, setJournal] = useState(false);
  const preset = presets.find((p) => p.key === active) ?? null;
  const [fields, setFields] = useState<Fields>(() => fromPreset(preset, settings));

  const choose = (key: string | null) => {
    setActive(key);
    setFields(fromPreset(presets.find((p) => p.key === key) ?? null, settings));
  };

  const account = settings.account_size ?? null;
  const math = tradeMath({
    entry: num(fields.entry),
    stop: num(fields.stop),
    target: num(fields.target) || null,
    account,
    riskPct: num(fields.riskPct) || null,
    maxPositionPct: settings.max_position_pct ?? null,
    shares: num(fields.shares) || null,
  });
  const set = (key: keyof Fields) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setFields((current) => ({ ...current, [key]: event.target.value }));
  const invalid = num(fields.entry) > 0 && num(fields.stop) >= num(fields.entry);

  const prefill: TradePrefill | undefined = math
    ? {
        entry_price: num(fields.entry),
        quantity: math.shares,
        stop_loss: num(fields.stop),
        target_price: num(fields.target) || undefined,
        strategy: preset?.strategy ?? "own plan",
        reason: preset?.reason ?? "",
      }
    : undefined;

  return (
    <section className="grid gap-4 rounded-lg border p-4" aria-labelledby="calc-heading">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="calc-heading" className="flex items-center gap-2 font-semibold">
            <Calculator className="size-4" aria-hidden /> Position calculator
          </h2>
          <p className="text-xs text-muted-foreground">
            {BUY_FEE_PCT}% commission each way and {GAINS_TAX_PCT}% tax on gains, the same costs the
            win rates above were measured with.
          </p>
        </div>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Start from">
          {presets.map((p) => (
            <Button
              key={p.key}
              size="sm"
              variant={active === p.key ? "default" : "outline"}
              onClick={() => choose(p.key)}
            >
              {p.label}
            </Button>
          ))}
          <Button
            size="sm"
            variant={active === null ? "default" : "outline"}
            onClick={() => choose(null)}
          >
            My own
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Field id="calc-entry" label="Buy price" value={fields.entry} onChange={set("entry")} />
        <Field
          id="calc-stop"
          label="Stop loss"
          value={fields.stop}
          onChange={set("stop")}
          error={invalid ? "Must be below the buy price" : undefined}
        />
        <Field
          id="calc-target"
          label="Target (optional)"
          value={fields.target}
          onChange={set("target")}
        />
        <Field
          id="calc-risk"
          label="Risk % of account"
          value={fields.riskPct}
          onChange={set("riskPct")}
        />
        <Field
          id="calc-shares"
          label="Shares (optional)"
          value={fields.shares}
          onChange={set("shares")}
          placeholder="from risk"
        />
      </div>

      {math ? (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Out
            label="Buy"
            value={`${count(math.shares)} shares`}
            note={`NPR ${count(math.cost)} with commission`}
          />
          <Out label="Break-even sell" value={npr(math.breakEven)} note="covers both commissions" />
          <Out
            label="Loss if stopped"
            value={`−NPR ${count(math.lossAtStop)}`}
            note={
              math.accountRiskPct === null
                ? "a gap down can fill worse"
                : `${math.accountRiskPct.toFixed(2)}% of your account; gaps can fill worse`
            }
            tone="stop"
          />
          <Out
            label="Profit at target"
            value={math.profitAtTarget === null ? "—" : `+NPR ${count(math.profitAtTarget)}`}
            note={
              math.rewardRisk === null
                ? "add a target to see it"
                : `${math.rewardRisk.toFixed(2)}× the risk, after fees and tax`
            }
            tone="target"
          />
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">
          {invalid
            ? "The stop has to be below the buy price for a long trade."
            : account
              ? "Enter a buy price and a stop."
              : "Enter a number of shares, or set your account size in Settings to size by risk."}
        </p>
      )}

      {math && math.shares === 0 ? (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          Your risk budget does not cover one 10-share lot at this stop. Use a closer stop, a higher
          risk %, or skip the trade.
        </p>
      ) : null}
      {math?.limitedBy === "position" ? (
        <p className="text-xs text-muted-foreground">
          Capped by your position limit ({settings.max_position_pct ?? 25}% of the account), not by
          risk.
        </p>
      ) : null}
      {math?.rewardRisk !== null && math?.rewardRisk !== undefined && math.rewardRisk < 1.5 ? (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          After fees and tax this pays less than 1.5× what it risks. Professionals usually pass on
          trades like that unless the win rate is high.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => setJournal((open) => !open)}
          disabled={!prefill}
        >
          <NotebookPen /> {journal ? "Hide the journal form" : "Record this trade in the journal"}
        </Button>
      </div>
      {journal && prefill ? (
        <div className="rounded-md border p-3">
          <TradeForm
            stock={stock}
            prefill={prefill}
            onCreated={() => {
              setJournal(false);
              router.push("/journal");
            }}
          />
        </div>
      ) : null}
    </section>
  );
}

function fromPreset(preset: Preset | null, settings: UserSettings): Fields {
  const risk = (settings.risk_per_trade_pct ?? 1) * (preset?.riskFactor ?? 1);
  return {
    entry: preset ? String(preset.entry) : "",
    stop: preset ? String(preset.stop) : "",
    target: preset?.target ? String(preset.target) : "",
    riskPct: String(preset?.maxRiskPct ? Math.min(risk, preset.maxRiskPct) : risk),
    shares: "",
  };
}

function num(value: string): number {
  const parsed = Number.parseFloat(value.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function Field({
  id,
  label,
  value,
  onChange,
  error,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  error?: string;
  placeholder?: string;
}) {
  return (
    <div className="grid gap-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Input
        id={id}
        inputMode="decimal"
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        className="tabular-nums"
      />
      {error ? <p className="text-xs text-rose-600">{error}</p> : null}
    </div>
  );
}

function Out({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string;
  note: string;
  tone?: "stop" | "target";
}) {
  return (
    <div
      className={cn(
        "rounded-md border px-3 py-2",
        tone === "stop" && "border-rose-600/40 bg-rose-500/5",
        tone === "target" && "border-emerald-600/40 bg-emerald-500/5",
      )}
    >
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
      <dd className="text-xs text-muted-foreground">{note}</dd>
    </div>
  );
}
