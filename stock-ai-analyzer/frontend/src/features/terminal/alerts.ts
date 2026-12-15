import type { AlertKind, TerminalAlert } from "./api";

/** Mirrors backend App\Domain\Terminal\Enums\AlertKind. */
export const ALERT_KINDS: ReadonlyArray<{
  kind: AlertKind;
  label: string;
  /** What the number means, or null when the alert takes none. */
  unit: string | null;
}> = [
  { kind: "price_above", label: "Closes up through", unit: "price" },
  { kind: "price_below", label: "Closes down through", unit: "price" },
  { kind: "move_pct", label: "Moves at least", unit: "% either way" },
  { kind: "volume_surge", label: "Volume at least", unit: "× its median" },
  { kind: "scanner_buy", label: "Scanner says BUY", unit: null },
];

export function describeAlert(alert: Pick<TerminalAlert, "symbol" | "kind" | "threshold">): string {
  const symbol = alert.symbol ?? "?";
  const t = alert.threshold;
  switch (alert.kind) {
    case "price_above":
      return `${symbol} closes up through ${t?.toFixed(2)}`;
    case "price_below":
      return `${symbol} closes down through ${t?.toFixed(2)}`;
    case "move_pct":
      return `${symbol} moves ${t}% or more in a session`;
    case "volume_surge":
      return `${symbol} trades ${t}× its usual volume`;
    case "scanner_buy":
      return `The scanner says BUY for ${symbol}`;
  }
}

/** Notices newer than the last one the browser announced, for the optional desktop notification. */
export function freshNotices<T extends { id: number; read: boolean }>(
  notices: readonly T[],
  lastSeenId: number,
): T[] {
  return notices.filter((n) => !n.read && n.id > lastSeenId);
}
