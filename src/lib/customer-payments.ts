/**
 * D86/D87: spread `amount` over `items` in the order given (oldest first), each up to what it has
 * open. `rest` is what is left over: the advance part of a receipt, or what an advance could not
 * cover.
 */
export function allocateOldestFirst(
  items: readonly { id: string; open: number }[],
  amount: number,
): { parts: { id: string; amount: number }[]; rest: number } {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new RangeError("Invalid amount");
  const parts: { id: string; amount: number }[] = [];
  let rest = amount;
  for (const item of items) {
    if (rest === 0) break;
    const take = Math.min(rest, Math.max(item.open, 0));
    if (take > 0) {
      parts.push({ id: item.id, amount: take });
      rest -= take;
    }
  }
  return { parts, rest };
}
