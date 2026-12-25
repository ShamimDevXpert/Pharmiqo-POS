import { z } from "zod";
import { parsePercentBp } from "@/lib/percent";

/** Same rule Better Auth's username plugin applies at sign-in (letters, digits, _ and .). */
export const USERNAME_RE = /^[A-Za-z0-9_.]{3,32}$/;
/** Bangladesh mobile: 01XXXXXXXXX, optionally with +880 / 880 instead of the leading 0. */
export const BD_MOBILE_RE = /^(?:\+?880|0)1[3-9]\d{8}$/;
export const PAGE_SIZES = [10, 25, 50, 100] as const;

const trimmed = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  trimmed(max)
    .optional()
    .transform((v) => (v ? v : null));

const percent = (label: string) =>
  z
    .string()
    .trim()
    .transform((v, ctx) => {
      if (v === "") return 0;
      try {
        return parsePercentBp(v);
      } catch {
        ctx.addIssue({ code: "custom", message: `${label} must be 0–100 with at most 2 decimals` });
        return z.NEVER;
      }
    });

const optionalPercent = (label: string) =>
  z
    .string()
    .trim()
    .transform((v, ctx) => {
      if (v === "") return null;
      try {
        return parsePercentBp(v);
      } catch {
        ctx.addIssue({ code: "custom", message: `${label} must be 0–100 with at most 2 decimals` });
        return z.NEVER;
      }
    });

const base = {
  prefix: optionalText(16),
  firstName: trimmed(60).min(1, "First name is required"),
  lastName: optionalText(60),
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid e-mail address").max(254)),
  mobile: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v.replace(/[\s-]/g, "") : null))
    .refine(
      (v) => v === null || BD_MOBILE_RE.test(v),
      "Enter a Bangladesh mobile like 01712345678",
    ),
  isActive: z.boolean(),
  loginEnabled: z.boolean(),
  username: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : null))
    .refine(
      (v) => v === null || USERNAME_RE.test(v),
      "Username must be 3–32 letters, digits, dots or underscores",
    ),
  password: z.string().max(128).optional(),
  confirmPassword: z.string().max(128).optional(),
  roleId: z.uuid("Choose a role"),
  allBranches: z.boolean(),
  branchIds: z.array(z.uuid()).max(200),
  commissionPercent: percent("Sales commission"),
  maxDiscountPercent: optionalPercent("Max sales discount"),
};

type PasswordShape = {
  loginEnabled: boolean;
  password?: string | undefined;
  confirmPassword?: string | undefined;
  allBranches: boolean;
  branchIds: string[];
};

function refineCommon(requirePassword: boolean) {
  return (v: PasswordShape, ctx: z.RefinementCtx) => {
    const pw = v.password ?? "";
    if (v.loginEnabled && requirePassword && pw === "") {
      ctx.addIssue({ code: "custom", path: ["password"], message: "Password is required" });
    }
    if (pw !== "" && pw.length < 8) {
      ctx.addIssue({
        code: "custom",
        path: ["password"],
        message: "Password must be at least 8 characters",
      });
    }
    if (pw !== (v.confirmPassword ?? "")) {
      ctx.addIssue({
        code: "custom",
        path: ["confirmPassword"],
        message: "Passwords do not match",
      });
    }
    if (!v.allBranches && v.branchIds.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["branchIds"],
        message: "Choose at least one location or All Locations",
      });
    }
  };
}

export const CreateUserInput = z.object(base).superRefine(refineCommon(true));
export const UpdateUserInput = z
  .object({ ...base, expectedUpdatedAt: z.iso.datetime({ offset: true }) })
  .superRefine(refineCommon(false));

export type CreateUserInput = z.infer<typeof CreateUserInput>;
export type UpdateUserInput = z.infer<typeof UpdateUserInput>;

export const UserListQuery = z.object({
  q: z.string().trim().max(100).optional().default(""),
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((n) => (PAGE_SIZES as readonly number[]).includes(n), "Invalid page size")
    .optional()
    .default(25),
  sort: z.enum(["username", "name", "role", "email", "status"]).optional().default("username"),
  dir: z.enum(["asc", "desc"]).optional().default("asc"),
  status: z.enum(["all", "active", "disabled"]).optional().default("all"),
});
export type UserListQuery = z.infer<typeof UserListQuery>;
