import { z } from "zod";
import { parsePercentBp } from "@/lib/percent";

/** Bangladesh mobile (01XXXXXXXXX / +8801…) or landline (0 + 6–10 digits); separators allowed. */
export const BD_PHONE_RE = /^(?:(?:\+?880|0)1[3-9]\d{8}|0\d{6,10})$/;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : null));

export const AgentInput = z.object({
  prefix: optionalText(16),
  firstName: z.string().trim().min(1, "First name is required").max(60),
  lastName: optionalText(60),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || z.email().safeParse(v).success, "Enter a valid e-mail address")
    .refine((v) => v === null || v.length <= 254, "E-mail is too long"),
  mobile: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v.replace(/[\s()-]/g, "") : null))
    .refine((v) => v === null || BD_PHONE_RE.test(v), "Enter a Bangladesh phone like 01712345678"),
  address: optionalText(500),
  commissionPercent: z
    .string()
    .trim()
    .transform((v, ctx) => {
      if (v === "") return 0;
      try {
        return parsePercentBp(v);
      } catch {
        ctx.addIssue({
          code: "custom",
          message: "Commission must be 0–100 with at most 2 decimals",
        });
        return z.NEVER;
      }
    }),
});
export const UpdateAgentInput = AgentInput.extend({
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
});
export type AgentInput = z.infer<typeof AgentInput>;
export type UpdateAgentInput = z.infer<typeof UpdateAgentInput>;

export const AgentListQuery = z.object({
  q: z.string().trim().max(100).optional().default(""),
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((n) => [10, 25, 50, 100].includes(n), "Invalid page size")
    .optional()
    .default(25),
  sort: z.enum(["name", "email", "address", "commission"]).optional().default("name"),
  dir: z.enum(["asc", "desc"]).optional().default("asc"),
});
export type AgentListQuery = z.infer<typeof AgentListQuery>;
