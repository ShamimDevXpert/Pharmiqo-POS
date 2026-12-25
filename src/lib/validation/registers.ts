import { z } from "zod";
import { isValidIsoDate } from "@/lib/dates";
import { parseTaka } from "@/lib/money";
import { MAX_REGISTER_CASH, MAX_SLIPS } from "@/lib/registers";

/** Taka as typed → poisha; zero is allowed (an empty drawer). */
const cash = (required: string) =>
  z
    .string(required)
    .trim()
    .transform((v, ctx) => {
      if (!v) {
        ctx.addIssue({ code: "custom", message: required });
        return z.NEVER;
      }
      try {
        const p = parseTaka(v);
        if (p < 0 || p > MAX_REGISTER_CASH) throw new RangeError();
        return p;
      } catch {
        ctx.addIssue({
          code: "custom",
          message: "Enter an amount from 0 to 99,999,999.99, at most 2 decimals",
        });
        return z.NEVER;
      }
    });

const count = (required: string) =>
  z
    .string(required)
    .trim()
    .transform((v, ctx) => {
      // One message per field: "required" when empty, otherwise what is wrong with the number.
      if (!/^\d{1,4}$/.test(v)) {
        ctx.addIssue({
          code: "custom",
          message: v ? `Enter a whole number from 0 to ${MAX_SLIPS}` : required,
        });
        return z.NEVER;
      }
      return Number(v);
    });

const note = z
  .string()
  .trim()
  .max(300, "At most 300 characters")
  .optional()
  .transform((v) => (v ? v : null));

export const OpenRegisterInput = z.object({
  branchId: z.uuid("Choose a business location"),
  openingCash: cash("Enter the cash in the drawer"),
  note,
});
export type OpenRegisterInput = z.infer<typeof OpenRegisterInput>;

export const CloseRegisterInput = z.object({
  countedCash: cash("Enter the cash you counted"),
  cardSlips: count("Enter the number of card slips"),
  cheques: count("Enter the number of cheques"),
  note,
});
export type CloseRegisterInput = z.infer<typeof CloseRegisterInput>;

const idOrAll = (message: string) =>
  z
    .string()
    .optional()
    .default("")
    .refine((v) => v === "" || z.uuid().safeParse(v).success, message);
const filterDate = z
  .string()
  .optional()
  .default("")
  .refine((v) => v === "" || (/^\d{4}-\d{2}-\d{2}$/.test(v) && isValidIsoDate(v)), "Invalid date");

export const RegisterListQuery = z.object({
  branch: idOrAll("Invalid business location"),
  /** Membership-independent: the id of the user who opened the register. */
  user: z.string().trim().max(64).optional().default(""),
  status: z.enum(["all", "open", "closed"]).optional().default("all"),
  /** Opened on or after / on or before this business date. */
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
    .enum(["opened", "closed", "location", "user", "opening", "expected", "counted", "difference"])
    .optional()
    .default("opened"),
  dir: z.enum(["asc", "desc"]).optional().default("desc"),
});
export type RegisterListQuery = z.infer<typeof RegisterListQuery>;
