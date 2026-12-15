import { isValidIsoDate } from "@/lib/dates";
import type { PurchaseStatus } from "@/lib/purchases";

export const PAYMENT_METHODS = [
  "cash",
  "card",
  "bkash",
  "nagad",
  "bank",
  "cheque",
  "other",
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
/**
 * What a payment row can carry: a method someone chose, or `return_credit` for the value of a
 * purchase return set against the purchase (written only by the return's adjustment, D49).
 */
export type LedgerMethod = PaymentMethod | "return_credit";

/** D01 §5.2, plus "none" for a purchase that is not received yet (nothing is owed). */
export type PaymentStatus = "none" | "paid" | "due" | "partial" | "overdue" | "partial_overdue";

/**
 * Purchase date + pay term as an ISO date; null without a pay term. A month that is too short
 * ends on its last day (31 January + 1 month = 28 or 29 February), as PostgreSQL does.
 */
export function dueDate(
  purchaseDate: string,
  payTermValue: number | null,
  payTermUnit: "days" | "months" | null,
): string | null {
  if (payTermValue === null || payTermUnit === null) return null;
  if (!isValidIsoDate(purchaseDate)) throw new RangeError(`Invalid date: ${purchaseDate}`);
  if (!Number.isInteger(payTermValue) || payTermValue < 1) throw new RangeError("Invalid pay term");
  const [y, m, d] = purchaseDate.split("-").map(Number) as [number, number, number];
  if (payTermUnit === "days") {
    return new Date(Date.UTC(y, m - 1, d + payTermValue)).toISOString().slice(0, 10);
  }
  const first = new Date(Date.UTC(y, m - 1 + payTermValue, 1));
  const lastDay = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  first.setUTCDate(Math.min(d, lastDay));
  return first.toISOString().slice(0, 10);
}

/** Status of a purchase on business day `today`. The due date itself is not yet overdue. */
export function paymentStatus(p: {
  status: PurchaseStatus;
  total: number;
  paid: number;
  dueDate: string | null;
  today: string;
}): PaymentStatus {
  if (p.status !== "received") return "none";
  if (p.paid >= p.total) return "paid";
  const late = p.dueDate !== null && p.dueDate < p.today;
  if (p.paid > 0) return late ? "partial_overdue" : "partial";
  return late ? "overdue" : "due";
}
