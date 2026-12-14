import type { Poisha } from "@/lib/money";

/** "PR2026/0007"; the number grows past four digits when a year needs it. */
export function purchaseReturnReference(year: number, n: number): string {
  return `PR${year}/${String(n).padStart(4, "0")}`;
}

const whole = (n: number, min: number, label: string) => {
  if (!Number.isSafeInteger(n) || n < min) throw new RangeError(`${label} must be a whole number`);
};

/** What the first `units` of a line are worth: their share of `net`, rounded half up. */
function worth(net: Poisha, quantity: number, units: number): Poisha {
  const q = BigInt(quantity);
  return Number((2n * BigInt(net) * BigInt(units) + q) / (2n * q));
}

/**
 * D48: what the supplier owes for `returning` stock units of a purchase line that held
 * `quantity` units and cost `net` in all (line total minus its discount share), when
 * `alreadyReturned` units went back before. The amounts of successive returns always add up to
 * the worth of all the units returned, so returning the whole line gives back exactly `net`.
 */
export function returnAmount(
  net: Poisha,
  quantity: number,
  alreadyReturned: number,
  returning: number,
): Poisha {
  whole(net, 0, "Net cost");
  whole(quantity, 1, "Quantity");
  whole(alreadyReturned, 0, "Returned quantity");
  whole(returning, 1, "Return quantity");
  if (alreadyReturned + returning > quantity) {
    throw new RangeError("Cannot return more than was received");
  }
  return worth(net, quantity, alreadyReturned + returning) - worth(net, quantity, alreadyReturned);
}

export type ReturnPaymentStatus = "paid" | "partial" | "due";

/** Refund status of a return worth `total` of which `settled` was refunded or adjusted. */
export function returnPaymentStatus(total: Poisha, settled: Poisha): ReturnPaymentStatus {
  if (settled >= total) return "paid";
  return settled > 0 ? "partial" : "due";
}
