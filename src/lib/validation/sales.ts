import { z } from "zod";
import { parseTaka } from "@/lib/money";
import { parsePercentBp } from "@/lib/percent";
import {
  MAX_SALE_LINE_QUANTITY,
  MAX_SALE_LINES,
  MAX_SALE_PAYMENTS,
  MAX_SALE_TOTAL,
  MAX_SALE_UNIT_PRICE,
} from "@/lib/sales";
import { paymentMethod } from "@/lib/validation/payments";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters`)
    .optional()
    .transform((v) => (v ? v : null));

/** Taka when fixed, per cent when percent. A discount of zero is no discount. */
const Discount = z
  .object({
    type: z.enum(["none", "fixed", "percent"], "Choose a discount type"),
    value: z.string().trim().max(20).optional().default(""),
  })
  .optional()
  .transform((d, ctx) => {
    const none = { type: "none" as const, value: 0 };
    if (!d || d.type === "none") return none;
    try {
      if (d.type === "percent") {
        const bp = parsePercentBp(d.value || "0");
        return bp === 0 ? none : { type: d.type, value: bp };
      }
      const p = parseTaka(d.value || "0");
      if (p < 0 || p > MAX_SALE_TOTAL) throw new RangeError();
      return p === 0 ? none : { type: d.type, value: p };
    } catch {
      ctx.addIssue({
        code: "custom",
        path: ["value"],
        message:
          d.type === "percent"
            ? "Enter a percentage from 0 to 100, at most 2 decimals"
            : "Enter an amount of 0 or more, at most 2 decimals",
      });
      return z.NEVER;
    }
  });

const SaleLine = z.object({
  productId: z.uuid("Choose a product"),
  /** A pack size of the product; left out, the quantity is in the product's stock unit. */
  unitId: z
    .uuid("Choose a unit of this product")
    .nullish()
    .transform((v) => v ?? null),
  quantity: z
    .string("Quantity is required")
    .trim()
    .transform((v, ctx) => {
      if (!/^\d{1,6}$/.test(v) || Number(v) < 1 || Number(v) > MAX_SALE_LINE_QUANTITY) {
        ctx.addIssue({ code: "custom", message: "Enter a whole number of 1 or more" });
        return z.NEVER;
      }
      return Number(v);
    }),
  /** Taka per stock unit; left out, the product's own price is charged. */
  unitPrice: z
    .string()
    .trim()
    .max(20)
    .nullish()
    .transform((v, ctx) => {
      if (v === undefined || v === null || v === "") return null;
      try {
        const p = parseTaka(v);
        if (p < 0 || p > MAX_SALE_UNIT_PRICE) throw new RangeError();
        return p;
      } catch {
        ctx.addIssue({ code: "custom", message: "Enter a price of 0 or more, at most 2 decimals" });
        return z.NEVER;
      }
    }),
  discount: Discount,
});

const SalePayment = z.object({
  method: paymentMethod,
  /** For cash: what the customer hands over; above what is due it becomes change. */
  amount: z
    .string("Amount is required")
    .trim()
    .transform((v, ctx) => {
      try {
        const p = parseTaka(v);
        if (p <= 0 || p > MAX_SALE_TOTAL) throw new RangeError();
        return p;
      } catch {
        ctx.addIssue({ code: "custom", message: "Enter an amount above 0, at most 2 decimals" });
        return z.NEVER;
      }
    }),
  /** Card slip number, transaction id and the like. */
  reference: optionalText(60),
});

export const SaleInput = z
  .object({
    /** Left out: the Walk-in Customer. */
    customerId: z
      .uuid("Choose a customer")
      .nullish()
      .transform((v) => v ?? null),
    lines: z
      .array(SaleLine, "Add at least one product")
      .min(1, "Add at least one product")
      .max(MAX_SALE_LINES, `At most ${MAX_SALE_LINES} lines on one sale`),
    discount: Discount,
    payments: z
      .array(SalePayment)
      .max(MAX_SALE_PAYMENTS, `At most ${MAX_SALE_PAYMENTS} payments on one sale`)
      .optional()
      .default([]),
    note: optionalText(300),
  })
  .superRefine((v, ctx) => {
    if (v.payments.filter((p) => p.method === "cash").length > 1) {
      ctx.addIssue({ code: "custom", path: ["payments"], message: "Enter the cash once" });
    }
  });
export type SaleInput = z.infer<typeof SaleInput>;
