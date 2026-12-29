import { z } from "zod";
import { isValidIsoDate, parseDisplayDate } from "@/lib/dates";
import { parseTaka } from "@/lib/money";
import { PAYMENT_METHODS } from "@/lib/payments";
import { parsePercentBp } from "@/lib/percent";
import { MAX_PURCHASE_LINES, MAX_PURCHASE_SUBTOTAL, MAX_PURCHASE_UNIT_COST } from "@/lib/purchases";
import { MAX_LINE_QUANTITY } from "@/lib/stock";
import { roundOff, shippingAmount, shippingNote, taxRateId } from "@/lib/validation/charges";

const isoDate = (required: string) =>
  z.string(required).refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && isValidIsoDate(v), required);

const PurchaseLine = z
  .object({
    productId: z.uuid("Choose a product"),
    /** The product's stock unit or one of its pack sizes. */
    unitId: z.uuid("Choose a unit"),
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
    /** Taka per entered unit as typed; 0 = free goods. */
    unitCost: z
      .string("Cost is required")
      .trim()
      .transform((v, ctx) => {
        try {
          const p = parseTaka(v);
          if (p < 0 || p > MAX_PURCHASE_UNIT_COST) throw new RangeError();
          return p;
        } catch {
          ctx.addIssue({
            code: "custom",
            message: "Enter an amount from 0 to 9999999.99, at most 2 decimals",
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
    /** ISO date; null = not entered (allowed until the goods are received). */
    expiryDate: z
      .union([z.string(), z.null()])
      .optional()
      .transform((v) => v || null)
      .superRefine((v, ctx) => {
        if (v === null) return;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || !isValidIsoDate(v)) {
          ctx.addIssue({ code: "custom", message: "Enter a valid expiry date" });
        } else if (v < "2000-01-01" || v > "2100-12-31") {
          ctx.addIssue({ code: "custom", message: "Check the year" });
        }
      }),
    /** The goods do not expire. */
    noExpiry: z.boolean().optional().default(false),
  })
  .transform((l) => (l.noExpiry ? { ...l, expiryDate: null } : l));

const Discount = z
  .object({
    type: z.enum(["none", "fixed", "percent"], "Choose a discount type"),
    /** Taka when fixed, per cent when percent; ignored when none. */
    value: z.string().trim().max(20).optional().default(""),
  })
  .transform((d, ctx) => {
    if (d.type === "none") return { type: d.type, value: 0 };
    try {
      if (d.type === "percent") return { type: d.type, value: parsePercentBp(d.value || "0") };
      const p = parseTaka(d.value || "0");
      if (p < 0 || p > MAX_PURCHASE_SUBTOTAL) throw new RangeError();
      return { type: d.type, value: p };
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

const payTermPair = "Enter both the pay term and its unit, or neither";

export const PurchaseInput = z
  .object({
    branchId: z.uuid("Choose a business location"),
    supplierId: z.uuid("Choose a supplier"),
    /** Blank = generate PO<year>/<number>. */
    referenceNo: z
      .string()
      .trim()
      .max(30, "At most 30 characters")
      .regex(/^[A-Za-z0-9][A-Za-z0-9 ./_#-]*$|^$/, "Use letters, digits, spaces and . / _ # - only")
      .optional()
      .transform((v) => (v ? v : null)),
    purchaseDate: isoDate("Enter the purchase date").refine(
      (v) => v >= "2000-01-01",
      "Check the year",
    ),
    status: z.enum(["ordered", "received"], "Choose a purchase status"),
    payTermValue: z
      .string()
      .trim()
      .optional()
      .transform((v, ctx) => {
        if (!v) return null;
        if (!/^\d{1,4}$/.test(v) || Number(v) < 1 || Number(v) > 3650) {
          ctx.addIssue({ code: "custom", message: "Pay term must be a whole number 1–3650" });
          return z.NEVER;
        }
        return Number(v);
      }),
    payTermUnit: z
      .enum(["days", "months", ""])
      .optional()
      .transform((v) => (v ? v : null)),
    discount: Discount,
    /** D101: as on the supplier's invoice. Left out: no tax. */
    taxRateId: taxRateId.nullish().transform((v) => v ?? null),
    shippingAmount,
    shippingNote,
    roundOff,
    note: z
      .string()
      .trim()
      .max(500, "At most 500 characters")
      .optional()
      .transform((v) => (v ? v : null)),
    /** Money paid to the supplier now; only with status Received. Blank amount = none. */
    payment: z
      .object({
        amount: z.string().trim().max(20).optional().default(""),
        method: z.enum(PAYMENT_METHODS, "Choose a payment method").optional().default("cash"),
      })
      .optional()
      .transform((v, ctx) => {
        if (!v || !v.amount) return null;
        try {
          const amount = parseTaka(v.amount);
          if (amount < 0 || amount > MAX_PURCHASE_SUBTOTAL) throw new RangeError();
          return amount === 0 ? null : { amount, method: v.method };
        } catch {
          ctx.addIssue({
            code: "custom",
            path: ["amount"],
            message: "Enter an amount of 0 or more, at most 2 decimals",
          });
          return z.NEVER;
        }
      }),
    lines: z
      .array(PurchaseLine)
      .min(1, "Add at least one product")
      .max(MAX_PURCHASE_LINES, `At most ${MAX_PURCHASE_LINES} lines per purchase`),
  })
  .superRefine((v, ctx) => {
    if (v.payment && v.status !== "received") {
      ctx.addIssue({
        code: "custom",
        path: ["payment", "amount"],
        message: "A payment can be recorded only when the purchase is Received",
      });
    }
    if ((v.payTermValue === null) !== (v.payTermUnit === null)) {
      ctx.addIssue({
        code: "custom",
        path: [v.payTermValue === null ? "payTermValue" : "payTermUnit"],
        message: payTermPair,
      });
    }
  });
export type PurchaseInput = z.infer<typeof PurchaseInput>;

export const UpdatePurchaseInput = z.intersection(
  PurchaseInput,
  z.object({ expectedUpdatedAt: z.iso.datetime({ offset: true }) }),
);
export type UpdatePurchaseInput = z.infer<typeof UpdatePurchaseInput>;

export const ReceivePurchaseInput = z.object({
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
});

/** A list filter date: DD-MM-YYYY as typed, or ISO; "" = no limit. */
export const filterDate = z
  .string()
  .trim()
  .optional()
  .default("")
  .transform((v, ctx) => {
    if (!v) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(v) && isValidIsoDate(v)) return v;
    try {
      return parseDisplayDate(v);
    } catch {
      ctx.addIssue({ code: "custom", message: "Use the format DD-MM-YYYY" });
      return z.NEVER;
    }
  });
export const idOrAll = (message: string) =>
  z
    .string()
    .optional()
    .default("")
    .refine((v) => v === "" || z.uuid().safeParse(v).success, message);

export const PurchaseListQuery = z.object({
  q: z.string().trim().max(100).optional().default(""),
  branch: idOrAll("Invalid business location"),
  supplier: idOrAll("Invalid supplier"),
  status: z.enum(["all", "ordered", "received"]).optional().default("all"),
  /** Payment status; "unpaid" = anything still owed. */
  payment: z
    .enum(["all", "unpaid", "paid", "due", "partial", "overdue", "partial_overdue"])
    .optional()
    .default("all"),
  from: filterDate,
  to: filterDate,
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((n) => [10, 25, 50, 100].includes(n), "Invalid page size")
    .optional()
    .default(25),
  sort: z
    .enum(["date", "reference", "location", "supplier", "status", "total", "due", "added"])
    .optional()
    .default("date"),
  dir: z.enum(["asc", "desc"]).optional().default("desc"),
});
export type PurchaseListQuery = z.infer<typeof PurchaseListQuery>;
