"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { LogOut, Maximize2, Minimize2, Pin, PinOff, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { searchStocks } from "@/features/market/api";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { cn } from "@/lib/utils";

import { useTerminalState } from "./api";
import { parseCommand } from "./command";
import { MENU_GROUPS, findFunction, suggestFunctions, usesShare } from "./functions";
import {
  LAYOUTS,
  LAYOUT_LABEL,
  PANEL_COUNT,
  follows,
  VIEWS,
  applyCommand,
  applyView,
  chooseShare,
  currentSymbol,
  pickSymbol,
  setFunction,
  setLayout,
  toggleFollow,
  type LayoutKey,
} from "./layout";
import { AlertBell } from "./book-panels";
import { PanelBody } from "./panels";
import { ShareSearch } from "./share-search";

/** CSS grid per layout; in `focus` the first panel spans both rows. */
const GRID: Record<LayoutKey, string> = {
  single: "grid-cols-1 grid-rows-1",
  split: "grid-cols-1 lg:grid-cols-2 lg:grid-rows-1",
  focus: "grid-cols-1 lg:grid-cols-[3fr_2fr] lg:grid-rows-2",
  quad: "grid-cols-1 lg:grid-cols-2 lg:grid-rows-2",
};

export function TerminalView() {
  const { state, update, saving, saveFailed } = useTerminalState();
  const [focused, setFocused] = useState(0);
  const [maximized, setMaximized] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const count = PANEL_COUNT[state.layout];
  const visible = maximized !== null ? [maximized] : Array.from({ length: count }, (_, i) => i);

  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      const typing =
        event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        input.current?.focus();
      } else if (event.key === "/" && !typing) {
        event.preventDefault();
        input.current?.focus();
      } else if ((event.ctrlKey || event.metaKey) && /^[1-4]$/.test(event.key)) {
        event.preventDefault();
        setFocused(Number(event.key) - 1);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A smaller grid can hide the focused panel; keep the focus on something drawn.
  const activePanel = focused < count ? focused : 0;

  function run(line: string): boolean {
    const command = parseCommand(line);
    if (command === null) {
      setMessage(`Not understood: "${line.trim()}". Try NABIL GP, or HELP.`);
      return false;
    }
    if (command.fn !== null) {
      const fn = findFunction(command.fn);
      if (
        fn?.needsSymbol &&
        command.symbol === null &&
        state.panels[activePanel]?.symbol === null
      ) {
        setMessage(`${fn.code} needs a share: type e.g. NABIL ${fn.code}.`);
        return false;
      }
    }
    update((current) => applyCommand(current, activePanel, command));
    setMessage(null);
    return true;
  }

  return (
    <div className="dark flex h-svh flex-col bg-zinc-950 text-zinc-200">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-zinc-800 bg-black px-3 py-2">
        <span className="order-1 font-mono text-sm font-bold tracking-widest text-amber-400">
          <span className="sm:hidden">NEPSE</span>
          <span className="hidden sm:inline">NEPSE TERMINAL</span>
        </span>
        <div className="order-3 flex w-full min-w-0 flex-col gap-2 sm:flex-row md:order-2 md:w-auto md:flex-1">
          <ShareSearch
            current={currentSymbol(state)}
            onChoose={(symbol) => update((current) => chooseShare(current, symbol))}
          />
          <CommandBar inputRef={input} onRun={run} focusedPanel={activePanel} />
        </div>
        <div className="order-2 ml-auto flex items-center gap-1.5 text-xs md:order-3">
          <AlertBell
            onOpen={() =>
              update((current) =>
                applyCommand(current, activePanel, { symbol: null, fn: "ALRT", args: null }),
              )
            }
          />
          <label className="sr-only" htmlFor="terminal-layout">
            Layout
          </label>
          <select
            id="terminal-layout"
            value={state.layout}
            onChange={(event) => {
              setMaximized(null);
              update((current) => setLayout(current, event.target.value as LayoutKey));
            }}
            title="How many panels to show side by side"
            className="hidden rounded border border-zinc-700 bg-zinc-900 px-1.5 py-1 text-zinc-200 hover:border-zinc-500 focus:border-amber-500 focus:outline-none lg:block"
          >
            {LAYOUTS.map((layout) => (
              <option key={layout} value={layout}>
                {LAYOUT_LABEL[layout]}
              </option>
            ))}
          </select>
          <span
            className={cn(
              "text-right empty:hidden sm:w-16 sm:empty:block",
              saveFailed ? "text-rose-400" : "text-zinc-600",
            )}
            aria-live="polite"
          >
            {saveFailed ? "not saved" : saving ? "saving…" : ""}
          </span>
          <Link
            href="/dashboard"
            className="flex items-center gap-1 rounded px-2 py-1.5 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
          >
            <LogOut className="size-3.5" aria-hidden />
            <span className="hidden sm:inline">Exit</span>
            <span className="sr-only sm:hidden">Exit terminal</span>
          </Link>
        </div>
      </header>

      <nav
        aria-label="Ready-made views"
        className="flex items-center gap-1.5 overflow-x-auto border-b border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs [scrollbar-width:none] md:flex-wrap"
      >
        <span className="mr-1 shrink-0 text-zinc-500">Show me:</span>
        {VIEWS.map((view) => (
          <button
            key={view.key}
            type="button"
            title={view.hint}
            onClick={() => {
              setMaximized(null);
              setFocused(0);
              update((current) => applyView(current, view.key));
            }}
            className={cn(
              "shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 transition-colors md:py-1",
              view.key === "start"
                ? "border-amber-500/60 text-amber-300 hover:bg-amber-500/10"
                : "border-zinc-700 text-zinc-200 hover:border-zinc-500 hover:bg-zinc-800",
            )}
          >
            {view.label}
          </button>
        ))}
      </nav>

      {message ? (
        <p
          role="alert"
          className="flex items-start gap-2 border-b border-zinc-800 bg-rose-950/40 px-3 py-1.5 text-xs text-rose-300"
        >
          <span className="flex-1">{message}</span>
          <button
            type="button"
            onClick={() => setMessage(null)}
            className="rounded p-0.5 text-rose-300/70 hover:bg-rose-900/50 hover:text-rose-100"
            aria-label="Dismiss"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </p>
      ) : null}

      {maximized === null && count > 1 ? (
        <div
          role="tablist"
          aria-label="Panels"
          className="flex gap-1 overflow-x-auto border-b border-zinc-800 bg-black px-2 py-1.5 text-xs [scrollbar-width:none] lg:hidden"
        >
          {visible.map((index) => {
            const panel = state.panels[index];
            const tabFn = findFunction(panel.fn);
            const selected = index === activePanel;
            return (
              <button
                key={index}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setFocused(index)}
                className={cn(
                  "flex min-w-0 max-w-[45vw] shrink-0 items-center gap-1.5 rounded px-2.5 py-1.5 transition-colors",
                  selected
                    ? "bg-amber-500/15 text-amber-200"
                    : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200",
                )}
              >
                <span className="font-mono text-[10px] text-zinc-500">{index + 1}</span>
                <span className="truncate">{tabFn?.title ?? panel.fn}</span>
                {usesShare(tabFn) && panel.symbol ? (
                  <span className="font-mono text-zinc-300">{panel.symbol}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}

      <main
        className={cn(
          "grid min-h-0 flex-1 gap-px overflow-auto bg-zinc-800 max-lg:grid-rows-[minmax(0,1fr)]",
          maximized !== null ? GRID.single : GRID[state.layout],
        )}
      >
        {visible.map((index) => {
          const panel = state.panels[index];
          const fn = findFunction(panel.fn);
          return (
            <section
              key={index}
              aria-label={`Panel ${index + 1}: ${fn?.title ?? panel.fn}`}
              onMouseDown={() => setFocused(index)}
              className={cn(
                "flex min-h-0 min-w-0 flex-col bg-zinc-950 outline-none lg:min-h-[320px]",
                // Phones show one panel at a time; the tabs above switch between them.
                index !== activePanel && maximized === null && "max-lg:hidden",
                state.layout === "focus" && index === 0 && maximized === null && "lg:row-span-2",
                index === activePanel &&
                  count > 1 &&
                  "lg:ring-1 lg:ring-inset lg:ring-amber-500/60",
              )}
            >
              <div className="flex items-center gap-2 border-b border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs lg:py-1">
                <span className="hidden font-mono text-zinc-500 lg:inline">{index + 1}</span>
                <label className="sr-only" htmlFor={`panel-fn-${index}`}>
                  What panel {index + 1} shows
                </label>
                <select
                  id={`panel-fn-${index}`}
                  value={panel.fn}
                  title={fn?.hint}
                  onChange={(event) =>
                    update((current) => setFunction(current, index, event.target.value))
                  }
                  className="min-w-0 max-w-52 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-1 font-semibold text-amber-300 hover:border-zinc-500 focus:border-amber-500 focus:outline-none lg:py-0.5"
                >
                  {MENU_GROUPS.map((group) => (
                    <optgroup key={group.label} label={group.label}>
                      {group.codes.map((code) => (
                        <option key={code} value={code}>
                          {findFunction(code)?.title ?? code}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                {usesShare(fn) && panel.symbol ? (
                  <span className="font-mono text-zinc-100">{panel.symbol}</span>
                ) : null}
                {usesShare(fn) ? (
                  <button
                    type="button"
                    onClick={() => update((current) => toggleFollow(current, index))}
                    className={cn(
                      "flex shrink-0 items-center gap-1 rounded px-1.5 py-1 transition-colors lg:py-0.5",
                      follows(panel)
                        ? "text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                        : "bg-sky-950 text-sky-300 hover:bg-sky-900",
                    )}
                    title={
                      follows(panel)
                        ? "Follows the chosen share. Click to pin this panel to it."
                        : "Pinned: stays on this share. Click to follow the chosen share again."
                    }
                  >
                    {follows(panel) ? (
                      <PinOff className="size-3" aria-hidden />
                    ) : (
                      <Pin className="size-3" aria-hidden />
                    )}
                    <span>{follows(panel) ? "pin" : "pinned"}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setMaximized((was) => (was === index ? null : index))}
                  className={cn(
                    "ml-auto rounded p-1 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-200",
                    maximized === null && "max-lg:hidden",
                  )}
                  title={maximized === index ? "Back to all panels" : "Make this panel full screen"}
                  aria-label={maximized === index ? "Restore panel" : "Maximize panel"}
                >
                  {maximized === index ? (
                    <Minimize2 className="size-3.5" />
                  ) : (
                    <Maximize2 className="size-3.5" />
                  )}
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
                <PanelBody
                  code={panel.fn}
                  symbol={panel.symbol}
                  args={panel.args}
                  onPick={(symbol) => update((current) => pickSymbol(current, index, symbol))}
                  onView={(key) => {
                    setMaximized(null);
                    setFocused(0);
                    update((current) => applyView(current, key));
                  }}
                />
              </div>
            </section>
          );
        })}
      </main>
    </div>
  );
}

type Suggestion = { key: string; label: string; detail: string; line: string };

function CommandBar({
  inputRef,
  onRun,
  focusedPanel,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  onRun: (line: string) => boolean;
  focusedPanel: number;
}) {
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  // Suggest on the word being typed: a share for the first word, a function for the last.
  const words = value.trimStart().split(/\s+/);
  const current = words[words.length - 1] ?? "";
  const firstWord = words.length === 1;
  const query = useDebouncedValue(firstWord ? current.trim() : "", 200);

  const stocks = useQuery({
    queryKey: ["stocks", "search", "NEPSE", query],
    queryFn: ({ signal }) => searchStocks(query, "NEPSE", signal),
    enabled: open && query.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });

  const prefix = words.slice(0, -1).join(" ");
  const suggestions: Suggestion[] = [
    ...suggestFunctions(current).map((fn) => ({
      key: `fn-${fn.code}`,
      label: fn.code,
      detail: fn.title,
      line: `${prefix === "" ? "" : `${prefix} `}${fn.code}`,
    })),
    ...(firstWord && query.length > 0 ? (stocks.data ?? []).slice(0, 6) : []).map((stock) => ({
      key: `stock-${stock.id}`,
      label: stock.symbol,
      detail: stock.name,
      line: `${stock.symbol} `,
    })),
  ];
  const showList = open && value.trim() !== "" && suggestions.length > 0;

  function submit(line: string) {
    if (onRun(line)) {
      setValue("");
      setOpen(false);
      setActive(-1);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" && suggestions.length > 0) {
      event.preventDefault();
      setOpen(true);
      setActive((index) => (index + 1) % suggestions.length);
    } else if (event.key === "ArrowUp" && suggestions.length > 0) {
      event.preventDefault();
      setActive((index) => (index <= 0 ? suggestions.length - 1 : index - 1));
    } else if (event.key === "Tab" && showList) {
      event.preventDefault();
      setValue(suggestions[active >= 0 ? active : 0].line);
      setActive(-1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const chosen = showList && active >= 0 ? suggestions[active] : null;
      // Picking a share only fills it in; picking a function (or pressing Enter) runs the line.
      if (chosen && chosen.key.startsWith("stock-")) {
        setValue(chosen.line);
        setActive(-1);
      } else {
        submit(chosen ? chosen.line : value);
      }
    } else if (event.key === "Escape") {
      setOpen(false);
      setActive(-1);
      inputRef.current?.blur();
    }
  }

  return (
    <div className="relative w-full min-w-0 sm:max-w-md">
      <input
        ref={inputRef}
        role="combobox"
        aria-expanded={showList}
        aria-controls="terminal-command-list"
        aria-label={`Command for panel ${focusedPanel + 1}`}
        aria-activedescendant={showList && active >= 0 ? `terminal-cmd-${active}` : undefined}
        value={value}
        placeholder={`Command for panel ${focusedPanel + 1}, e.g. NABIL GP`}
        title="Type a share and a code, e.g. NABIL GP. Shortcut: Ctrl K or /"
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => {
          setValue(event.target.value.toUpperCase());
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={onKeyDown}
        className="w-full rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 font-mono text-sm text-amber-200 transition-colors hover:border-zinc-500 md:py-1 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
      />
      {showList ? (
        <ul
          id="terminal-command-list"
          role="listbox"
          className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded border border-zinc-700 bg-zinc-900 py-1 text-xs shadow-xl"
        >
          {suggestions.map((item, index) => (
            <li
              key={item.key}
              id={`terminal-cmd-${index}`}
              role="option"
              aria-selected={index === active}
              onMouseDown={(event) => {
                event.preventDefault();
                if (item.key.startsWith("stock-")) setValue(item.line);
                else submit(item.line);
              }}
              className={cn(
                "flex cursor-pointer gap-3 px-2 py-1.5",
                index === active
                  ? "bg-amber-500/20 text-zinc-50"
                  : "text-zinc-300 hover:bg-zinc-800",
              )}
            >
              <span className="w-16 shrink-0 font-mono text-amber-300">{item.label}</span>
              <span className="truncate">{item.detail}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
