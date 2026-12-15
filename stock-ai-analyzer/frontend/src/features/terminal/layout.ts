import type { Command } from "./command";
import { findFunction } from "./functions";

/** Panel grids; mirrored in backend UpdateSettingsRequest::TERMINAL_LAYOUTS. */
export const LAYOUTS = ["single", "split", "focus", "quad"] as const;
export type LayoutKey = (typeof LAYOUTS)[number];

/**
 * Stored link values; mirrored in UpdateSettingsRequest::TERMINAL_LINKS.
 *
 * The terminal now uses only two of them: `amber` = the panel follows the chosen share, `none` =
 * the panel is pinned to its own share. Colour groups (blue, green) confused more than they
 * helped (a panel on another colour silently ignored a new share), so they are read as `amber`.
 */
export const LINKS = ["amber", "blue", "green", "none"] as const;
export type LinkKey = (typeof LINKS)[number];

export const FOLLOW: LinkKey = "amber";
export const PINNED: LinkKey = "none";

/** Any stored value but `none` follows: old `blue`/`green` panels included. */
export const follows = (panel: { link: LinkKey }): boolean => panel.link !== PINNED;

export type PanelState = { fn: string; symbol: string | null; link: LinkKey; args?: string | null };

export type TerminalState = { layout: LayoutKey; panels: PanelState[] };

/** How many panels each grid shows. Panels beyond that are kept, just not drawn. */
export const PANEL_COUNT: Record<LayoutKey, number> = { single: 1, split: 2, focus: 3, quad: 4 };

export const LAYOUT_LABEL: Record<LayoutKey, string> = {
  single: "1 panel",
  split: "2 side by side",
  focus: "1 large + 2",
  quad: "2 × 2",
};

export const DEFAULT_STATE: TerminalState = {
  layout: "quad",
  panels: [
    { fn: "GUIDE", symbol: "NABIL", link: FOLLOW },
    { fn: "GP", symbol: "NABIL", link: FOLLOW },
    { fn: "DES", symbol: "NABIL", link: FOLLOW },
    { fn: "MOST", symbol: "NABIL", link: FOLLOW },
  ],
};

const MAX_PANELS = 4;

/** Read whatever `settings.terminal` holds; anything malformed falls back to the default. */
export function sanitizeState(raw: unknown): TerminalState {
  if (typeof raw !== "object" || raw === null) return DEFAULT_STATE;
  const { layout, panels } = raw as { layout?: unknown; panels?: unknown };
  if (!LAYOUTS.includes(layout as LayoutKey) || !Array.isArray(panels)) return DEFAULT_STATE;

  const clean: PanelState[] = [];
  for (const item of panels.slice(0, MAX_PANELS)) {
    if (typeof item !== "object" || item === null) continue;
    const { fn, symbol, link, args } = item as Record<string, unknown>;
    if (typeof fn !== "string" || !findFunction(fn)) continue;
    clean.push({
      fn: fn.toUpperCase(),
      symbol: typeof symbol === "string" && symbol !== "" ? symbol.toUpperCase() : null,
      link: link === PINNED ? PINNED : FOLLOW,
      args: typeof args === "string" ? args : null,
    });
  }
  if (clean.length === 0) return DEFAULT_STATE;

  // Old colour groups could leave following panels on different shares; line them up.
  const shared = clean.find((p) => follows(p) && p.symbol !== null)?.symbol ?? null;
  const aligned = clean.map((p) => (follows(p) && shared !== null ? { ...p, symbol: shared } : p));
  return { layout: layout as LayoutKey, panels: fillPanels(aligned, shared) };
}

/** Always keep four panels in state, so switching to a bigger grid has something to show. */
function fillPanels(panels: PanelState[], symbol: string | null): PanelState[] {
  const filled = [...panels];
  for (let i = filled.length; i < MAX_PANELS; i += 1) {
    filled.push({ ...DEFAULT_STATE.panels[i], symbol: symbol ?? DEFAULT_STATE.panels[i].symbol });
  }
  return filled;
}

/** The share the following panels are on: what the share box shows. */
export function currentSymbol(state: TerminalState): string | null {
  return (
    state.panels.find((p) => follows(p) && p.symbol !== null)?.symbol ??
    state.panels.find((p) => p.symbol !== null)?.symbol ??
    null
  );
}

/** Make `symbol` the chosen share: every following panel moves to it. */
export function chooseShare(state: TerminalState, symbol: string): TerminalState {
  const s = symbol.toUpperCase();
  return {
    ...state,
    panels: state.panels.map((panel) => (follows(panel) ? { ...panel, symbol: s } : panel)),
  };
}

