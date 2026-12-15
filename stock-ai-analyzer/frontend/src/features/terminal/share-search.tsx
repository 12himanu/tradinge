"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import { searchStocks } from "@/features/market/api";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { cn } from "@/lib/utils";

/**
 * The beginner's way in: search a share by company name or symbol; picking one moves every
 * following panel to it. Shows the chosen share when idle.
 */
export function ShareSearch({
  current,
  onChoose,
}: {
  current: string | null;
  onChoose: (symbol: string) => void;
}) {
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const query = useDebouncedValue(value.trim(), 200);

  const stocks = useQuery({
    queryKey: ["stocks", "search", "NEPSE", query],
    queryFn: ({ signal }) => searchStocks(query, "NEPSE", signal),
    enabled: query.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
  const results = query.length > 0 ? (stocks.data ?? []).slice(0, 8) : [];
  const showList = open && value.trim() !== "";

  function choose(symbol: string) {
    onChoose(symbol);
    setValue("");
    setOpen(false);
    setActive(0);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" && results.length > 0) {
      event.preventDefault();
      setActive((i) => (i + 1) % results.length);
    } else if (event.key === "ArrowUp" && results.length > 0) {
      event.preventDefault();
      setActive((i) => (i <= 0 ? results.length - 1 : i - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const pick = results[active] ?? results[0];
      if (pick) choose(pick.symbol);
    } else if (event.key === "Escape") {
      setValue("");
      setOpen(false);
      event.currentTarget.blur();
    }
  }

  return (
    <div className="relative w-full max-w-xs">
      <label htmlFor="terminal-share" className="sr-only">
        Choose a share
      </label>
      <div className="flex items-center gap-2 rounded border border-amber-500/60 bg-zinc-900 px-2 py-1 focus-within:border-amber-400">
        <span className="text-[11px] uppercase tracking-wider text-zinc-500">Share</span>
        {current && !open ? (
          <span className="font-mono text-sm font-semibold text-zinc-50">{current}</span>
        ) : null}
        <input
          id="terminal-share"
          role="combobox"
          aria-expanded={showList}
          aria-controls="terminal-share-list"
          aria-activedescendant={
            showList && results[active] ? `terminal-share-${active}` : undefined
          }
          value={value}
          placeholder={current ? "change…" : "type a name or symbol"}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setValue(event.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          onKeyDown={onKeyDown}
          className="min-w-0 flex-1 bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
        />
        <Search className="size-3.5 shrink-0 text-zinc-500" aria-hidden />
      </div>
      {showList ? (
        <ul
          id="terminal-share-list"
          role="listbox"
          className="absolute z-30 mt-1 max-h-80 w-full min-w-72 overflow-auto rounded border border-zinc-700 bg-zinc-900 py-1 text-xs shadow-xl"
        >
          {results.length === 0 ? (
            <li className="px-2 py-1 text-zinc-500">
              {stocks.isFetching ? "Searching…" : "No share matches that."}
            </li>
          ) : (
            results.map((stock, index) => (
              <li
                key={stock.id}
                id={`terminal-share-${index}`}
                role="option"
                aria-selected={index === active}
                onMouseDown={(event) => {
                  event.preventDefault();
                  choose(stock.symbol);
                }}
                className={cn(
                  "flex cursor-pointer gap-3 px-2 py-1.5",
                  index === active
                    ? "bg-amber-500/20 text-zinc-50"
                    : "text-zinc-300 hover:bg-zinc-800",
                )}
              >
                <span className="w-16 shrink-0 font-mono text-amber-300">{stock.symbol}</span>
                <span className="truncate">{stock.name}</span>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
