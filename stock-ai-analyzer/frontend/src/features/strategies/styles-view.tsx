"use client";

import { Check, HelpCircle, Search, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

import { useStrategies } from "./queries";
import type { FitLevel, RuleCheck, StyleKey, StyleReport, StyleRow, StylesResult } from "./types";

const LEVEL: Record<FitLevel, { label: string; tone: string }> = {
  strong: {
    label: "Strong fit",
    tone: "border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  partial: {
    label: "Partial fit",
    tone: "border-sky-600/40 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  weak: { label: "Weak fit", tone: "border-muted-foreground/30 bg-muted text-muted-foreground" },
};

const SHORT: Record<StyleKey, string> = {
  buffett: "Buffett",
  graham: "Graham",
  templeton: "Templeton",
  simons: "Simons",
  momentum: "Momentum",
};

export function StylesView() {
  const query = useStrategies();
  if (query.isPending) return <Skeleton className="h-96 w-full" />;
  if (query.isError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Could not load the investor styles</AlertTitle>
        <AlertDescription>{query.error.message}</AlertDescription>
      </Alert>
    );
  }
  if (!query.data) {
    return (
      <Alert>
        <AlertTitle>Not built yet</AlertTitle>
        <AlertDescription>
          The investor screens are rebuilt after each evening&apos;s price sync. Run{" "}
          <code>php artisan market:strategies</code> to build them now.
        </AlertDescription>
      </Alert>
    );
  }
  return <StylesReport styles={query.data.data.styles} />;
}

export function StylesReport({ styles }: { styles: StylesResult }) {
  const [tab, setTab] = useState<string>(styles.styles[0]?.key ?? "buffett");
  const bookValue = styles.coverage.book_value ?? 0;
  const shares = styles.coverage.shares ?? styles.rows.length;

  return (
    <div className="grid gap-8">
      <section aria-label="Styles at a glance" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {styles.styles.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => setTab(s.key)}
            className={cn(
              "grid gap-1 rounded-lg border p-3 text-left transition-colors hover:bg-muted/50",
              tab === s.key && "border-primary/50 bg-primary/5",
            )}
          >
            <span className="text-sm font-semibold">{s.investor}</span>
            <span className="text-xs text-muted-foreground">{s.approach}</span>
            <span className="mt-1 text-xs tabular-nums">
              <strong>{s.strong}</strong> strong, <strong>{s.partial}</strong> partial
            </span>
          </button>
        ))}
      </section>

      {bookValue < shares / 2 ? (
        <Alert>
          <AlertTitle>Book value is still being collected</AlertTitle>
          <AlertDescription>
            Only {bookValue} of {shares} shares have a book value yet, so Graham&apos;s rules and
            Buffett&apos;s return on equity show &quot;?&quot; for most shares. The nightly sync
            reads it for every share once a month.
          </AlertDescription>
        </Alert>
      ) : null}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex h-auto flex-wrap">
          {styles.styles.map((s) => (
            <TabsTrigger key={s.key} value={s.key}>
              {SHORT[s.key] ?? s.investor}
            </TabsTrigger>
          ))}
        </TabsList>
        {styles.styles.map((s) => (
          <TabsContent key={s.key} value={s.key} className="mt-4">
            <StylePanel style={s} />
          </TabsContent>
        ))}
      </Tabs>

      <AllShares rows={styles.rows} styles={styles.styles} />

      <ul className="grid gap-1 text-xs text-muted-foreground">
        <li>Screened {formatDate(styles.as_of)}.</li>
        {styles.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </div>
  );
}

