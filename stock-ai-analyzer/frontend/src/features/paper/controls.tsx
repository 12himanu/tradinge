"use client";

import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import type { PaperSettings } from "./queries";
import type { FillMode, Readiness } from "./types";

const PRESETS = [100_000, 500_000, 1_000_000, 5_000_000];

const FILLS: { value: FillMode; label: string; hint: string }[] = [
  {
    value: "next_open",
    label: "Next open",
    hint: "Realistic: decisions after a close fill at the next session's open",
  },
  {
    value: "signal_close",
    label: "Signal close",
    hint: "Optimistic: fills at the close the decision was made on",
  },
];

/** Starting capital and fill mode for every paper account. */
export function DeskControls({
  capital,
  settings,
  onChange,
}: {
  capital: number;
  settings: PaperSettings;
  onChange: (next: Partial<PaperSettings>) => void;
}) {
  const [draft, setDraft] = useState(String(Math.round(capital)));
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const value = Number(draft.replace(/[^0-9.]/g, ""));
          if (value >= 10_000) onChange({ capital: value });
        }}
      >
        <label htmlFor="paper-capital" className="text-sm text-muted-foreground">
          Starting capital
        </label>
        <Input
          id="paper-capital"
          inputMode="numeric"
          className="h-8 w-32 tabular-nums"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button type="submit" size="sm">
          Run
        </Button>
        <div className="flex gap-1">
          {PRESETS.map((p) => (
            <Button
              key={p}
              type="button"
              variant={p === capital ? "secondary" : "ghost"}
              size="sm"
              onClick={() => {
                setDraft(String(p));
                onChange({ capital: p });
              }}
            >
              {p >= 1e6 ? `${p / 1e6}M` : `${p / 1000}k`}
            </Button>
          ))}
        </div>
      </form>
      <div className="flex items-center gap-2" role="radiogroup" aria-label="Fill price">
        <span className="text-sm text-muted-foreground">Fills at</span>
        <div className="flex rounded-md border p-0.5">
          {FILLS.map((f) => (
            <button
              key={f.value}
              type="button"
              role="radio"
              aria-checked={settings.fill === f.value}
              title={f.hint}
              onClick={() => onChange({ fill: f.value })}
              className={cn(
                "rounded px-2.5 py-1 text-xs font-medium transition-colors",
                settings.fill === f.value
                  ? "bg-secondary text-secondary-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const READINESS_TONE: Record<Readiness["level"], string> = {
  too_early: "border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  early: "border-sky-600/40 bg-sky-500/10 text-sky-800 dark:text-sky-300",
  meaningful: "border-emerald-600/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
};

const READINESS_ICON: Record<Readiness["level"], string> = {
  too_early: "◔",
  early: "◑",
  meaningful: "●",
};

/** How far to trust an account's numbers yet, with an icon so it never rests on colour. */
export function ReadinessBadge({ readiness }: { readiness: Readiness }) {
  return (
    <Badge
      variant="outline"
      title={readiness.note}
      className={cn("gap-1 whitespace-nowrap", READINESS_TONE[readiness.level])}
    >
      <span aria-hidden>{READINESS_ICON[readiness.level]}</span>
      {readiness.label}
    </Badge>
  );
}
