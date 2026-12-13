/* Shared by the admin/portal NumberInput and the extension's stepper. */
/** Decimal places of a number written as text ("0.0001" → 4). */
const decimals = (text: string) => /\.(\d+)$/.exec(text)?.[1]?.length ?? 0;
/**
 * One click (or arrow key) from `value`: `by` up or down, clamped to min/max and rounded to `step`'s
 * precision so 0.1 + 0.2 stays 0.3. Empty or unparsable starts from min (or 0). Null when nothing moves.
 */
export function stepValue(
  value: string,
  up: boolean,
  { by, min, max, step }: { by: number; min?: string; max?: string; step?: string },
): string | null {
  const lo = min === undefined || min === '' ? -Infinity : Number(min);
  const hi = max === undefined || max === '' ? Infinity : Number(max);
  const current = value.trim() === '' ? NaN : Number(value);
  const places = Math.max(
    decimals(String(by)),
    step && step !== 'any' ? decimals(step) : 0,
    decimals(value.trim()),
  );
  let next = Number.isFinite(current) ? current + (up ? by : -by) : Number.isFinite(lo) ? lo : 0;
  next = Math.min(hi, Math.max(lo, next));
  const text = String(Number(next.toFixed(Math.min(places, 10))));
  return text === value.trim() ? null : text;
}
