/**
 * Percentages are stored as integer basis points (1 % = 100 bp, 100 % = 10000 bp). Never floats.
 */
const PERCENT_PATTERN = /^(\d{1,3})(?:\.(\d{1,2}))?$/;

/** Parse "12.5" / "12.50 %" / "0" into basis points, 0–100 % with at most 2 decimals. */
export function parsePercentBp(input: string): number {
  const cleaned = input.trim().replace(/[\s%]/g, "");
  const match = PERCENT_PATTERN.exec(cleaned);
  if (!match) throw new RangeError("Enter a percentage with at most 2 decimal places");
  const [, whole, frac = ""] = match;
  const bp = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  if (bp > 10000) throw new RangeError("Percentage cannot be more than 100");
  return bp;
}

/** 1250 → "12.5", 1000 → "10", 5 → "0.05". */
export function formatPercentBp(bp: number): string {
  if (!Number.isSafeInteger(bp)) throw new RangeError("basis points must be an integer");
  const negative = bp < 0;
  const abs = Math.abs(bp);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100)
    .padStart(2, "0")
    .replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}
