import { z } from "zod";
import { BARCODE_TYPES, barcodeProblem, needsTypedSku, PRODUCT_CODE_RE } from "@/lib/barcode";
import { parseTaka } from "@/lib/money";
import { customFieldsInput } from "@/lib/validation/custom-fields";

export const MAX_PACKS = 5;
export const MAX_BARCODES = 10;
/** ৳99,99,99,999.99: far above any shelf price, far below the safe-integer limit. */
const MAX_PRICE = 99_999_999_999;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters`)
    .optional()
    .transform((v) => (v ? v : null));

const optionalId = (message: string) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || z.uuid().safeParse(v).success, message);

function price(v: string, ctx: z.RefinementCtx, min: number, message: string): number {
  try {
    const p = parseTaka(v);
    if (p < min || p > MAX_PRICE) throw new RangeError();
    return p;
  } catch {
    ctx.addIssue({ code: "custom", message });
    return z.NEVER;
  }
}

const wholeNumber = (min: number, max: number, message: string) =>
  z
    .string()
    .trim()
    .transform((v, ctx) => {
      if (!/^\d{1,7}$/.test(v) || Number(v) < min || Number(v) > max) {
        ctx.addIssue({ code: "custom", message });
        return z.NEVER;
      }
      return Number(v);
    });

const PackInput = z.object({
  unitId: z.uuid("Choose a unit"),
  quantity: wholeNumber(2, 100000, "Enter a whole number from 2 to 100000"),
});

const ProductFields = z.object({
  name: z.string().trim().min(1, "Product name is required").max(150, "At most 150 characters"),
  genericName: optionalText(150),
  strength: optionalText(60),
  sku: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || PRODUCT_CODE_RE.test(v), "Use up to 40 letters, digits, - _ or ."),
  barcodeType: z.enum(BARCODE_TYPES, "Choose a barcode type"),
  unitId: z.uuid("Choose a unit"),
  categoryId: optionalId("Choose a category"),
  brandId: optionalId("Choose a brand"),
  alertQuantity: z
    .string()
    .trim()
    .optional()
    .transform((v, ctx) => {
      if (!v) return null;
      if (!/^\d{1,7}$/.test(v)) {
        ctx.addIssue({ code: "custom", message: "Enter a whole number from 0 to 9999999" });
        return z.NEVER;
      }
      return Number(v);
    }),
  purchasePrice: z
    .string()
    .trim()
    .optional()
    .transform((v, ctx) =>
      v ? price(v, ctx, 0, "Enter an amount of 0 or more, at most 2 decimals") : null,
    ),
  sellingPrice: z
    .string("Selling price is required")
    .trim()
    .min(1, "Selling price is required")
    .transform((v, ctx) => price(v, ctx, 1, "Enter an amount above 0, at most 2 decimals")),
  rackLocation: optionalText(60),
  description: optionalText(1000),
  customFields: customFieldsInput,
  packs: z
    .array(PackInput)
    .max(MAX_PACKS, `At most ${MAX_PACKS} pack sizes`)
    .optional()
    .default([]),
  barcodes: z
    .array(z.string().trim().regex(PRODUCT_CODE_RE, "Use up to 40 letters, digits, - _ or ."))
    .max(MAX_BARCODES, `At most ${MAX_BARCODES} barcodes`)
    .optional()
    .default([]),
});

type Issue = { code: "custom"; path: (string | number)[]; message: string; input: unknown };

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/**
 * Rules that span fields. They read the raw request so they still run when an unrelated field
 * failed (zod stops refinements after a failed transform), and the form shows every error at once.
 * A rule is skipped when one of its own fields already has an error.
 */
function crossFieldIssues(raw: Record<string, unknown>, failed: Set<string>): Issue[] {
  const issues: Issue[] = [];
  const add = (path: (string | number)[], message: string) => {
    if (!failed.has(path.join("."))) issues.push({ code: "custom", path, message, input: raw });
  };
  const sku = text(raw.sku);
  const type = BARCODE_TYPES.find((t) => t === raw.barcodeType);
  if (type && !failed.has("sku")) {
    if (!sku && needsTypedSku(type)) {
      add(["sku"], "Type the number printed on the pack for this barcode type");
    } else if (sku) {
      const problem = barcodeProblem(type, sku);
      if (problem) add(["sku"], problem);
    }
  }
  const unitId = text(raw.unitId);
  const seenUnits = new Set<string>();
  (Array.isArray(raw.packs) ? raw.packs : []).forEach((p: unknown, i) => {
    const packUnit = text((p as { unitId?: unknown } | null)?.unitId);
    if (!packUnit) return;
    if (packUnit === unitId) {
      add(["packs", i, "unitId"], "A pack must use a different unit from the stock unit");
    } else if (seenUnits.has(packUnit)) {
      add(["packs", i, "unitId"], "This unit is already used by another pack size");
    }
    seenUnits.add(packUnit);
  });
  const codes = new Set<string>(sku ? [sku.toLowerCase()] : []);
  (Array.isArray(raw.barcodes) ? raw.barcodes : []).forEach((c: unknown, i) => {
    const key = text(c).toLowerCase();
    if (!key) return;
    if (codes.has(key)) add(["barcodes", i], "This code is repeated on this product");
    codes.add(key);
  });
  return issues;
}

function parseWith<T>(schema: z.ZodType<T>, raw: unknown): T {
  const result = schema.safeParse(raw);
  const fieldIssues = result.success ? [] : result.error.issues;
  const failed = new Set(fieldIssues.map((i) => i.path.join(".")));
  const cross =
    raw && typeof raw === "object" ? crossFieldIssues(raw as Record<string, unknown>, failed) : [];
  if (!result.success || cross.length) throw new z.ZodError([...fieldIssues, ...cross]);
  return result.data;
}

const UpdateProductFields = ProductFields.extend({
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
});
export type ProductInput = z.infer<typeof ProductFields>;
export type UpdateProductInput = z.infer<typeof UpdateProductFields>;

/** Parse an add-product request; throws ZodError listing every invalid field. */
export const parseProductInput = (raw: unknown): ProductInput => parseWith(ProductFields, raw);
export const parseUpdateProductInput = (raw: unknown): UpdateProductInput =>
  parseWith(UpdateProductFields, raw);

export const ProductStatusInput = z.object({
  active: z.boolean(),
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
});

/** "" = any, "none" = products without one, or an id. */
const idOrNone = (message: string) =>
  z
    .string()
    .optional()
    .default("")
    .refine((v) => v === "" || v === "none" || z.uuid().safeParse(v).success, message);

export const ProductListQuery = z.object({
  q: z.string().trim().max(100).optional().default(""),
  status: z.enum(["all", "active", "inactive"]).optional().default("all"),
  category: idOrNone("Invalid category"),
  brand: idOrNone("Invalid brand"),
  unit: z
    .string()
    .optional()
    .default("")
    .refine((v) => v === "" || z.uuid().safeParse(v).success, "Invalid unit"),
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((n) => [10, 25, 50, 100].includes(n), "Invalid page size")
    .optional()
    .default(25),
  sort: z
    .enum(["name", "sku", "category", "brand", "sellingPrice", "purchasePrice", "added"])
    .optional()
    .default("name"),
  dir: z.enum(["asc", "desc"]).optional().default("asc"),
});
export type ProductListQuery = z.infer<typeof ProductListQuery>;

export const MAX_PRICE_ROWS = 100;

/** Update Price: many products in one all-or-nothing save. */
export const PriceUpdateInput = z.object({
  items: z
    .array(
      z.object({
        id: z.uuid("Unknown product"),
        expectedUpdatedAt: z.iso.datetime({ offset: true }),
        purchasePrice: z
          .string()
          .trim()
          .optional()
          .transform((v, ctx) =>
            v ? price(v, ctx, 0, "Enter an amount of 0 or more, at most 2 decimals") : null,
          ),
        sellingPrice: z
          .string("Selling price is required")
          .trim()
          .min(1, "Selling price is required")
          .transform((v, ctx) => price(v, ctx, 1, "Enter an amount above 0, at most 2 decimals")),
      }),
    )
    .min(1, "Nothing to save")
    .max(MAX_PRICE_ROWS, `At most ${MAX_PRICE_ROWS} products per save`)
    .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length, {
      message: "A product appears twice",
      // Ids are plain strings, so this still runs when a price in another row is invalid.
      when: (payload) => !payload.issues.some((i) => i.path?.[i.path.length - 1] === "id"),
    }),
});
export type PriceUpdateInput = z.infer<typeof PriceUpdateInput>;

export const MAX_SEARCH_RESULTS = 20;

/** Product picker search (labels now; purchases and POS later). */
export const ProductSearchQuery = z.object({
  q: z.string().trim().min(1, "Type a name or scan a code").max(100, "At most 100 characters"),
  limit: z.coerce.number().int().min(1).max(MAX_SEARCH_RESULTS).optional().default(10),
});
export type ProductSearchQuery = z.infer<typeof ProductSearchQuery>;
