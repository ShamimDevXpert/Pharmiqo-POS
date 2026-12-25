import { z } from "zod";
import { isValidIsoDate, parseDisplayDate } from "@/lib/dates";
import { MAX_PURCHASE_LINES } from "@/lib/purchases";
import { MAX_LINE_QUANTITY } from "@/lib/stock";
import { paymentAmount, paymentMethod } from "@/lib/validation/payments";

const isoDate = (required: string) =>
  z
    .string(required)
    .refine(
      (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && isValidIsoDate(v) && v >= "2000-01-01",
      required,
    );

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters`)
    .optional()
    .transform((v) => (v ? v : null));

export const PurchaseReturnInput = z
  .object({
    /** The received purchase the goods came from. */
    purchaseId: z.uuid("Choose a purchase"),
    returnDate: isoDate("Enter the return date"),
    note: optionalText(500),
    lines: z
      .array(
        z.object({
          purchaseLineId: z.uuid("Choose a line of the purchase"),
          /** Stock units sent back, as typed. */
          quantity: z
            .string("Quantity is required")
            .trim()
            .transform((v, ctx) => {
              if (!/^\d{1,7}$/.test(v) || Number(v) < 1 || Number(v) > MAX_LINE_QUANTITY) {
                ctx.addIssue({ code: "custom", message: "Enter a whole number of 1 or more" });
                return z.NEVER;
              }
              return Number(v);
            }),
        }),
      )
      .min(1, "Enter a quantity for at least one product")
      .max(MAX_PURCHASE_LINES),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    v.lines.forEach((l, i) => {
      if (seen.has(l.purchaseLineId)) {
        ctx.addIssue({
          code: "custom",
          path: ["lines", i, "purchaseLineId"],
          message: "This line is listed twice",
        });
      }
      seen.add(l.purchaseLineId);
    });
  });
export type PurchaseReturnInput = z.infer<typeof PurchaseReturnInput>;

export const ReturnSettlementInput = z
  .object({
    /** Money received from the supplier, or the value set against the purchase's due. */
    kind: z.enum(["refund", "adjustment"], "Choose how the return is settled"),
    amount: paymentAmount,
    /** Needed for a refund; ignored for an adjustment. */
    method: paymentMethod.optional(),
    paidOn: isoDate("Enter the date"),
    reference: optionalText(60),
    note: optionalText(300),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "refund" && !v.method) {
      ctx.addIssue({ code: "custom", path: ["method"], message: "Choose a payment method" });
    }
  });
export type ReturnSettlementInput = z.infer<typeof ReturnSettlementInput>;

/** A list filter date: DD-MM-YYYY as typed, or ISO; "" = no limit. */
const filterDate = z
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
const idOrAll = (message: string) =>
  z
    .string()
    .optional()
    .default("")
    .refine((v) => v === "" || z.uuid().safeParse(v).success, message);

export const PurchaseReturnListQuery = z.object({
  q: z.string().trim().max(100).optional().default(""),
  branch: idOrAll("Invalid business location"),
  supplier: idOrAll("Invalid supplier"),
  purchase: idOrAll("Invalid purchase"),
  /** Refund status; "unpaid" = anything the supplier still owes. */
  payment: z.enum(["all", "unpaid", "due", "partial", "paid"]).optional().default("all"),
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
    .enum(["date", "reference", "parent", "location", "supplier", "total", "due", "added"])
    .optional()
    .default("date"),
  dir: z.enum(["asc", "desc"]).optional().default("desc"),
});
export type PurchaseReturnListQuery = z.infer<typeof PurchaseReturnListQuery>;
