/** Sales (D58–D65): the arithmetic of a sale, shared by the API, the POS and the tests. */
import { chargeFigures, NO_CHARGES, type Charges } from "@/lib/charges";
import { percentOf, type Poisha } from "@/lib/money";
import type { PaymentMethod } from "@/lib/payments";
import type { Discount } from "@/lib/purchases";

export const MAX_SALE_LINES = 100;
/** Entered units on one line. */
export const MAX_SALE_LINE_QUANTITY = 100_000;
/** ৳9,999,999.99 per stock unit. */
export const MAX_SALE_UNIT_PRICE: Poisha = 999_999_999;
/** ৳999,999,999.99 */
export const MAX_SALE_TOTAL: Poisha = 99_999_999_999;
export const MAX_SALE_PAYMENTS = 6;

export function saleReference(year: number, n: number): string {
  return `INV${year}/${String(n).padStart(4, "0")}`;
}

/** D85: CP2026/0001, a payment received from a customer. */
export function customerPaymentReference(year: number, n: number): string {
  return `CP${year}/${String(n).padStart(4, "0")}`;
}

/** D79: DR2026/0001 (draft), QT2026/0001 (quotation), SP2026/0001 (suspended sale). */
export function draftReference(
  kind: "draft" | "quotation" | "suspended",
  year: number,
  n: number,
): string {
  const prefix = kind === "draft" ? "DR" : kind === "quotation" ? "QT" : "SP";
  return `${prefix}${year}/${String(n).padStart(4, "0")}`;
}

/** Q4 / D62: a batch can be sold until the day before its expiry date; no date = no expiry. */
export function isSellable(expiryDate: string | null, today: string): boolean {
  return expiryDate === null || expiryDate > today;
}

export type SaleTotalsLine = {
  /** In the entered unit. */
  enteredQuantity: number;
  /** Stock units in one entered unit. */
  packQuantity: number;
  /** Poisha per stock unit. */
  unitPrice: Poisha;
  discount: Discount;
};
export type SaleTotals = {
  lines: { quantity: number; gross: Poisha; discountAmount: Poisha; lineTotal: Poisha }[];
  /** Sum of quantity × price before any discount. */
  gross: Poisha;
  /** Sum of the line discounts. */
  lineDiscounts: Poisha;
  /** Sum of the lines after their discounts. */
  subtotal: Poisha;
  discountAmount: Poisha;
  /** D100: on the goods after every discount. */
  taxAmount: Poisha;
  shippingAmount: Poisha;
  roundOff: Poisha;
  total: Poisha;
};

function whole(n: number, min: number, what: string) {
  if (!Number.isSafeInteger(n) || n < min) throw new RangeError(`${what} is not valid`);
}

/** Fixed: the value itself. Percent: basis points of `base`, half up to the poisha (D60). */
export function discountAmount(base: Poisha, discount: Discount): Poisha {
  whole(discount.value, 0, "Discount");
  if (discount.type === "none") {
    if (discount.value !== 0) throw new RangeError("Discount is not valid");
    return 0;
  }
  const amount = discount.type === "fixed" ? discount.value : percentOf(base, discount.value);
  if (amount > base) throw new RangeError("Discount cannot be more than the amount");
  return amount;
}

/**
 * Q2: each line's discount comes off the line; the invoice discount comes off the sum of the
 * lines. Every figure is whole poisha; nothing is rounded a second time. Tax, shipping and the
 * rounding of the total (D100) are added last.
 */
export function saleTotals(
  lines: SaleTotalsLine[],
  discount: Discount,
  charges: Charges = NO_CHARGES,
): SaleTotals {
  if (!lines.length) throw new RangeError("A sale needs at least one line");
  const out = lines.map((l) => {
    whole(l.enteredQuantity, 1, "Quantity");
    whole(l.packQuantity, 1, "Pack quantity");
    whole(l.unitPrice, 0, "Price");
    if (l.unitPrice > MAX_SALE_UNIT_PRICE) throw new RangeError("Price is too large");
    const quantity = l.enteredQuantity * l.packQuantity;
    const gross = quantity * l.unitPrice;
    if (!Number.isSafeInteger(gross) || gross > MAX_SALE_TOTAL) {
      throw new RangeError("The sale is too large");
    }
    const off = discountAmount(gross, l.discount);
    return { quantity, gross, discountAmount: off, lineTotal: gross - off };
  });
  const gross = out.reduce((a, l) => a + l.gross, 0);
  if (gross > MAX_SALE_TOTAL) throw new RangeError("The sale is too large");
  const subtotal = out.reduce((a, l) => a + l.lineTotal, 0);
  const off = discountAmount(subtotal, discount);
  const extra = chargeFigures(subtotal - off, charges);
  if (extra.total > MAX_SALE_TOTAL) throw new RangeError("The sale is too large");
  return {
    lines: out,
    gross,
    lineDiscounts: gross - subtotal,
    subtotal,
    discountAmount: off,
    ...extra,
  };
}

/**
 * D60: is a discount within a personal maximum of `maxBp` basis points? A percentage is judged
 * as typed, so a limit of 10 % always allows 10 % whichever way the poisha rounds. A fixed amount
 * is judged against `base` as whole numbers, so the limit allows exactly its share and no more.
 */
