/** "Napa 500 mg" — the name with its strength, as shown in lists and pickers. */
export function productLabel(p: { name: string; strength: string | null }): string {
  return p.strength ? `${p.name} ${p.strength}` : p.name;
}

/**
 * Margin over cost in basis points (2500 = 25 %), rounded half away from zero; null when it
 * cannot be computed. Display only: nothing is posted from this number.
 */
export function marginBp(purchasePrice: number | null, sellingPrice: number): number | null {
  if (purchasePrice === null || purchasePrice <= 0) return null;
  if (!Number.isSafeInteger(purchasePrice) || !Number.isSafeInteger(sellingPrice)) return null;
  const diff = BigInt(sellingPrice - purchasePrice) * 10000n;
  const cost = BigInt(purchasePrice);
  const sign = diff < 0n ? -1n : 1n;
  const rounded = ((diff * sign * 2n + cost) / (cost * 2n)) * sign;
  return Number(rounded);
}
