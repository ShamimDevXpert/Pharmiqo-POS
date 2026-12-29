import { z } from "zod";
import { isValidIsoDate, parseDisplayDate } from "@/lib/dates";

/** The parts every list address shares. */
export const pageFields = {
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((n) => [10, 25, 50, 100].includes(n), "Invalid page size")
    .optional()
    .default(25),
};
export const searchField = z.string().trim().max(100).optional().default("");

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

export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters`)
    .optional()
    .transform((v) => (v ? v : null));

/** A required date as typed at the counter (DD-MM-YYYY) or as ISO. */
export const typedDate = (required: string) =>
  z
    .string(required)
    .trim()
    .transform((v, ctx) => {
      try {
        const iso = /^\d{4}-/.test(v) ? v : parseDisplayDate(v);
        if (isValidIsoDate(iso) && iso >= "2000-01-01") return iso;
      } catch {
        // reported below
      }
      ctx.addIssue({ code: "custom", message: v ? "Use the format DD-MM-YYYY" : required });
      return z.NEVER;
    });