function StylePanel({ style }: { style: StyleReport }) {
  return (
    <div className="grid gap-5">
      <header className="grid gap-2">
        <h2 className="text-xl font-semibold">
          {style.investor}: {style.approach.toLowerCase()}
        </h2>
        <p className="max-w-3xl text-sm">{style.philosophy}</p>
        <Link
          href={`/paper-trading/style-${style.key}`}
          className="w-fit text-sm font-medium underline"
        >
          Paper account: what following the {style.investor} picks would have earned →
        </Link>
      </header>

      <div className="grid gap-3 lg:grid-cols-3">
        <div className="rounded-lg border p-3 text-sm">
          <h3 className="mb-2 font-semibold">The rules we check</h3>
          <ul className="grid gap-1">
            {style.rules.map((r) => (
              <li key={r} className="flex gap-2">
                <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
                {r}
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-lg border p-3 text-sm">
          <h3 className="mb-2 font-semibold">What a screen can&apos;t check</h3>
          <ul className="grid gap-1 text-muted-foreground">
            {style.cannot_check.map((r) => (
              <li key={r} className="flex gap-2">
                <HelpCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                {r}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">Do this part yourself before buying.</p>
        </div>
        <div className="rounded-lg border border-amber-600/30 bg-amber-500/5 p-3 text-sm">
          <h3 className="mb-2 font-semibold">On NEPSE</h3>
          <p>{style.nepse_note}</p>
          {style.key === "simons" ? (
            <Link href="/quant" className="mt-2 inline-block text-sm font-medium underline">
              See the quant model and its NEPSE backtest
            </Link>
          ) : null}
        </div>
      </div>

      {style.evidence.length > 0 ? (
        <div className="rounded-lg border p-3 text-sm">
          <h3 className="mb-1 font-semibold">
            What NEPSE&apos;s price history says about this style
          </h3>
          <p className="mb-2 text-xs text-muted-foreground">
            The price side of the style, measured over every share since 2017. The balance-sheet
            rules cannot be tested: only today&apos;s figures exist.
          </p>
          <ul className="grid gap-1.5">
            {style.evidence.map((e) => (
              <li key={`${e.factor}-${e.side}`} className="flex gap-2">
                <span
                  className={cn(
                    "mt-1.5 inline-block size-2 shrink-0 rounded-full",
                    e.side_return_pct > e.market_return_pct ? "bg-emerald-600" : "bg-rose-600",
                  )}
                  aria-hidden
                />
                <span>{e.summary}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="grid gap-2">
        <h3 className="font-semibold">Shares that fit best today</h3>
        {style.fits.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No tradeable share passes at least half of the rules today.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Share</th>
                  <th className="px-3 py-2 text-left font-medium">Fit</th>
                  <th className="px-3 py-2 text-right font-medium">Close</th>
                  <th className="px-3 py-2 text-left font-medium">Rule by rule</th>
                </tr>
              </thead>
              <tbody>
                {style.fits.map((f) => (
                  <tr key={f.symbol} className="border-t align-top">
                    <td className="px-3 py-2">
                      <Link href={`/stocks/${f.symbol}`} className="font-medium hover:underline">
                        {f.symbol}
                      </Link>
                      <span className="block text-xs text-muted-foreground">{f.sector ?? ""}</span>
                    </td>
                    <td className="px-3 py-2">
                      <Badge variant="outline" className={LEVEL[f.level].tone}>
                        {LEVEL[f.level].label}
                      </Badge>
                      <span className="mt-1 block text-xs tabular-nums text-muted-foreground">
                        {f.score_pct.toFixed(0)}% of rules
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {f.close.toLocaleString("en-IN")}
                    </td>
                    <td className="px-3 py-2">
                      <ul className="flex flex-wrap gap-1">
                        {f.checks.map((c) => (
                          <CheckChip key={c.key} check={c} />
                        ))}
                      </ul>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function CheckChip({ check }: { check: RuleCheck }) {
  const Icon = check.passed === null ? HelpCircle : check.passed ? Check : X;
  return (
    <li
      title={check.label}
      className={cn(
        "flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs",
        check.passed === true && "border-emerald-600/40 text-emerald-800 dark:text-emerald-200",
        check.passed === false && "border-rose-600/40 text-rose-800 dark:text-rose-200",
        check.passed === null && "border-dashed text-muted-foreground",
      )}
    >
      <Icon
        className="size-3 shrink-0"
        aria-label={check.passed === null ? "Unknown" : check.passed ? "Passes" : "Fails"}
      />
      {check.value}
    </li>
  );
}

type SortKey = "symbol" | StyleKey;

/** Every share's score in every style: find where a share you own or watch belongs. */
function AllShares({ rows, styles }: { rows: StyleRow[]; styles: StyleReport[] }) {
  const [term, setTerm] = useState("");
  const [sort, setSort] = useState<SortKey>(styles[0]?.key ?? "symbol");
  const keys = styles.map((s) => s.key);

  const shown = useMemo(() => {
    const t = term.trim().toUpperCase();
    const filtered = t
      ? rows.filter(
          (r) =>
            r.symbol.includes(t) ||
            (r.name ?? "").toUpperCase().includes(t) ||
            (r.sector ?? "").toUpperCase().includes(t),
        )
      : rows;
    return [...filtered].sort((a, b) =>
      sort === "symbol"
        ? a.symbol.localeCompare(b.symbol)
        : (b.scores[sort] ?? 0) - (a.scores[sort] ?? 0),
    );
  }, [rows, term, sort]);

  return (
    <section aria-labelledby="all-heading" className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="all-heading" className="text-lg font-semibold">
            Every share, every style
          </h2>
          <p className="text-sm text-muted-foreground">
            The share of each style&apos;s rules a share passes. Search for one you hold to see
            whose kind of investment it is. Click a column to sort.
          </p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" aria-hidden />
          <Input
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="Symbol, name or sector"
            aria-label="Search shares"
            className="pl-8"
          />
        </div>
      </div>
      <div className="max-h-[32rem] overflow-auto rounded-lg border">
        <table className="w-full text-sm tabular-nums">
          <thead className="sticky top-0 bg-background text-xs text-muted-foreground shadow-[0_1px_0_var(--border)]">
            <tr>
              <SortHeader
                label="Share"
                active={sort === "symbol"}
                onClick={() => setSort("symbol")}
                left
              />
              {keys.map((k) => (
                <SortHeader
                  key={k}
                  label={SHORT[k]}
                  active={sort === k}
                  onClick={() => setSort(k)}
                />
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.symbol} className="border-t">
                <td className="px-3 py-1.5">
                  <Link href={`/stocks/${r.symbol}`} className="font-medium hover:underline">
                    {r.symbol}
                  </Link>
                  <span className="ml-2 text-xs text-muted-foreground">{r.sector ?? ""}</span>
                  {r.tradeable ? null : (
                    <Badge
                      variant="outline"
                      className="ml-2 text-[10px] font-normal text-muted-foreground"
                    >
                      thin
                    </Badge>
                  )}
                </td>
                {keys.map((k) => (
                  <ScoreCell key={k} value={r.scores[k] ?? 0} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        {shown.length} of {rows.length} shares. &quot;Thin&quot; shares trade under NPR 2 million a
        day and are left out of the fit lists above.
      </p>
    </section>
  );
}

function SortHeader({
  label,
  active,
  onClick,
  left = false,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  left?: boolean;
}) {
  return (
    <th
      className={cn("px-3 py-2 font-medium", left ? "text-left" : "text-right")}
      aria-sort={active ? "descending" : "none"}
    >
      <button
        type="button"
        onClick={onClick}
        className={cn("hover:text-foreground", active && "text-foreground underline")}
      >
        {label}
      </button>
    </th>
  );
}

function ScoreCell({ value }: { value: number }) {
  return (
    <td className="px-3 py-1.5 text-right">
      <span
        className={cn(
          "inline-block min-w-12 rounded px-1.5",
          value >= 99.9 && "bg-emerald-500/15 font-semibold text-emerald-800 dark:text-emerald-200",
          value >= 66 && value < 99.9 && "bg-sky-500/10 text-sky-800 dark:text-sky-200",
          value < 66 && "text-muted-foreground",
        )}
      >
        {value.toFixed(0)}%
      </span>
    </td>
  );
}