export function withinDiscountLimit(
  discount: Discount,
  base: Poisha,
  maxBp: number | null,
): boolean {
  if (discount.type === "none" || discount.value === 0 || maxBp === null) return true;
  if (discount.type === "percent") return discount.value <= maxBp;
  return BigInt(discount.value) * BigInt(10_000) <= BigInt(maxBp) * BigInt(base);
}

export type SellableBatch = {
  batchId: string;
  expiryDate: string | null;
  /** Receipt order among batches with the same expiry date. */
  createdAt: string;
  /** Stock units at the selling location. */
  quantity: number;
};
export type Allocation = { batchId: string; quantity: number };

/** D61: earliest expiry first, no expiry date last, then the oldest receipt, then the id. */
export function fefoOrder<T extends SellableBatch>(batches: T[]): T[] {
  return [...batches].sort(
    (a, b) =>
      (a.expiryDate === null ? 1 : 0) - (b.expiryDate === null ? 1 : 0) ||
      (a.expiryDate ?? "").localeCompare(b.expiryDate ?? "") ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.batchId.localeCompare(b.batchId),
  );
}

/**
 * Take `quantity` stock units first-expiry-first-out. `batches` are the product's batches at the
 * location; `quantity` on each is reduced by what is taken, so that the next line of the same
 * product continues where this one stopped. Returns null, taking nothing, when the sellable
 * stock is not enough.
 */
export function allocateFefo(
  batches: SellableBatch[],
  quantity: number,
  today: string,
): Allocation[] | null {
  whole(quantity, 1, "Quantity");
  const usable = fefoOrder(
    batches.filter((b) => b.quantity > 0 && isSellable(b.expiryDate, today)),
  );
  if (usable.reduce((a, b) => a + b.quantity, 0) < quantity) return null;
  const out: Allocation[] = [];
  let left = quantity;
  for (const b of usable) {
    if (left === 0) break;
    const take = Math.min(left, b.quantity);
    b.quantity -= take;
    left -= take;
    out.push({ batchId: b.batchId, quantity: take });
  }
  return out;
}

/**
 * D91: the whole quantity out of one chosen lot, or why not: the lot is not on the shelf
 * ("missing"), is expired today ("expired", nothing overrides D62) or holds too little ("short").
 * Takes the units off `batches` like `allocateFefo`, so later lines see what is left.
 */
export function allocateFromBatch(
  batches: SellableBatch[],
  batchId: string,
  quantity: number,
  today: string,
):
  | { ok: true; allocation: Allocation }
  | { ok: false; reason: "missing" | "expired" | "short"; available: number } {
  whole(quantity, 1, "Quantity");
  const b = batches.find((x) => x.batchId === batchId);
  if (!b || b.quantity <= 0) return { ok: false, reason: "missing", available: 0 };
  if (!isSellable(b.expiryDate, today)) return { ok: false, reason: "expired", available: 0 };
  if (b.quantity < quantity) return { ok: false, reason: "short", available: b.quantity };
  b.quantity -= quantity;
  return { ok: true, allocation: { batchId, quantity } };
}

/** Stock units of a product that can be sold now, and those held back because they are expired. */
export function sellableQuantity(batches: SellableBatch[], today: string) {
  let sellable = 0;
  let expired = 0;
  for (const b of batches) {
    if (isSellable(b.expiryDate, today)) sellable += b.quantity;
    else expired += b.quantity;
  }
  return { sellable, expired };
}

/** D87: "advance" pays from the customer's advance balance; like card it gives no change. */
export type Tender = { method: PaymentMethod | "advance"; amount: Poisha };
export type Settlement = {
  /**
   * What each method really paid, cash first; the cash row is net of change. `index` is the
   * position of the tender it came from.
   */
  payments: (Tender & { index: number })[];
  paid: Poisha;
  due: Poisha;
  cashTendered: Poisha | null;
  change: Poisha;
};

/**
 * D63: set what the customer hands over against the total. Methods other than cash must not
 * pay more than is still open; cash above it is change. What stays open is due.
 */
export function settle(total: Poisha, tenders: Tender[]): Settlement {
  whole(total, 0, "Total");
  if (tenders.length > MAX_SALE_PAYMENTS) throw new RangeError("Too many payments");
  let open = total;
  const payments: Settlement["payments"] = [];
  tenders.forEach((t, index) => {
    if (t.method === "cash") return;
    whole(t.amount, 1, "Amount");
    if (t.amount > open) throw new RangeError("The payments are more than the total");
    open -= t.amount;
    payments.push({ method: t.method, amount: t.amount, index });
  });
  if (tenders.filter((x) => x.method === "cash").length > 1) {
    throw new RangeError("Enter the cash once");
  }
  const cashIndex = tenders.findIndex((x) => x.method === "cash");
  let cashTendered: Poisha | null = null;
  let change = 0;
  if (cashIndex >= 0) {
    cashTendered = tenders[cashIndex]!.amount;
    whole(cashTendered, 1, "Amount");
    const kept = Math.min(cashTendered, open);
    // Cash that would all be change pays nothing: there was nothing left to pay.
    if (kept === 0) throw new RangeError("The payments are more than the total");
    change = cashTendered - kept;
    open -= kept;
    payments.unshift({ method: "cash", amount: kept, index: cashIndex });
  }
  return { payments, paid: total - open, due: open, cashTendered, change };
}
