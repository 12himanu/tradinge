/** Number formats shared by the terminal's panels. Every empty value reads "—". */

const twoDp = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const whole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export function num(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : twoDp.format(value);
}

export function int(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : whole.format(value);
}

/** NPR in crore (1 Cr = 10M), the unit NEPSE traders read market caps and turnover in. */
export function crore(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : `${twoDp.format(value / 1e7)} Cr`;
}

export function pct(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

/** Text colour for a signed value, always paired with a sign so colour is never the only cue. */
export function tone(value: number | null | undefined): string {
  if (value === null || value === undefined || value === 0) return "text-zinc-400";
  return value > 0 ? "text-emerald-400" : "text-rose-400";
}

/**
 * Background for a return on a diverging red–grey–green scale, saturating at ±`span` percent.
 * Returned as an rgb() string because the treemap paints SVG fills.
 */
export function heat(value: number | null | undefined, span: number): string {
  if (value === null || value === undefined) return "rgb(39 39 42)";
  const t = Math.max(-1, Math.min(1, value / span));
  const grey = [63, 63, 70];
  const end = t >= 0 ? [5, 150, 105] : [225, 29, 72];
  const k = Math.abs(t);
  const mix = grey.map((g, i) => Math.round(g + (end[i] - g) * k));
  return `rgb(${mix[0]} ${mix[1]} ${mix[2]})`;
}
