import { findFunction } from "./functions";

/**
 * What a command-bar line asks for (P8-03).
 *
 * Bloomberg's grammar, shortened: `<SECURITY> <FUNCTION>`, either part optional.
 *  - `NABIL GP`  → NABIL in the chart
 *  - `GP`        → the chart, on whatever share the panel already follows
 *  - `NABIL`     → NABIL in the panel's current function
 *  - `GO` / `<GO>` at the end is accepted and ignored, for the muscle memory.
 */
export type Command = {
  symbol: string | null;
  fn: string | null;
  /** Anything after the function (e.g. a list for COMP), kept for later steps. */
  args: string | null;
};

const SYMBOL = /^[A-Z0-9][A-Z0-9.&-]{0,19}$/;

export function parseCommand(input: string): Command | null {
  const tokens = input
    .trim()
    .toUpperCase()
    .split(/\s+/)
    .filter((token) => token !== "" && token !== "GO" && token !== "<GO>");
  if (tokens.length === 0) return null;

  // A function anywhere decides the split: before it is the share, after it the arguments.
  const at = tokens.findIndex((token) => findFunction(token) !== undefined);
  if (at === -1) {
    // No function: a single share name is a symbol change; anything else is not understood.
    return tokens.length === 1 && SYMBOL.test(tokens[0])
      ? { symbol: tokens[0], fn: null, args: null }
      : null;
  }

  const before = tokens.slice(0, at);
  if (before.length > 1 || (before.length === 1 && !SYMBOL.test(before[0]))) return null;

  const rest = tokens.slice(at + 1).join(" ");
  return { symbol: before[0] ?? null, fn: tokens[at], args: rest === "" ? null : rest };
}
