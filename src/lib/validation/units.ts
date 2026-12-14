import { z } from "zod";

export const UnitInput = z
  .object({
    name: z.string().trim().min(1, "Unit name is required").max(60, "At most 60 characters"),
    shortName: z.string().trim().min(1, "Short name is required").max(16, "At most 16 characters"),
    allowDecimal: z.boolean(),
    /** Empty = a plain unit. Otherwise this unit is `baseMultiplier` × the base unit. */
    baseUnitId: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v ? v : null))
      .refine((v) => v === null || z.uuid().safeParse(v).success, "Choose a base unit"),
    baseMultiplier: z
      .string()
      .trim()
      .optional()
      .transform((v, ctx) => {
        if (!v) return null;
        if (!/^\d{1,6}$/.test(v) || Number(v) < 2 || Number(v) > 100000) {
          ctx.addIssue({ code: "custom", message: "Enter a whole number from 2 to 100000" });
          return z.NEVER;
        }
        return Number(v);
      }),
  })
  .refine((v) => v.baseUnitId === null || v.baseMultiplier !== null, {
    path: ["baseMultiplier"],
    message: "Enter how many base units make one of this unit",
    when: (p) =>
      !p.issues.some((i) => i.path?.[0] === "baseMultiplier" || i.path?.[0] === "baseUnitId"),
  })
  .refine((v) => v.baseMultiplier === null || v.baseUnitId !== null, {
    path: ["baseUnitId"],
    message: "Choose a base unit",
    when: (p) =>
      !p.issues.some((i) => i.path?.[0] === "baseMultiplier" || i.path?.[0] === "baseUnitId"),
  });
export const UpdateUnitInput = z.intersection(
  UnitInput,
  z.object({ expectedUpdatedAt: z.iso.datetime({ offset: true }) }),
);
export type UnitInput = z.infer<typeof UnitInput>;
export type UpdateUnitInput = z.infer<typeof UpdateUnitInput>;

export const UnitListQuery = z.object({
  q: z.string().trim().max(100).optional().default(""),
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((n) => [10, 25, 50, 100].includes(n), "Invalid page size")
    .optional()
    .default(25),
  sort: z.enum(["name", "shortName"]).optional().default("name"),
  dir: z.enum(["asc", "desc"]).optional().default("asc"),
});
export type UnitListQuery = z.infer<typeof UnitListQuery>;
