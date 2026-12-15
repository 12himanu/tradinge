/**
 * Exponential moving average, seeded with the simple average of the first `period` values — the
 * TA-Lib convention the engine uses (ai_engine/analysis/indicators.py), so the chart's lines sit
 * where the engine's readings say they are. Null until the seed is available.
 */
export function ema(values: readonly number[], period: number): Array<number | null> {
  const out: Array<number | null> = values.map(() => null);
  if (period < 1 || values.length < period) return out;

  const k = 2 / (period + 1);
  let current = values.slice(0, period).reduce((sum, v) => sum + v, 0) / period;
  out[period - 1] = current;
  for (let i = period; i < values.length; i += 1) {
    current = values[i] * k + current * (1 - k);
    out[i] = current;
  }
  return out;
}
