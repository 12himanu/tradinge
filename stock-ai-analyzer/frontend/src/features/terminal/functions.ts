/**
 * The terminal's function registry (P8-03): every mnemonic the command bar understands.
 *
 * Kept free of React so the command parser and its tests can read it. Which component draws a
 * function lives in `panels.tsx`.
 */

export type FunctionStatus =
  /** Drawn inside a terminal panel. */
  | "ready"
  /** An existing page of the app; the panel links to it. */
  | "page"
  /** Part of a later Phase 8 step; the panel says which. */
  | "planned";

export type TerminalFunction = {
  code: string;
  title: string;
  /** One line for the command bar's suggestions and the HELP panel. */
  hint: string;
  /** Whether the function reads one share (and so follows the panel's linked symbol). */
  needsSymbol: boolean;
  status: FunctionStatus;
  /** Phase 8 step that builds it, for planned functions. */
  step?: string;
  /** Where the existing page lives, for `page` functions. `{symbol}` is filled in. */
  href?: string;
};

export const FUNCTIONS: readonly TerminalFunction[] = [
  {
    code: "DES",
    title: "Description",
    hint: "Company, fundamentals and last quote",
    needsSymbol: true,
    status: "ready",
  },
  {
    code: "GP",
    title: "Price chart",
    hint: "Daily candles with EMA 21/50 and volume",
    needsSymbol: true,
    status: "ready",
  },
  {
    code: "HELP",
    title: "All tools",
    hint: "Every function code and keyboard shortcut",
    needsSymbol: false,
    status: "ready",
  },
  {
    code: "GUIDE",
    title: "Start here",
    hint: "What this screen is for and how to use it, in plain words",
    needsSymbol: false,
    status: "ready",
  },

  {
    code: "MOST",
    title: "Most active",
    hint: "Top gainers, losers, turnover and volume surges",
    needsSymbol: false,
    status: "ready",
  },
  {
    code: "IMAP",
    title: "Market heatmap",
    hint: "Sectors and shares coloured by return",
    needsSymbol: false,
    status: "ready",
  },
  {
    code: "BRDTH",
    title: "Breadth",
    hint: "Advancers, decliners, % above the 50/200-day averages, 52-week highs",
    needsSymbol: false,
    status: "ready",
  },
  {
    code: "SECT",
    title: "Sector rotation",
    hint: "Sector strength against NEPSE",
    needsSymbol: false,
    status: "ready",
  },

  {
    code: "COMP",
    title: "Compare",
    hint: "Up to six shares rebased to 100 (NABIL COMP NICA SCB)",
    needsSymbol: true,
    status: "ready",
  },
  {
    code: "CORR",
    title: "Correlation",
    hint: "Correlation matrix of a list (CORR NABIL NICA) or a sector (CORR HYDRO)",
    needsSymbol: false,
    status: "ready",
  },
  {
    code: "HRA",
    title: "Returns",
    hint: "Returns table and seasonality",
    needsSymbol: true,
    status: "ready",
  },
  {
    code: "BETA",
    title: "Beta",
    hint: "Beta and correlation against NEPSE",
    needsSymbol: true,
    status: "ready",
  },

  {
    code: "EQS",
    title: "Screener",
    hint: "Filter shares on fundamentals, technicals and signals (EQS <saved name>)",
    needsSymbol: false,
    status: "ready",
  },
  {
    code: "RV",
    title: "Relative value",
    hint: "Peers in the sector, valuation z-scores",
    needsSymbol: true,
    status: "ready",
  },

  {
    code: "WL",
    title: "Watchlist",
    hint: "Your lists with end-of-day quotes (WL <name>)",
    needsSymbol: false,
    status: "ready",
  },
  {
    code: "PORT",
    title: "Portfolio",
    hint: "Open journal trades: P&L, sector weights, beta, VaR",
    needsSymbol: false,
    status: "ready",
  },
  {
    code: "ALRT",
    title: "Alerts",
    hint: "Price, volume and scanner alerts; journal stops and targets",
    needsSymbol: false,
    status: "ready",
  },

  {
    code: "BRKR",
    title: "Broker flows",
    hint: "Floorsheet: who bought and sold a share, or the market (context only)",
    needsSymbol: false,
    status: "ready",
  },

  {
    code: "PUMP",
    title: "Pump & dump watch",
    hint: "Shares in a pump-like pattern: quiet buying, fast run-up, early buyers selling, falling",
    needsSymbol: false,
    status: "ready",
  },
  {
    code: "PRE",
    title: "Before the news",
    hint: "What price, volume and brokers did in the 10 sessions before each headline",
    needsSymbol: false,
    status: "ready",
  },

  {
    code: "N",
    title: "News",
    hint: "Market headlines, filterable by topic",
    needsSymbol: false,
    status: "ready",
  },
  {
    code: "CN",
    title: "Company news",
    hint: "One company's headlines (NABIL CN)",
    needsSymbol: true,
    status: "ready",
  },

  {
    code: "PULSE",
    title: "What's working",
    hint: "Quick-trend signals and the market pulse",
    needsSymbol: false,
    status: "page",
    href: "/pulse",
  },
  {
    code: "SCAN",
    title: "Scanner",
    hint: "Every share, read and ranked",
    needsSymbol: false,
    status: "page",
    href: "/scanner",
  },
  {
    code: "ALPHA",
    title: "Alpha portfolio",
    hint: "Ten shares for about three months",
    needsSymbol: false,
    status: "page",
    href: "/alpha",
  },
  {
    code: "QUANT",
    title: "Quant model",
    hint: "The Simons-style ranking",
    needsSymbol: false,
    status: "page",
    href: "/quant",
  },
  {
    code: "TKT",
    title: "Trade ticket",
    hint: "The full stock page: plans, odds, calculator",
    needsSymbol: true,
    status: "page",
    href: "/stocks/{symbol}",
  },
];

