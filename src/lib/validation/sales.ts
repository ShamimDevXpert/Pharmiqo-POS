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
import { PAYMENT_METHODS } from "@/lib/payments";
import { shippingAmount, shippingNote, taxRateId } from "@/lib/validation/charges";
import { paymentMethod } from "@/lib/validation/payments";
import { filterDate, idOrAll } from "@/lib/validation/purchases";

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

/**
 * D91: a line of a sale may name the lot it comes out of, with a reason. Saved carts never keep
 * it (D93): their lines use `SaleLine`, which drops these keys.
 */
const SaleLineWithLot = SaleLine.extend({
  batchId: z
    .uuid("Choose a lot")
    .nullish()
    .transform((v) => v ?? null),
  lotReason: z
    .string()
    .trim()
    .max(200, "At most 200 characters")
    .nullish()
    .transform((v) => (v ? v : null)),
}).transform((l, ctx) => {
  if (!l.batchId) return { ...l, lotReason: null };
  if (!l.lotReason || l.lotReason.length < 3) {
    ctx.addIssue({
      code: "custom",
      path: ["lotReason"],
      message: "Give the reason for choosing this lot (at least 3 characters)",
    });
    return z.NEVER;
  }
  return l;
});

/** D87: at a sale the customer's advance balance can pay too; it is not money handed over. */
export const SALE_PAYMENT_METHODS = [...PAYMENT_METHODS, "advance"] as const;
export type SalePaymentMethod = (typeof SALE_PAYMENT_METHODS)[number];

const SalePayment = z.object({
  method: z.enum(SALE_PAYMENT_METHODS, "Choose a payment method"),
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
  /** D84: the payment note of this row. */
  note: optionalText(200),
});

export const SaleInput = z
  .object({
    /** Left out: the Walk-in Customer. */
    customerId: z
      .uuid("Choose a customer")
      .nullish()
      .transform((v) => v ?? null),
    lines: z
      .array(SaleLineWithLot, "Add at least one product")
      .min(1, "Add at least one product")
      .max(MAX_SALE_LINES, `At most ${MAX_SALE_LINES} lines on one sale`),
    discount: Discount,
    /** D100: left out, the business's default tax; null, no tax. */
    taxRateId: taxRateId.nullable().optional(),
    shippingAmount,
    shippingNote,
    /** D69: the commission agent of this sale. */
    agentId: z
      .uuid("Choose a commission agent")
      .nullish()
      .transform((v) => v ?? null),
    payments: z
      .array(SalePayment)
      .max(MAX_SALE_PAYMENTS, `At most ${MAX_SALE_PAYMENTS} payments on one sale`)
      .optional()
      .default([]),
    note: optionalText(300),
    /** D84: for the staff only, never printed. */
    staffNote: optionalText(300),
    /** D80: the saved cart this sale comes from; it is marked sold with the sale. */
    draftId: z
      .uuid("Invalid saved cart")
      .nullish()
      .transform((v) => v ?? null),
    /**
     * D72: the total the seller was shown. When prices have changed since, the sale is refused
     * instead of being posted at another amount.
     */
    expectedTotal: z
      .string()
      .trim()
      .nullish()
      .transform((v, ctx) => {
        if (v === null || v === undefined || v === "") return null;
        try {
          const p = parseTaka(v);
          if (p < 0 || p > MAX_SALE_TOTAL) throw new RangeError();
          return p;
        } catch {
          ctx.addIssue({
            code: "custom",
            message: "Enter an amount of 0 or more, at most 2 decimals",
          });
          return z.NEVER;
        }
      }),
  })
  .superRefine((v, ctx) => {
    if (v.payments.filter((p) => p.method === "cash").length > 1) {
      ctx.addIssue({ code: "custom", path: ["payments"], message: "Enter the cash once" });
    }
    if (v.payments.filter((p) => p.method === "advance").length > 1) {
      ctx.addIssue({ code: "custom", path: ["payments"], message: "Enter the advance once" });
    }
  });
export type SaleInput = z.infer<typeof SaleInput>;

export const SALE_DRAFT_KINDS = ["draft", "quotation", "suspended"] as const;
export type SaleDraftKind = (typeof SALE_DRAFT_KINDS)[number];

/** D79: a cart saved as a draft, a quotation or a suspended sale. */
export const SaleDraftInput = z.object({
  kind: z.enum(SALE_DRAFT_KINDS, "Choose draft, quotation or suspend"),
  customerId: z
    .uuid("Choose a customer")
    .nullish()
    .transform((v) => v ?? null),
  lines: z
    .array(SaleLine, "Add at least one product")
    .min(1, "Add at least one product")
    .max(MAX_SALE_LINES, `At most ${MAX_SALE_LINES} lines on one sale`),
  discount: Discount,
  taxRateId: taxRateId.nullable().optional(),
  shippingAmount,
  shippingNote,
  agentId: z
    .uuid("Choose a commission agent")
    .nullish()
    .transform((v) => v ?? null),
  note: optionalText(300),
  staffNote: optionalText(300),
});
export type SaleDraftInput = z.infer<typeof SaleDraftInput>;