/** Point one panel at a share. A following panel takes every following panel with it. */
export function setSymbol(state: TerminalState, index: number, symbol: string): TerminalState {
  const panel = state.panels[index];
  if (panel === undefined) return state;
  if (follows(panel)) return chooseShare(state, symbol);
  return {
    ...state,
    panels: state.panels.map((p, i) => (i === index ? { ...p, symbol: symbol.toUpperCase() } : p)),
  };
}

/**
 * A share clicked inside a panel (a MOST row, an IMAP box): it becomes the chosen share. If every
 * panel is pinned, it goes to the first other panel that reads one share, so a click is never lost.
 */
export function pickSymbol(state: TerminalState, index: number, symbol: string): TerminalState {
  if (!state.panels[index]) return state;
  if (state.panels.some(follows)) return chooseShare(state, symbol);
  const target = state.panels.findIndex((p, i) => i !== index && findFunction(p.fn)?.needsSymbol);
  return target === -1 ? state : setSymbol(state, target, symbol);
}

/** Apply a parsed command-bar line to the focused panel. */
export function applyCommand(state: TerminalState, index: number, command: Command): TerminalState {
  let next = state;
  if (command.fn !== null) next = setFunction(next, index, command.fn, command.args);
  if (command.symbol !== null) next = setSymbol(next, index, command.symbol);
  return next;
}

/** Change what one panel shows, keeping its share. */
export function setFunction(
  state: TerminalState,
  index: number,
  fn: string,
  args: string | null = null,
): TerminalState {
  return {
    ...state,
    panels: state.panels.map((panel, i) => (i === index ? { ...panel, fn, args } : panel)),
  };
}

export function setLayout(state: TerminalState, layout: LayoutKey): TerminalState {
  return { ...state, layout };
}

/** Pin a panel to its share, or let it follow again (it then jumps to the chosen share). */
export function toggleFollow(state: TerminalState, index: number): TerminalState {
  const panel = state.panels[index];
  if (!panel) return state;
  if (follows(panel)) {
    return {
      ...state,
      panels: state.panels.map((p, i) => (i === index ? { ...p, link: PINNED } : p)),
    };
  }
  const shared = state.panels.find((p, i) => i !== index && follows(p))?.symbol;
  return {
    ...state,
    panels: state.panels.map((p, i) =>
      i === index ? { ...p, link: FOLLOW, symbol: shared ?? p.symbol } : p,
    ),
  };
}

/** Ready-made screens for the "views" row, so nobody has to know a function code. */
export type ViewKey = "start" | "market" | "share" | "value" | "warnings" | "money" | "find";

export const VIEWS: ReadonlyArray<{
  key: ViewKey;
  label: string;
  hint: string;
  layout: LayoutKey;
  fns: string[];
}> = [
  {
    key: "start",
    label: "Start here",
    hint: "What this screen is and how to use it",
    layout: "split",
    fns: ["GUIDE", "GP"],
  },
  {
    key: "market",
    label: "Today's market",
    hint: "What moved, which sectors are strong, is the market healthy",
    layout: "quad",
    fns: ["MOST", "IMAP", "BRDTH", "SECT"],
  },
  {
    key: "share",
    label: "Study a share",
    hint: "Chart, company facts, who is buying, its news",
    layout: "quad",
    fns: ["GP", "DES", "BRKR", "CN"],
  },
  {
    key: "value",
    label: "Is it fairly priced?",
    hint: "Against its sector peers, its past returns, how jumpy it is",
    layout: "quad",
    fns: ["RV", "HRA", "BETA", "COMP"],
  },
  {
    key: "warnings",
    label: "Warnings",
    hint: "Pump-and-dump patterns, odd trading, and moves before the news",
    layout: "quad",
    fns: ["PUMP", "PRE", "BRKR", "GP"],
  },
  {
    key: "money",
    label: "My money",
    hint: "Open trades, watchlists, alerts and market news",
    layout: "quad",
    fns: ["PORT", "WL", "ALRT", "N"],
  },
  {
    key: "find",
    label: "Find shares",
    hint: "Filter every share by price, value and signals",
    layout: "split",
    fns: ["EQS", "GP"],
  },
];

/** Switch to a ready-made view. Every panel follows the chosen share afterwards. */
export function applyView(state: TerminalState, key: ViewKey): TerminalState {
  const view = VIEWS.find((v) => v.key === key);
  if (!view) return state;
  const symbol = currentSymbol(state) ?? "NABIL";
  const panels = state.panels.map((panel, i) => ({
    fn: view.fns[i] ?? panel.fn,
    symbol,
    link: FOLLOW,
    args: null,
  }));
  return { layout: view.layout, panels };
}
