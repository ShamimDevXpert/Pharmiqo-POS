import { z } from "zod";
import { filterDate, idOrAll, pageFields, searchField } from "@/lib/validation/lists";
import { MAX_LINE_QUANTITY } from "@/lib/stock";

export const SaleReturnListQuery = z.object({
  q: searchField,
  branch: idOrAll("Invalid business location"),
  from: filterDate,
  to: filterDate,
  ...pageFields,
  sort: z
    .enum(["date", "reference", "invoice", "customer", "location", "total", "refund"])
    .optional()
    .default("date"),
  dir: z.enum(["asc", "desc"]).optional().default("desc"),
});
export type SaleReturnListQuery = z.infer<typeof SaleReturnListQuery>;

export const QuarantineQuery = z.object({
  q: searchField,
  branch: idOrAll("Invalid business location"),
  /** What is held now, or everything that went in and out. */
  view: z.enum(["held", "history"]).optional().default("held"),
  expiry: z.enum(["all", "ok", "expired"]).optional().default("all"),
  ...pageFields,
  sort: z
    .enum(["product", "lot", "expiry", "location", "quantity", "date"])
    .optional()
    .default("date"),
  dir: z.enum(["asc", "desc"]).optional().default("desc"),
});
export type QuarantineQuery = z.infer<typeof QuarantineQuery>;

/** D108: put held units back on the shelf, or write them off. */
export const QuarantineInput = z.object({
  action: z.enum(["release", "write_off"], "Choose what to do"),
  branchId: z.uuid("Choose a business location"),
  batchId: z.uuid("Choose a lot"),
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
  reason: z
    .string("Say why")
    .trim()
    .min(3, "Say why, in a few words")
    .max(300, "At most 300 characters"),
});
export type QuarantineInput = z.infer<typeof QuarantineInput>;
