import { z } from "zod";
import { isValidIsoDate } from "@/lib/dates";
import { parseTaka } from "@/lib/money";
import { MAX_LINE_QUANTITY, MAX_OPENING_LINES } from "@/lib/stock";

/** ৳9,99,999.99 per stock unit: far above any medicine, and keeps line values in safe range. */
const MAX_UNIT_COST = 99_999_999;

const OpeningLine = z.object({
  quantity: z
    .string("Quantity is required")
    .trim()
    .transform((v, ctx) => {
      if (!/^\d{1,7}$/.test(v) || Number(v) < 1 || Number(v) > MAX_LINE_QUANTITY) {
        ctx.addIssue({ code: "custom", message: "Enter a whole number from 1 to 1000000" });
        return z.NEVER;
      }
      return Number(v);
    }),
  /** Taka per stock unit as typed; 0 = free goods. */
  unitCost: z
    .string("Cost is required")
    .trim()
    .transform((v, ctx) => {
      try {
        const p = parseTaka(v);
        if (p < 0 || p > MAX_UNIT_COST) throw new RangeError();
        return p;
      } catch {
        ctx.addIssue({
          code: "custom",
          message: "Enter an amount from 0 to 999999.99, at most 2 decimals",
        });
        return z.NEVER;
      }
    }),
  lotNumber: z
    .string()
    .trim()
    .max(40, "At most 40 characters")
    .optional()
    .transform((v) => (v ? v : null)),
  /** ISO date, or null when the goods explicitly do not expire. Leaving it out is an error. */
  expiryDate: z
    .union([z.string(), z.null()], "Enter the expiry date, or tick No expiry date")
    .superRefine((v, ctx) => {
      if (v === null) return;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || !isValidIsoDate(v)) {
        ctx.addIssue({ code: "custom", message: "Enter the expiry date, or tick No expiry date" });
      } else if (v < "2000-01-01" || v > "2100-12-31") {
        ctx.addIssue({ code: "custom", message: "Check the year" });
      }
    }),
});

export const OpeningStockInput = z.object({
  branchId: z.uuid("Choose a business location"),
  lines: z
    .array(OpeningLine)
    .min(1, "Add at least one line")
    .max(MAX_OPENING_LINES, `At most ${MAX_OPENING_LINES} lines at a time`),
});
export type OpeningStockInput = z.infer<typeof OpeningStockInput>;

/** Header that makes a posting safe to retry. */
export const IdempotencyKey = z
  .string("Idempotency-Key header is required")
  .regex(/^[A-Za-z0-9_-]{16,64}$/, "Idempotency-Key must be 16 to 64 letters, digits, - or _");