/** D82: Drafts and Quotations lists. */
export const SaleDraftListQuery = z.object({
  q: z.string().trim().max(100).optional().default(""),
  branch: idOrAll("Invalid business location"),
  customer: idOrAll("Invalid customer"),
  seller: z
    .string()
    .trim()
    .max(64)
    .regex(/^[A-Za-z0-9_-]*$/, "Invalid user")
    .optional()
    .default(""),
  /** open = not sold yet; sold = became a sale. */
  status: z.enum(["all", "open", "sold"]).optional().default("open"),
  from: filterDate,
  to: filterDate,
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((n) => [10, 25, 50, 100].includes(n), "Invalid page size")
    .optional()
    .default(25),
});
export type SaleDraftListQuery = z.infer<typeof SaleDraftListQuery>;

const optionalId = (message: string) =>
  z
    .union([z.literal(""), z.uuid(message)])
    .optional()
    .transform((v) => (v ? v : null));

/** POS product panel and search: text or a scanned code, narrowed by category and brand. */
export const PosProductQuery = z.object({
  q: z.string().trim().max(100, "At most 100 characters").optional().default(""),
  category: optionalId("Choose a category"),
  brand: optionalId("Choose a brand"),
  limit: z.coerce.number().int().min(1).max(60).optional().default(24),
});
export type PosProductQuery = z.infer<typeof PosProductQuery>;

/** POS customer search: name, customer id or mobile. */
export const PosCustomerQuery = z.object({
  q: z.string().trim().max(100, "At most 100 characters").optional().default(""),
  limit: z.coerce.number().int().min(1).max(20).optional().default(8),
});
export type PosCustomerQuery = z.infer<typeof PosCustomerQuery>;

export const SALE_PAYMENT_FILTERS = ["paid", "due", "partial"] as const;
export const SALE_SORTS = [
  "date",
  "invoice",
  "customer",
  "location",
  "total",
  "paid",
  "due",
  "items",
  "seller",
] as const;

/** D77: List POS / All sales filters (S-list reference), as a GET query. */
export const SaleListQuery = z.object({
  q: z.string().trim().max(100).optional().default(""),
  branch: idOrAll("Invalid business location"),
  customer: idOrAll("Invalid customer"),
  /** paid = nothing owed; due = nothing paid yet; partial = some paid, some owed. */
  payment: z
    .enum(["all", ...SALE_PAYMENT_FILTERS])
    .optional()
    .default("all"),
  /** A user id (text ids from the auth library). */
  seller: z
    .string()
    .trim()
    .max(64)
    .regex(/^[A-Za-z0-9_-]*$/, "Invalid user")
    .optional()
    .default(""),
  agent: idOrAll("Invalid commission agent"),
  /** Business dates (Asia/Dhaka), DD-MM-YYYY as typed or ISO. */
  from: filterDate,
  to: filterDate,
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((n) => [10, 25, 50, 100].includes(n), "Invalid page size")
    .optional()
    .default(25),
  sort: z.enum(SALE_SORTS).optional().default("date"),
  dir: z.enum(["asc", "desc"]).optional().default("desc"),
});
export type SaleListQuery = z.infer<typeof SaleListQuery>;

/** D85/D86: money received from a named customer; with `saleId`, for that sale only. */
export const CustomerPaymentInput = z.object({
  customerId: z.uuid("Choose a customer"),
  saleId: z
    .uuid("Invalid sale")
    .nullish()
    .transform((v) => v ?? null),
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
  method: paymentMethod,
  reference: optionalText(60),
  note: optionalText(300),
});
export type CustomerPaymentInput = z.infer<typeof CustomerPaymentInput>;

/** D94: a sale return; quantities in stock units per sold lot. */
export const SaleReturnInput = z
  .object({
    lines: z
      .array(
        z.object({
          saleLineId: z.uuid("Choose a line of the sale"),
          batchId: z.uuid("Choose a lot of the line"),
          quantity: z
            .string("Quantity is required")
            .trim()
            .transform((v, ctx) => {
              if (!/^\d{1,6}$/.test(v) || Number(v) < 1) {
                ctx.addIssue({ code: "custom", message: "Enter a whole number of 1 or more" });
                return z.NEVER;
              }
              return Number(v);
            }),
        }),
        "Enter what is returned",
      )
      .min(1, "Enter at least one quantity to return")
      .max(MAX_SALE_LINES * 10, "Too many lines"),
    /** D96: how money is paid back, when any is. */
    refundMethod: z.enum(PAYMENT_METHODS, "Choose how the money is paid back").default("cash"),
    refundReference: optionalText(60),
    note: optionalText(300),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    v.lines.forEach((l, i) => {
      const k = `${l.saleLineId}:${l.batchId}`;
      if (seen.has(k)) {
        ctx.addIssue({
          code: "custom",
          path: ["lines", i, "batchId"],
          message: "This lot is entered twice",
        });
      }
      seen.add(k);
    });
  });
export type SaleReturnInput = z.infer<typeof SaleReturnInput>;
