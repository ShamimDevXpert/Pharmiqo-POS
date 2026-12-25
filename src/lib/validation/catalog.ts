import { z } from "zod";

/** Letters/digits first, then letters, digits, - _ . / */
export const CATEGORY_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9\-_/.]{0,29}$/;

const description = z
  .string()
  .trim()
  .max(255, "At most 255 characters")
  .optional()
  .transform((v) => (v ? v : null));
const stamp = { expectedUpdatedAt: z.iso.datetime({ offset: true }) };

export const CategoryInput = z.object({
  name: z.string().trim().min(1, "Category name is required").max(80, "At most 80 characters"),
  code: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : null))
    .refine(
      (v) => v === null || CATEGORY_CODE_RE.test(v),
      "Use up to 30 letters, digits, - _ / or .",
    ),
  description,
});
export const UpdateCategoryInput = CategoryInput.extend(stamp);
export type CategoryInput = z.infer<typeof CategoryInput>;
export type UpdateCategoryInput = z.infer<typeof UpdateCategoryInput>;

export const BrandInput = z.object({
  name: z.string().trim().min(1, "Brand name is required").max(80, "At most 80 characters"),
  description,
});
export const UpdateBrandInput = BrandInput.extend(stamp);
export type BrandInput = z.infer<typeof BrandInput>;
export type UpdateBrandInput = z.infer<typeof UpdateBrandInput>;

const listBase = {
  q: z.string().trim().max(100).optional().default(""),
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((n) => [10, 25, 50, 100].includes(n), "Invalid page size")
    .optional()
    .default(25),
  dir: z.enum(["asc", "desc"]).optional().default("asc"),
};
export const CategoryListQuery = z.object({
  ...listBase,
  sort: z.enum(["name", "code"]).optional().default("name"),
});
export const BrandListQuery = z.object({
  ...listBase,
  sort: z.enum(["name"]).optional().default("name"),
});
export type CategoryListQuery = z.infer<typeof CategoryListQuery>;
export type BrandListQuery = z.infer<typeof BrandListQuery>;
