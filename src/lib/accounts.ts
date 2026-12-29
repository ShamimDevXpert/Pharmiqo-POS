/** D110, D111: document numbers of the accounts module. */
export const openingBalanceReference = (year: number, n: number) =>
  `OB${year}/${String(n).padStart(4, "0")}`;
export const advanceRefundReference = (year: number, n: number) =>
  `AR${year}/${String(n).padStart(4, "0")}`;

export type OpeningSide = "customer_due" | "supplier_due";

export type LedgerKind =
  | "opening"
  | "opening_reversal"
  | "sale"
  | "sale_payment"
  | "customer_payment"
  | "sale_return"
  | "sale_refund"
  | "advance_refund"
  | "purchase"
  | "supplier_payment"
  | "supplier_reversal"
  | "purchase_return"
  | "return_refund"
  | "return_refund_reversal"
  | "other_locations";

type Entry = { date: string; amount: number };

/**
 * A statement over `entries` (oldest first, signed: positive adds to what is owed): what stood
 * before `from`, the entries of the period with the balance after each, and the closing balance.
 */
export function statement<T extends Entry>(
  entries: readonly T[],
  from: string,
  to: string,
): {
  broughtForward: number;
  rows: (T & { balance: number })[];
  added: number;
  taken: number;
  closing: number;
} {
  let broughtForward = 0;
  let balance = 0;
  let added = 0;
  let taken = 0;
  const rows: (T & { balance: number })[] = [];
  for (const e of entries) {
    if (to && e.date > to) continue;
    balance += e.amount;
    if (from && e.date < from) {
      broughtForward += e.amount;
      continue;
    }
    if (e.amount > 0) added += e.amount;
    else taken -= e.amount;
    rows.push({ ...e, balance });
  }
  return { broughtForward, rows, added, taken, closing: balance };
}
