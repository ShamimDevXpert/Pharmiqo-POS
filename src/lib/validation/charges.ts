import { z } from "zod";
import { MAX_ROUND_OFF, MAX_SHIPPING } from "@/lib/charges";
import { parseTaka } from "@/lib/money";

/** Taka as typed; blank = 0. */
export const shippingAmount = z
  .string()
  .trim()
  .max(20)
  .nullish()
  .transform((v, ctx) => {
    if (!v) return 0;
    try {
      const p = parseTaka(v);
      if (p < 0 || p > MAX_SHIPPING) throw new RangeError();
      return p;
    } catch {
      ctx.addIssue({ code: "custom", message: "Enter an amount of 0 or more, at most 2 decimals" });
      return z.NEVER;
    }
  });

export const shippingNote = z
  .string()
  .trim()
  .max(200, "At most 200 characters")
  .nullish()
  .transform((v) => (v ? v : null));

/** Taka as typed, minus allowed; blank = 0. */
export const roundOff = z
  .string()
  .trim()
  .max(20)
  .nullish()
  .transform((v, ctx) => {
    if (!v) return 0;
    try {
      const p = parseTaka(v);
      if (Math.abs(p) > MAX_ROUND_OFF) throw new RangeError();
      return p;
    } catch {
      ctx.addIssue({ code: "custom", message: "Enter an amount from -99.99 to 99.99" });
      return z.NEVER;
    }
  });

export const taxRateId = z.union([
  z.uuid("Choose a tax rate"),
  z.literal("").transform(() => null),
]);
