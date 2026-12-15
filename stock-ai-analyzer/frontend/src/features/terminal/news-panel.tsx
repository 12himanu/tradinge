"use client";

import { ExternalLink, RefreshCw } from "lucide-react";
import { useState } from "react";

import { cn } from "@/lib/utils";

import { useNews, useRefreshNews, type NewsItem, type NewsTag } from "./api";
import { Note, type PickSymbol } from "./monitor-panels";

const TAGS: Array<{ key: NewsTag; label: string }> = [
  { key: "dividend", label: "Dividend" },
  { key: "agm", label: "AGM" },
  { key: "issue", label: "Rights / IPO" },
  { key: "results", label: "Results" },
  { key: "regulator", label: "Regulator" },
  { key: "merger", label: "Merger" },
];

const TAG_STYLE: Record<NewsTag, string> = {
  dividend: "border-emerald-700 text-emerald-300",
  agm: "border-sky-700 text-sky-300",
  issue: "border-violet-700 text-violet-300",
  results: "border-amber-700 text-amber-300",
  regulator: "border-rose-700 text-rose-300",
  merger: "border-zinc-600 text-zinc-300",
};

const time = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kathmandu",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

/** Headlines are grouped under their Nepal-time day. */
export function dayOf(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kathmandu" }).format(new Date(iso));
}

/**
 * `N` (the market's headlines) and `<SYMBOL> CN` (one company's). Headlines link out to the
 * article on merolagani; only the headline and its short teaser are shown here.
 */
export function NewsPanel({
  symbol,
  company,
  onPick,
}: {
  symbol: string | null;
  company: boolean;
  onPick: PickSymbol;
}) {
  const [tag, setTag] = useState<NewsTag | null>(null);
  const scope = company ? symbol : null;
  const news = useNews(scope, tag);
  const refresh = useRefreshNews();

  if (company && !symbol) return <Note>Type e.g. NABIL CN for a company&apos;s news.</Note>;

  return (
    <div className="text-xs">
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-2">
        <button
          type="button"
          aria-pressed={tag === null}
          onClick={() => setTag(null)}
          className={cn(
            "rounded border px-1.5 py-0.5",
            tag === null ? "border-amber-500 text-amber-200" : "border-zinc-700 text-zinc-400",
          )}
        >
          All
        </button>
        {TAGS.map((t) => (
          <button
            key={t.key}
            type="button"
            aria-pressed={tag === t.key}
            onClick={() => setTag(tag === t.key ? null : t.key)}
            className={cn(
              "rounded border px-1.5 py-0.5",
              tag === t.key ? TAG_STYLE[t.key] : "border-zinc-700 text-zinc-400",
            )}
          >
            {t.label}
          </button>
        ))}
        {!company ? (
          <button
            type="button"
            onClick={() => refresh.mutate()}
            disabled={refresh.isPending}
            className="ml-auto inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-0.5 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
          >
            <RefreshCw
              className={cn("size-3.5", refresh.isPending && "animate-spin")}
              aria-hidden
            />{" "}
            Check now
          </button>
        ) : null}
      </div>
      {refresh.error ? <p className="px-3 text-rose-300">{refresh.error.message}</p> : null}
      {refresh.data ? (
        <p className="px-3 text-zinc-500">{refresh.data.data.new} new headline(s).</p>
      ) : null}

      {news.isPending ? (
        <Note>Loading headlines…</Note>
      ) : news.error ? (
        <Note bad>{news.error.message}</Note>
      ) : (
        <>
          {news.data.meta.stale ? (
            <p className="px-3 text-amber-300">
              merolagani did not answer just now; these are the headlines already stored.
            </p>
          ) : null}
          <Headlines
            items={news.data.data}
            onPick={onPick}
            empty={company ? `No stored news tagged ${symbol}.` : "No headlines yet."}
          />
        </>
      )}
      <p className="px-3 py-2 text-[11px] text-zinc-600">
        Headlines from merolagani, checked every two hours from 08:00 to 21:00. Company tags are
        merolagani&apos;s own; topic tags are keyword rules on the headline, so they can miss or
        mislabel one.
      </p>
    </div>
  );
}

function Headlines({
  items,
  onPick,
  empty,
}: {
  items: NewsItem[];
  onPick: PickSymbol;
  empty: string;
}) {
  if (items.length === 0) return <Note>{empty}</Note>;
  const days: Array<[string, NewsItem[]]> = [];
  for (const item of items) {
    const day = dayOf(item.published_at);
    const last = days[days.length - 1];
    if (last && last[0] === day) last[1].push(item);
    else days.push([day, [item]]);
  }
  return (
    <div className="space-y-2 px-3">
      {days.map(([day, list]) => (
        <section key={day}>
          <h3 className="sticky top-0 bg-zinc-950 py-0.5 font-mono text-[11px] text-zinc-500">
            {day}
          </h3>
          <ul className="divide-y divide-zinc-900">
            {list.map((n) => (
              <li key={n.id} className="py-1.5">
                <div className="flex items-start gap-2">
                  <span className="shrink-0 font-mono text-[11px] text-zinc-500">
                    {time.format(new Date(n.published_at)).split(", ").pop()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <a
                      href={n.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-zinc-100 hover:text-amber-200 hover:underline"
                    >
                      {n.title}
                      <ExternalLink
                        className="ml-1 inline size-3 text-zinc-600"
                        aria-label="(opens merolagani)"
                      />
                    </a>
                    {n.teaser ? (
                      <p className="mt-0.5 line-clamp-2 text-zinc-500">{n.teaser}</p>
                    ) : null}
                    <div className="mt-0.5 flex flex-wrap gap-1">
                      {n.symbols.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => onPick(s)}
                          className="rounded bg-zinc-800 px-1 font-mono text-[11px] text-amber-200 hover:bg-zinc-700"
                        >
                          {s}
                        </button>
                      ))}
                      {n.tags.map((t) => (
                        <span
                          key={t}
                          className={cn("rounded border px-1 text-[10px]", TAG_STYLE[t])}
                        >
                          {TAGS.find((x) => x.key === t)?.label ?? t}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
