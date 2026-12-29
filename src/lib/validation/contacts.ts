import { z } from "zod";
import { parseTaka } from "@/lib/money";
import { parsePercentBp } from "@/lib/percent";
import { BD_PHONE_RE } from "@/lib/validation/agents";
import { customFieldsInput } from "@/lib/validation/custom-fields";

export const CONTACT_TYPES = ["supplier", "customer", "both"] as const;
export const CONTACT_KINDS = ["individual", "business"] as const;
export const PAY_TERM_UNITS = ["days", "months"] as const;
export type ContactType = (typeof CONTACT_TYPES)[number];
export type ContactSide = "supplier" | "customer";

/** Letters/digits first, then letters, digits, - _ / . (e.g. CO0001, SUP-12). */
export const CONTACT_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9\-_/.]{0,29}$/;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters`)
    .optional()
    .transform((v) => (v ? v : null));

const phone = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v.replace(/[\s()-]/g, "") : null))
  .refine((v) => v === null || BD_PHONE_RE.test(v), "Enter a Bangladesh phone like 01712345678");

const percent = z
  .string()
  .trim()
  .transform((v, ctx) => {
    if (v === "") return 0;
    try {
      return parsePercentBp(v);
    } catch {
      ctx.addIssue({ code: "custom", message: "Enter 0–100 with at most 2 decimals" });
      return z.NEVER;
    }
  });

/** `when` predicate: run a refinement only if these fields parsed without issues. */
function fieldsOk(...fields: string[]) {
  return (payload: { issues: readonly { path?: readonly PropertyKey[] }[] }) =>
    !payload.issues.some((i) => fields.includes(String(i.path?.[0] ?? "")));
}

export const ContactInput = z
  .object({
    type: z.enum(CONTACT_TYPES, "Choose a contact type"),
    kind: z.enum(CONTACT_KINDS, "Choose individual or business"),
    code: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v ? v : null))
      .refine(
        (v) => v === null || CONTACT_CODE_RE.test(v),
        "Use up to 30 letters, digits, - _ / or .",
      ),
    prefix: optionalText(16),
    firstName: optionalText(60),
    middleName: optionalText(60),
    lastName: optionalText(60),
    businessName: optionalText(120),
    mobile: phone,
    alternateNumber: phone,
    email: z
      .string()
      .trim()
      .toLowerCase()
      .optional()
      .transform((v) => (v ? v : null))
      .refine((v) => v === null || z.email().safeParse(v).success, "Enter a valid e-mail address")
      .refine((v) => v === null || v.length <= 254, "E-mail is too long"),
    taxNumber: optionalText(40),
    address: optionalText(500),
    payTermValue: z
      .string()
      .trim()
      .optional()
      .transform((v, ctx) => {
        if (!v) return null;
        if (!/^\d{1,4}$/.test(v) || Number(v) < 1 || Number(v) > 3650) {
          ctx.addIssue({ code: "custom", message: "Pay term must be a whole number 1–3650" });
          return z.NEVER;
        }
        return Number(v);
      }),
    payTermUnit: z
      .enum([...PAY_TERM_UNITS, ""])
      .optional()
      .transform((v) => (v ? v : null)),
    creditLimit: z
      .string()
      .trim()
      .optional()
      .transform((v, ctx) => {
        if (!v) return null;
        try {
          const p = parseTaka(v);
          if (p < 0) throw new RangeError();
          return p;
        } catch {
          ctx.addIssue({
            code: "custom",
            message: "Enter an amount of 0 or more, at most 2 decimals",
          });
          return z.NEVER;
        }
      }),
    customerGroupId: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v ? v : null))
      .refine((v) => v === null || z.uuid().safeParse(v).success, "Choose a customer group"),
    customFields: customFieldsInput,
  })
  // Cross-field rules. `when` lets each rule run even if an unrelated field failed, so the form
  // shows every error at once (zod skips refinements after a failed transform otherwise).
  .refine((v) => v.kind !== "individual" || Boolean(v.firstName), {
    path: ["firstName"],
    message: "First name is required",
    when: fieldsOk("kind", "firstName"),
  })
  .refine((v) => v.kind !== "business" || Boolean(v.businessName), {
    path: ["businessName"],
    message: "Business name is required",
    when: fieldsOk("kind", "businessName"),
  })
  .refine((v) => Boolean(v.mobile), {
    path: ["mobile"],
    message: "Mobile is required",
    when: fieldsOk("mobile"),
  })
  .refine((v) => v.payTermValue !== null || v.payTermUnit === null, {
    path: ["payTermValue"],
    message: "Enter both the pay term and its unit, or neither",
    when: fieldsOk("payTermValue", "payTermUnit"),
  })
  .refine((v) => v.payTermUnit !== null || v.payTermValue === null, {
    path: ["payTermUnit"],
    message: "Enter both the pay term and its unit, or neither",
    when: fieldsOk("payTermValue", "payTermUnit"),
  })
  .refine((v) => v.type !== "supplier" || v.creditLimit === null, {
    path: ["creditLimit"],
    message: "Only customers have a credit limit",
    when: fieldsOk("type", "creditLimit"),
  })
  .refine((v) => v.type !== "supplier" || v.customerGroupId === null, {
    path: ["customerGroupId"],
    message: "Only customers belong to a customer group",
    when: fieldsOk("type", "customerGroupId"),
  });
export const UpdateContactInput = z.intersection(
  ContactInput,
  z.object({ expectedUpdatedAt: z.iso.datetime({ offset: true }) }),
);
export type ContactInput = z.infer<typeof ContactInput>;
export type UpdateContactInput = z.infer<typeof UpdateContactInput>;

export const ContactStatusInput = z.object({
  active: z.boolean(),
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
});

const pageSize = z.coerce
  .number()
  .int()
  .refine((n) => [10, 25, 50, 100].includes(n), "Invalid page size")
  .optional()
  .default(25);

export const ContactListQuery = z.object({
  q: z.string().trim().max(100).optional().default(""),
  status: z.enum(["all", "active", "inactive"]).optional().default("all"),
  group: z
    .string()
    .optional()
    .default("")
    .refine((v) => v === "" || v === "none" || z.uuid().safeParse(v).success, "Invalid group"),
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  pageSize,
  sort: z
    .enum(["code", "name", "business", "email", "added", "creditLimit"])
    .optional()
    .default("added"),
  dir: z.enum(["asc", "desc"]).optional().default("desc"),
});
export type ContactListQuery = z.infer<typeof ContactListQuery>;

export const CustomerGroupInput = z.object({
  name: z.string().trim().min(1, "Group name is required").max(60, "At most 60 characters"),
  discountPercent: percent,
});
export const UpdateCustomerGroupInput = CustomerGroupInput.extend({
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
});
export type CustomerGroupInput = z.infer<typeof CustomerGroupInput>;
export type UpdateCustomerGroupInput = z.infer<typeof UpdateCustomerGroupInput>;

export const CustomerGroupListQuery = z.object({
  q: z.string().trim().max(100).optional().default(""),
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  pageSize,
  sort: z.enum(["name", "discount"]).optional().default("name"),
  dir: z.enum(["asc", "desc"]).optional().default("asc"),
});
export type CustomerGroupListQuery = z.infer<typeof CustomerGroupListQuery>;

/** Which manage/view sides a contact type touches. */
export function sidesOf(type: ContactType): ContactSide[] {
  return type === "both" ? ["supplier", "customer"] : [type];
}
