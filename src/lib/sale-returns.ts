import { allocate, type Poisha } from "@/lib/money";
import { returnAmount } from "@/lib/purchase-returns";
import { spread } from "@/lib/purchases";

/** "SR2026/0007"; the number grows past four digits when a year needs it. */
export function saleReturnReference(year: number, n: number): string {
  return `SR${year}/${String(n).padStart(4, "0")}`;
}

/**
 * D95: what each line of a sale cost the customer: its line total less its share of the
 * invoice discount, plus its share of `extra`: the tax and the rounding of the sale (D101; shipping
 * is not given back). The shares follow the line totals and add up exactly.
 */
export function lineNets(
  lineTotals: Poisha[],
  invoiceDiscount: Poisha,
  extra: Poisha = 0,
): Poisha[] {
  const shares =
    invoiceDiscount === 0 || lineTotals.every((t) => t === 0)
      ? lineTotals.map(() => 0)
      : allocate(invoiceDiscount, lineTotals);
  return spread(
    extra,
    lineTotals.map((t, i) => t - shares[i]!),
  );
}

/**
 * D95: the value of `returning` units of a line that sold `sold` units for `net` in all, when
 * `returnedBefore` units of the line came back earlier. Successive returns add up, so a full
 * return gives back exactly `net`.
 */
export function saleReturnValue(
  net: Poisha,
  sold: number,
  returnedBefore: number,
  returning: number,
): Poisha {
  return returnAmount(net, sold, returnedBefore, returning);
}

/**
 * D96: a return worth `total` first lowers what the sale still owes (`due`); the rest is paid
 * back in money.
 */
export function settleReturn(total: Poisha, due: Poisha): { credit: Poisha; refund: Poisha } {
  if (!Number.isSafeInteger(total) || total <= 0)
    throw new RangeError("Return total must be above 0");
  const credit = Math.min(total, Math.max(due, 0));
  return { credit, refund: total - credit };
}
