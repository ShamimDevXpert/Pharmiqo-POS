import { z } from "zod";
import { ROUND_TO } from "@/lib/charges";
import { CUSTOM_FIELD_KEYS } from "@/lib/custom-fields";
import { LABEL_LAYOUT_IDS } from "@/lib/labels";
import { parsePercentBp } from "@/lib/percent";
import { BD_PHONE_RE } from "@/lib/validation/agents";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters`)
    .optional()
    .transform((v) => (v ? v : null));
const name = (max = 60) =>
  z.string().trim().min(1, "Name is required").max(max, `At most ${max} characters`);
const phone = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v.replace(/[\s()-]/g, "") : null))
  .refine((v) => v === null || BD_PHONE_RE.test(v), "Enter a Bangladesh phone like 01712345678");
const optionalId = (message: string) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || z.uuid().safeParse(v).success, message);
const versioned = z.object({ expectedUpdatedAt: z.iso.datetime({ offset: true }) });

/** One query for every settings list: search, page and the order of the name. */
export const SettingsListQuery = z.object({
  q: z.string().trim().max(100).optional().default(""),
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((n) => [10, 25, 50, 100].includes(n), "Invalid page size")
    .optional()
    .default(25),
  sort: z.enum(["name"]).optional().default("name"),
  dir: z.enum(["asc", "desc"]).optional().default("asc"),
});
export type SettingsListQuery = z.infer<typeof SettingsListQuery>;

/* ---- Business ---- */
export const BusinessInput = versioned.extend({
  name: name(120),
  nameBn: optionalText(120),
  address: optionalText(300),
  phone,
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254, "At most 254 characters")
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || z.email().safeParse(v).success, "Enter a valid e-mail address"),
  website: optionalText(200).refine(
    (v) => v === null || /^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(v),
    "Enter a web address like pharmacy.com.bd",
  ),
  taxNumber: optionalText(40),
  licenseNo: optionalText(60),
  expiryAlertDays: z
    .string()
    .trim()
    .transform((v, ctx) => {
      if (!/^\d{1,3}$/.test(v) || Number(v) < 1 || Number(v) > 730) {
        ctx.addIssue({ code: "custom", message: "Enter a whole number from 1 to 730" });
        return z.NEVER;
      }
      return Number(v);
    }),
  roundTo: z
    .enum(ROUND_TO.map(String) as [string, ...string[]], "Choose a rounding")
    .transform(Number),
  defaultTaxId: optionalId("Choose a tax rate"),
});
export type BusinessInput = z.infer<typeof BusinessInput>;

/* ---- Locations ---- */
export const BranchInput = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{2,16}$/, "Use 2 to 16 letters, digits or -"),
  name: name(80),
  nameBn: optionalText(80),
  address: optionalText(300),
  phone,
  invoiceLayoutId: optionalId("Choose an invoice layout"),
});
export const UpdateBranchInput = BranchInput.extend(versioned.shape);
export const BranchStatusInput = versioned.extend({ active: z.boolean() });
export type BranchInput = z.infer<typeof BranchInput>;
export type UpdateBranchInput = z.infer<typeof UpdateBranchInput>;

/* ---- Tax rates ---- */
export const TaxRateInput = z.object({
  name: name(),
  ratePercent: z
    .string()
    .trim()
    .min(1, "Rate is required")
    .transform((v, ctx) => {
      try {
        return parsePercentBp(v);
      } catch {
        ctx.addIssue({ code: "custom", message: "Enter 0–100 with at most 2 decimals" });
        return z.NEVER;
      }
    }),
  isActive: z.boolean().optional().default(true),
});
export const UpdateTaxRateInput = TaxRateInput.extend(versioned.shape);
export type TaxRateInput = z.infer<typeof TaxRateInput>;
export type UpdateTaxRateInput = z.infer<typeof UpdateTaxRateInput>;

/* ---- Invoice layouts ---- */
const flag = z.boolean().optional().default(true);
export const InvoiceLayoutInput = z.object({
  name: name(),
  headerText: optionalText(200),
  footerText: optionalText(300),
  showBangla: flag,
  showTaxNumber: flag,
  showLicense: flag,
  showCustomerMobile: flag,
  showSeller: flag,
  showLots: flag,
  showWords: flag,
  isDefault: z.boolean().optional().default(false),
});
export const UpdateInvoiceLayoutInput = InvoiceLayoutInput.extend(versioned.shape);
export type InvoiceLayoutInput = z.infer<typeof InvoiceLayoutInput>;
export type UpdateInvoiceLayoutInput = z.infer<typeof UpdateInvoiceLayoutInput>;

/* ---- Sticker sizes ---- */
/** Millimetres with one decimal at most, kept as tenths. */
const tenths = (min: number, max: number) =>
  z
    .string()
    .trim()
    .transform((v, ctx) => {
      const m = /^(\d{1,3})(?:\.(\d))?$/.exec(v || (min === 0 ? "0" : ""));
      const n = m ? Number(m[1]) * 10 + Number(m[2] ?? 0) : NaN;
      if (!(n >= min && n <= max)) {
        ctx.addIssue({
          code: "custom",
          message: `Enter ${min / 10} to ${max / 10} mm, at most 1 decimal`,
        });
        return z.NEVER;
      }
      return n;
    });
const countOf = (max: number) =>
  z
    .string()
    .trim()
    .transform((v, ctx) => {
      if (!/^\d{1,2}$/.test(v) || Number(v) < 1 || Number(v) > max) {
        ctx.addIssue({ code: "custom", message: `Enter a whole number from 1 to ${max}` });
        return z.NEVER;
      }
      return Number(v);
    });
const RollShape = z.object({
  kind: z.literal("roll"),
  name: name(),
  labelW: tenths(200, 1100),
  labelH: tenths(100, 1500),
});
const SheetShape = z.object({
  kind: z.literal("sheet"),
  name: name(),
  labelW: tenths(200, 2100),
  labelH: tenths(100, 2970),
  cols: countOf(10),
  rows: countOf(30),
  marginTop: tenths(0, 1000),
  marginLeft: tenths(0, 1000),
  gapX: tenths(0, 500),
  gapY: tenths(0, 500),
});
type Size = {
  name: string;
  kind: "roll" | "sheet";
  labelW: number;
  labelH: number;
  cols: number;
  rows: number;
  marginTop: number;
  marginLeft: number;
  gapX: number;
  gapY: number;
};
/** A grid that does not fit on A4 (210 × 297 mm) would print over the edge. */
function fitted(v: z.infer<typeof RollShape> | z.infer<typeof SheetShape>, ctx: z.RefinementCtx) {
  if (v.kind === "roll") {
    return { ...v, cols: 1, rows: 1, marginTop: 0, marginLeft: 0, gapX: 0, gapY: 0 } as Size;
  }
  const w = v.marginLeft + v.cols * v.labelW + (v.cols - 1) * v.gapX;
  const h = v.marginTop + v.rows * v.labelH + (v.rows - 1) * v.gapY;
  if (w > 2100) {
    ctx.addIssue({
      code: "custom",
      path: ["cols"],
      message: `The stickers take ${w / 10} mm across; an A4 sheet is 210 mm wide`,
    });
  }
  if (h > 2970) {
    ctx.addIssue({
      code: "custom",
      path: ["rows"],
      message: `The stickers take ${h / 10} mm down; an A4 sheet is 297 mm high`,
    });
  }
  return v as Size;
}
const Shape = z.discriminatedUnion("kind", [RollShape, SheetShape], "Choose roll or A4 sheet");
export const LabelLayoutInput = Shape.transform(fitted);
export const UpdateLabelLayoutInput = z.intersection(LabelLayoutInput, versioned);
export type LabelLayoutInput = z.infer<typeof LabelLayoutInput>;
export type UpdateLabelLayoutInput = z.infer<typeof UpdateLabelLayoutInput>;

/** The sticker size Print Labels starts with: a built-in one or one of the business's own. */
export const DefaultLabelInput = versioned.extend({
  defaultLabelLayout: z
    .string()
    .refine(
      (v) => (LABEL_LAYOUT_IDS as readonly string[]).includes(v) || z.uuid().safeParse(v).success,
      "Choose a sticker size",
    ),
});
export type DefaultLabelInput = z.infer<typeof DefaultLabelInput>;

/* ---- Receipt printers ---- */
export const ReceiptPrinterInput = z.object({
  branchId: z.uuid("Choose a business location"),
  name: name(),
  paper: z.enum(["80mm", "a4"], "Choose a paper"),
  autoPrint: z.boolean().optional().default(false),
  isDefault: z.boolean().optional().default(false),
});
export const UpdateReceiptPrinterInput = ReceiptPrinterInput.extend(versioned.shape);
export type ReceiptPrinterInput = z.infer<typeof ReceiptPrinterInput>;
export type UpdateReceiptPrinterInput = z.infer<typeof UpdateReceiptPrinterInput>;

/* ---- Names of the extra fields ---- */
const labels = z
  .object(
    Object.fromEntries(CUSTOM_FIELD_KEYS.map((k) => [k, optionalText(40)])) as Record<
      (typeof CUSTOM_FIELD_KEYS)[number],
      ReturnType<typeof optionalText>
    >,
  )
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    for (const k of CUSTOM_FIELD_KEYS) {
      const text = v[k]?.toLowerCase();
      if (!text) continue;
      if (seen.has(text)) {
        ctx.addIssue({ code: "custom", path: [k], message: "This name is already used" });
      }
      seen.add(text);
    }
  });
export const FieldLabelsInput = versioned.extend({ contact: labels, product: labels });
export type FieldLabelsInput = z.infer<typeof FieldLabelsInput>;
