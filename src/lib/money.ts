/**
 * Money is always an integer number of poisha (1 ৳ = 100 poisha). Never use floats for money.
 * Values stay within Number.MAX_SAFE_INTEGER (≈ ৳90 trillion), checked on every operation.
 */
export type Poisha = number;

function assertPoisha(value: number, label = "amount"): asserts value is Poisha {
  if (!Number.isSafeInteger(value))
    throw new RangeError(`${label} must be a safe integer of poisha`);
}

const TAKA_PATTERN = /^(-)?(\d{1,13})(?:\.(\d{1,2}))?$/;

/** Parse user input like "1,250.5" or "250" into poisha. Rejects more than 2 decimals. */
export function parseTaka(input: string): Poisha {
  const cleaned = input.trim().replace(/[,\s৳]/g, "");
  const match = TAKA_PATTERN.exec(cleaned);
  if (!match) throw new RangeError("Enter an amount with at most 2 decimal places");
  const [, sign, whole, frac = ""] = match;
  const value = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return sign ? -value : value;
}

/** Format poisha as "৳1,234.50" (Bangladesh uses lakh grouping: ৳12,34,567.00). */
export function formatTaka(amount: Poisha, { symbol = true }: { symbol?: boolean } = {}): string {
  assertPoisha(amount);
  const negative = amount < 0;
  const abs = Math.abs(amount);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  const grouped = groupLakh(String(whole));
  return `${negative ? "-" : ""}${symbol ? "৳" : ""}${grouped}.${frac}`;
}

function groupLakh(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${last3}`;
}

/**
 * Percentage of an amount, rate given in basis points (10% = 1000 bp), rounded half away from zero.
 * Integer arithmetic only.
 */
export function percentOf(amount: Poisha, basisPoints: number): Poisha {
  assertPoisha(amount);
  if (!Number.isInteger(basisPoints) || basisPoints < 0 || basisPoints > 10_000) {
    throw new RangeError("Rate must be 0–10000 basis points");
  }
  const product = Math.abs(amount) * basisPoints;
  assertPoisha(product, "intermediate product");
  const rounded = Math.floor((product + 5_000) / 10_000);
  return amount < 0 ? -rounded : rounded;
}

/**
 * Split `total` across `weights` so the parts always sum exactly to `total`
 * (largest remainder method; ties go to the earliest index).
 */
export function allocate(total: Poisha, weights: number[]): Poisha[] {
  assertPoisha(total);
  if (weights.length === 0) throw new RangeError("At least one weight is required");
  if (weights.some((w) => !Number.isSafeInteger(w) || w < 0)) {
    throw new RangeError("Weights must be non-negative integers");
  }
  const sum = weights.reduce((a, b) => a + b, 0);
  assertPoisha(sum, "sum of weights");
  if (sum === 0) throw new RangeError("Weights must not all be zero");
  // BigInt inside: total × weight can pass 2^53 on a large invoice even when both are safe.
  const sign = total < 0 ? -1 : 1;
  const abs = BigInt(Math.abs(total));
  const sumN = BigInt(sum);
  const base = weights.map((w) => Number((abs * BigInt(w)) / sumN));
  const remainders = weights.map((w, i) => ({ i, r: (abs * BigInt(w)) % sumN }));
  let left = Math.abs(total) - base.reduce((a, b) => a + b, 0);
  remainders.sort((a, b) => (b.r > a.r ? 1 : b.r < a.r ? -1 : a.i - b.i));
  for (const { i } of remainders) {
    if (left === 0) break;
    base[i] = (base[i] ?? 0) + 1;
    left -= 1;
  }
  return base.map((v) => v * sign);
}
