import { chargeFigures, NO_CHARGES, type Charges } from "@/lib/charges";
import { allocate, percentOf, type Poisha } from "@/lib/money";

export const MAX_PURCHASE_LINES = 100;
/** ৳99,99,999.99 per entered unit (a pack can cost far more than one tablet). */
export const MAX_PURCHASE_UNIT_COST = 999_999_999;
/** ৳99,99,99,999.99: keeps every sum and product in this file an exact integer. */
export const MAX_PURCHASE_SUBTOTAL = 99_999_999_999;

export type PurchaseStatus = "ordered" | "received";
export type DiscountType = "none" | "fixed" | "percent";
export type Discount = {
  type: DiscountType;
  /** Poisha when fixed, basis points when percent. */ value: number;
};

export type TotalsLine = {
  /** Quantity in the unit the line was entered in. */
  enteredQuantity: number;
  /** Stock units per entered unit (1 for the stock unit). */
  packQuantity: number;
  /** Poisha per entered unit. */
  unitCost: Poisha;
};

export type PurchaseTotals = {
  lines: {
    /** Stock units. */
    quantity: number;
    lineTotal: Poisha;
    /** This line's share of the purchase discount. */
    discountShare: Poisha;
    /**
     * What the goods of the line cost with their share of the tax and the rounding, but not of the
     * shipping: this is what a return is worth (D101).
     */
    goodsNet: Poisha;
    /** Cost of one stock unit after the discount, with tax and shipping, half up (D40, D101). */
    stockUnitCost: Poisha;
  }[];
  subtotal: Poisha;
  discountAmount: Poisha;
  taxAmount: Poisha;
  shippingAmount: Poisha;
  roundOff: Poisha;
  total: Poisha;
};

const whole = (n: number, min: number, label: string) => {
  if (!Number.isSafeInteger(n) || n < min) throw new RangeError(`${label} must be a whole number`);
};

/**
 * `nets` with `extra` shared out over them by value. A line never goes below 0: a rounding down
 * that is more than the goods are worth takes them to 0 (the rest of it was on the shipping).
 */
export function spread(extra: Poisha, nets: Poisha[]): Poisha[] {
  const sum = nets.reduce((a, b) => a + b, 0);
  if (extra === 0 || sum === 0) return [...nets];
  const shares = allocate(Math.max(extra, -sum), nets);
  return nets.map((n, i) => n + shares[i]!);
}

/**
 * Every figure of a purchase, from integers only (D40). The discount is spread over the lines
 * in proportion to their totals so that the shares add up to it exactly; the supplier is owed
 * `total`, and each batch costs (line total − share) ÷ stock units, rounded half up. Tax,
 * shipping and rounding are part of what the goods cost, so they are spread over the lines too
 * (D101): by value, or by quantity when every line was free.
 */
export function purchaseTotals(
  lines: TotalsLine[],
  discount: Discount,
  charges: Charges = NO_CHARGES,
): PurchaseTotals {
  if (!lines.length) throw new RangeError("A purchase needs at least one line");
  const lineTotals = lines.map((l) => {
    whole(l.enteredQuantity, 1, "Quantity");
    whole(l.packQuantity, 1, "Pack quantity");
    whole(l.unitCost, 0, "Cost");
    if (l.unitCost > MAX_PURCHASE_UNIT_COST) throw new RangeError("Cost is too large");
    const lineTotal = l.enteredQuantity * l.unitCost;
    if (lineTotal > MAX_PURCHASE_SUBTOTAL) throw new RangeError("The purchase is too large");
    return lineTotal;
  });
  const subtotal = lineTotals.reduce((a, b) => a + b, 0);
  if (subtotal > MAX_PURCHASE_SUBTOTAL) throw new RangeError("The purchase is too large");
  whole(discount.value, 0, "Discount");
  const discountAmount =
    discount.type === "none"
      ? 0
      : discount.type === "fixed"
        ? discount.value
        : percentOf(subtotal, discount.value);
  if (discountAmount > subtotal) {
    throw new RangeError("Discount cannot be more than the subtotal");
  }
  const shares =
    discountAmount === 0 ? lineTotals.map(() => 0) : allocate(discountAmount, lineTotals);
  const extra = chargeFigures(subtotal - discountAmount, charges);
  if (extra.total > MAX_PURCHASE_SUBTOTAL) throw new RangeError("The purchase is too large");
  const nets = lineTotals.map((x, i) => x - shares[i]!);
  const goods = spread(extra.taxAmount + extra.roundOff, nets);
  const quantities = lines.map((l) => l.enteredQuantity * l.packQuantity);
  const shipping = extra.shippingAmount
    ? allocate(extra.shippingAmount, nets.some((n) => n > 0) ? nets : quantities)
    : nets.map(() => 0);
  return {
    lines: lines.map((_, i) => {
      const quantity = quantities[i]!;
      const net = goods[i]! + shipping[i]!;
      return {
        quantity,
        lineTotal: lineTotals[i]!,
        discountShare: shares[i]!,
        goodsNet: goods[i]!,
        stockUnitCost: Math.floor((2 * net + quantity) / (2 * quantity)),
      };
    }),
    subtotal,
    discountAmount,
    ...extra,
  };
}

/** "PO2026/0007"; the number grows past four digits when a year needs it. */
export function purchaseReference(year: number, n: number): string {
  return `PO${year}/${String(n).padStart(4, "0")}`;
}

export const PURCHASE_STATUS_LABEL: Record<
  PurchaseStatus,
  "purchases.status.ordered" | "purchases.status.received"
> = {
  ordered: "purchases.status.ordered",
  received: "purchases.status.received",
};
