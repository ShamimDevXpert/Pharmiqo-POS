import { z } from "zod";

const idOrAll = (message: string) =>
  z
    .string()
    .optional()
    .default("")
    .refine((v) => v === "" || z.uuid().safeParse(v).success, message);
/** "" = any, "none" = products without one, or an id. */
const idOrNone = (message: string) =>
  z
    .string()
    .optional()
    .default("")
    .refine((v) => v === "" || v === "none" || z.uuid().safeParse(v).success, message);

const paging = {
  q: z.string().trim().max(100).optional().default(""),
  branch: idOrAll("Invalid business location"),
  category: idOrNone("Invalid category"),
  brand: idOrNone("Invalid brand"),
  unit: idOrAll("Invalid unit"),
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((n) => [10, 25, 50, 100].includes(n), "Invalid page size")
    .optional()
    .default(25),
  dir: z.enum(["asc", "desc"]).optional().default("asc"),
};

export const STOCK_VIEWS = ["all", "in", "alert", "out"] as const;
/** D51. `alert` = at or below the product's alert quantity (zero included). */
export const StockReportQuery = z.object({
  ...paging,
  view: z.enum(STOCK_VIEWS).optional().default("all"),
  sort: z
    .enum(["name", "sku", "location", "category", "brand", "quantity", "expiry", "value"])
    .optional()
    .default("name"),
});
export type StockReportQuery = z.infer<typeof StockReportQuery>;

export const EXPIRY_VIEWS = [
  "all",
  "attention",
  "expired",
  "soon",
  "d30",
  "d60",
  "d90",
  "none",
] as const;
/**
 * D52. `d30` = not expired and expiring within 30 days, and so on; `soon` = not
 * expired and expiring within the alert days of Settings; `attention` = that or expired (what the
 * dashboard alert counts).
 */
export const StockExpiryQuery = z.object({
  ...paging,
  view: z.enum(EXPIRY_VIEWS).optional().default("all"),
  sort: z
    .enum(["expiry", "name", "sku", "location", "quantity", "lot"])
    .optional()
    .default("expiry"),
});
export type StockExpiryQuery = z.infer<typeof StockExpiryQuery>;