const BY_CODE = new Map(FUNCTIONS.map((fn) => [fn.code, fn]));

export function findFunction(code: string): TerminalFunction | undefined {
  return BY_CODE.get(code.toUpperCase());
}

/** Functions whose code or title starts with (then contains) the query, best matches first. */
export function suggestFunctions(query: string, limit = 6): TerminalFunction[] {
  const q = query.trim().toUpperCase();
  if (q === "") return [];
  const starts = FUNCTIONS.filter((fn) => fn.code.startsWith(q));
  const titled = FUNCTIONS.filter(
    (fn) => !fn.code.startsWith(q) && fn.title.toUpperCase().includes(q),
  );
  return [...starts, ...titled].slice(0, limit);
}

export function functionHref(fn: TerminalFunction, symbol: string | null): string | null {
  if (!fn.href) return null;
  if (fn.href.includes("{symbol}")) {
    return symbol ? fn.href.replace("{symbol}", encodeURIComponent(symbol)) : null;
  }
  return fn.href;
}

/**
 * The panel menu, in plain words: what a beginner wants to know, then the tools that answer it.
 * Every function appears once; the registry test checks that.
 */
export const MENU_GROUPS: ReadonlyArray<{ label: string; codes: string[] }> = [
  { label: "Help", codes: ["GUIDE", "HELP"] },
  { label: "One share", codes: ["GP", "DES", "BRKR", "CN", "TKT"] },
  { label: "Is it fairly priced?", codes: ["RV", "HRA", "BETA", "COMP", "CORR"] },
  { label: "The whole market", codes: ["MOST", "IMAP", "BRDTH", "SECT", "N"] },
  { label: "Find shares", codes: ["EQS", "SCAN", "PULSE", "QUANT", "ALPHA"] },
  { label: "Warnings", codes: ["PUMP", "PRE"] },
  { label: "My money", codes: ["PORT", "WL", "ALRT"] },
];

/** Whether a panel showing this function changes when the chosen share changes. */
export function usesShare(fn: TerminalFunction | undefined): boolean {
  return (
    fn !== undefined &&
    (fn.needsSymbol || fn.code === "BRKR" || fn.code === "ALRT" || fn.code === "PRE")
  );
}
