/**
 * What is added to the goods of a sale or a purchase (D100): tax on the goods after every discount,
 * then shipping (not taxed), then the rounding of the total. Integers of poisha only.
 */
import { percentOf, type Poisha } from "@/lib/money";

export type Charges = {
  /** Basis points; 0 = no tax. */
  taxRateBp: number;
  shippingAmount: Poisha;
  /** Round the total to this many poisha (half up); 0 = not at all. */
  roundTo?: number;
  /** A rounding typed from the supplier's invoice; used by purchases instead of `roundTo`. */
  roundOff?: Poisha;
};
export type ChargeFigures = {
  taxAmount: Poisha;
  shippingAmount: Poisha;
  /** What the rounding added (or took off, below 0). */
  roundOff: Poisha;
  total: Poisha;
};

export const NO_CHARGES: Charges = { taxRateBp: 0, shippingAmount: 0 };
/** ৳9,99,999.99 */
export const MAX_SHIPPING: Poisha = 99_999_999;
/** The most a typed rounding may be, either way: ৳99.99 (also a CHECK in the database). */
export const MAX_ROUND_OFF: Poisha = 9_999;
/** The choices in Settings: none, whole taka, five taka. */
export const ROUND_TO = [0, 100, 500] as const;

export function chargeFigures(goods: Poisha, c: Charges): ChargeFigures {
  if (!Number.isSafeInteger(c.shippingAmount) || c.shippingAmount < 0) {
    throw new RangeError("Shipping is not valid");
  }
  if (c.shippingAmount > MAX_SHIPPING) throw new RangeError("Shipping is too large");
  const taxAmount = percentOf(goods, c.taxRateBp);
  const exact = goods + taxAmount + c.shippingAmount;
  let roundOff = c.roundOff ?? 0;
  if (!Number.isSafeInteger(roundOff) || Math.abs(roundOff) > MAX_ROUND_OFF) {
    throw new RangeError("Round off is not valid");
  }
  if (c.roundTo) {
    roundOff = Math.floor((exact + c.roundTo / 2) / c.roundTo) * c.roundTo - exact;
  }
  const total = exact + roundOff;
  if (total < 0) throw new RangeError("Round off cannot be more than the total");
  return { taxAmount, shippingAmount: c.shippingAmount, roundOff, total };
}
