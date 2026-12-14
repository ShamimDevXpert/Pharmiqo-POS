/** Cash registers (D55–D57): limits and figures shared by the form, the API and the pages. */
import type { Poisha } from "@/lib/money";

/** ৳99,999,999.99 */
export const MAX_REGISTER_CASH: Poisha = 9_999_999_999;
export const MAX_SLIPS = 9999;

export type RegisterStatus = "open" | "closed";

/** Counted minus expected: above zero the drawer holds more than it should, below zero less. */
export function cashDifference(countedCash: Poisha, expectedCash: Poisha): Poisha {
  return countedCash - expectedCash;
}

export type CashState = "exact" | "over" | "short";
export function cashState(difference: Poisha): CashState {
  return difference === 0 ? "exact" : difference > 0 ? "over" : "short";
}

/** Whole hours a register has been open; a shift over 24 hours is flagged in the list. */
export function hoursOpen(openedAt: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - openedAt.getTime()) / 3_600_000));
}
export const LONG_SHIFT_HOURS = 24;

/** D56: closing with less cash than expected needs the reason in the note. */
export const SHORTAGE_REASON_REQUIRED = "Give the reason for the shortage";
