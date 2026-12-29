import "server-only";
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { mergeCustomFields, sameCustomFields, type CustomFields } from "@/lib/custom-fields";
import {
  sidesOf,
  type ContactInput,
  type ContactListQuery,
  type ContactSide,
  type ContactType,
  type UpdateContactInput,
} from "@/lib/validation/contacts";
import { AuthError, type StaffContext } from "@/server/auth/context";
import type { Permission } from "@/server/auth/permissions";
import { getDb } from "@/server/db/client";
import { auditEvent, contact, customerGroup } from "@/server/db/schema";
import { contactAdvanceSql, contactDueSql } from "@/server/domain/advance";
import { DomainError } from "@/server/domain/errors";
import { extraFields } from "@/server/domain/settings";

export type Contact = {
  id: string;
  type: ContactType;
  kind: "individual" | "business";
  code: string;
  prefix: string | null;
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  businessName: string | null;
  /** Person's full name ("" for a business with no contact person). */
  name: string;
  /** What to show in pickers: business name, else person's name. */
  displayName: string;
  mobile: string | null;
  alternateNumber: string | null;
  email: string | null;
  taxNumber: string | null;
  address: string | null;
  payTermValue: number | null;
  payTermUnit: "days" | "months" | null;
  creditLimit: number | null;
  customerGroupId: string | null;
  customerGroupName: string | null;
  /** Extra fields (D103). */
  customFields: CustomFields;
  isActive: boolean;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
};

const FIELDS = [
  "type",
  "kind",
  "code",
  "prefix",
  "firstName",
  "middleName",
  "lastName",
  "businessName",
  "mobile",
  "alternateNumber",
  "email",
  "taxNumber",
  "address",
  "payTermValue",
  "payTermUnit",
  "creditLimit",
  "customerGroupId",
] as const;

const VIEW: Record<ContactSide, Permission> = {
  supplier: "suppliers.view",
  customer: "customers.view",
};
const MANAGE: Record<ContactSide, Permission> = {
  supplier: "suppliers.manage",
  customer: "customers.manage",
};

function forbid(): never {
  throw new AuthError(403, "FORBIDDEN", "You do not have permission to do that.");
}

function requireSides(
  ctx: StaffContext,
  sides: ContactSide[],
  map: Record<ContactSide, Permission>,
) {
  for (const s of sides) if (!ctx.permissions.has(map[s])) forbid();
}

function canViewAny(ctx: StaffContext, type: ContactType): boolean {
  return sidesOf(type).some((s) => ctx.permissions.has(VIEW[s]));
}

type Row = typeof contact.$inferSelect & { customerGroupName: string | null };

function toContact(r: Row): Contact {
  const name = [r.prefix, r.firstName, r.middleName, r.lastName].filter(Boolean).join(" ");
  return {
    id: r.id,
    type: r.type,
    kind: r.kind,
    code: r.code,
    prefix: r.prefix,
    firstName: r.firstName,
    middleName: r.middleName,
    lastName: r.lastName,
    businessName: r.businessName,
    name,
    displayName: r.kind === "business" && r.businessName ? r.businessName : name,
    mobile: r.mobile,
    alternateNumber: r.alternateNumber,
    email: r.email,
    taxNumber: r.taxNumber,
    address: r.address,
    payTermValue: r.payTermValue,
    payTermUnit: r.payTermUnit,
    creditLimit: r.creditLimit,
    customerGroupId: r.customerGroupId,
    customerGroupName: r.customerGroupName,
    customFields: r.customFields,
    isActive: r.isActive,
    isDefault: r.isDefault,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const selection = { c: contact, customerGroupName: customerGroup.name };

function flatten(rows: { c: typeof contact.$inferSelect; customerGroupName: string | null }[]) {
  return rows.map((r) => toContact({ ...r.c, customerGroupName: r.customerGroupName }));
}

/** Suppliers list (V01 0:15) or Customers list (V01 0:18). A "both" contact is in each. */
export async function listContacts(
  ctx: StaffContext,
  side: ContactSide,
  q: ContactListQuery,
  opts: { all?: boolean } = {},
) {
  requireSides(ctx, [side], VIEW);
  const db = getDb();
  const where: SQL[] = [
    eq(contact.organizationId, ctx.organization.id),
    inArray(contact.type, [side, "both"]),
  ];
  if (q.status === "active") where.push(eq(contact.isActive, true));
  if (q.status === "inactive") where.push(eq(contact.isActive, false));
  if (side === "customer" && q.group === "none") where.push(isNull(contact.customerGroupId));
  else if (side === "customer" && q.group) where.push(eq(contact.customerGroupId, q.group));
  if (q.q) {
    const like = `%${escapeLike(q.q)}%`;
    where.push(
      or(
        ilike(contact.code, like),
        ilike(contact.firstName, like),
        ilike(contact.middleName, like),
        ilike(contact.lastName, like),
        ilike(contact.businessName, like),
        ilike(contact.mobile, like),
        ilike(contact.alternateNumber, like),
        ilike(contact.email, like),
        ilike(contact.taxNumber, like),
        ilike(contact.address, like),
      )!,
    );
  }
  const dir = q.dir === "desc" ? desc : asc;
  const sortCol = {
    code: sql`lower(${contact.code})`,
    name: sql`lower(concat_ws(' ', ${contact.firstName}, ${contact.middleName}, ${contact.lastName}))`,
    business: sql`lower(coalesce(${contact.businessName}, ''))`,
    email: sql`lower(coalesce(${contact.email}, ''))`,
    added: contact.createdAt,
    creditLimit: sql`coalesce(${contact.creditLimit}, -1)`,
  }[q.sort];
  const base = db
    .select(selection)
    .from(contact)
    .leftJoin(customerGroup, eq(customerGroup.id, contact.customerGroupId))
    .where(and(...where))
    .orderBy(dir(sortCol), asc(contact.id));
  const rows = opts.all
    ? await base.limit(20000)
    : await base.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const [total] = await db
    .select({ n: count() })
    .from(contact)
    .where(and(...where));
  const items: (Contact & { due?: number; advance?: number })[] = flatten(rows);
  // D89/D90: a customer's due and advance balance, derived from sales and customer payments.
  if (side === "customer" && items.length) {
    const balances = await db
      .select({
        id: contact.id,
        due: contactDueSql.mapWith(Number),
        advance: contactAdvanceSql.mapWith(Number),
      })
      .from(contact)
      .where(
        inArray(
          contact.id,
          items.map((c) => c.id),
        ),
      );
    const byId = new Map(balances.map((b) => [b.id, b]));
    for (const c of items) {
      c.due = byId.get(c.id)?.due ?? 0;
      c.advance = byId.get(c.id)?.advance ?? 0;
    }
  }
  return { items, total: total?.n ?? 0, page: q.page, pageSize: q.pageSize };
}

async function load(ctx: StaffContext, id: string): Promise<Contact> {
  const rows = await getDb()
    .select(selection)
    .from(contact)
    .leftJoin(customerGroup, eq(customerGroup.id, contact.customerGroupId))
    .where(and(eq(contact.id, id), eq(contact.organizationId, ctx.organization.id)));
  const [c] = flatten(rows);
  if (!c) throw new DomainError(404, "NOT_FOUND", "Contact not found.");
  return c;
}

export async function getContact(ctx: StaffContext, id: string): Promise<Contact> {
  const c = await load(ctx, id);
  // A supplier-only viewer must not learn a customer exists: same answer as a missing row.
  if (!canViewAny(ctx, c.type)) throw new DomainError(404, "NOT_FOUND", "Contact not found.");
  return c;
}

/** Customer groups for the form's select (customers.manage or customers.view callers). */
export async function customerGroupOptions(ctx: StaffContext) {
  return getDb()
    .select({
      id: customerGroup.id,
      name: customerGroup.name,
      discountBp: customerGroup.discountBp,
    })
    .from(customerGroup)
    .where(eq(customerGroup.organizationId, ctx.organization.id))
    .orderBy(asc(sql`lower(${customerGroup.name})`));
}

function values(input: ContactInput) {
  const customer = input.type !== "supplier";
  return {
    type: input.type,
    kind: input.kind,
    prefix: input.prefix,
    firstName: input.firstName,
    middleName: input.middleName,
    lastName: input.lastName,
    businessName: input.businessName,
    mobile: input.mobile,
    alternateNumber: input.alternateNumber,
    email: input.email,
    taxNumber: input.taxNumber,
    address: input.address,
    payTermValue: input.payTermValue,
    payTermUnit: input.payTermUnit,
    creditLimit: customer ? input.creditLimit : null,
    customerGroupId: customer ? input.customerGroupId : null,
  };
}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

async function assertGroup(tx: Tx, ctx: StaffContext, groupId: string | null) {
  if (!groupId) return;
  const [g] = await tx
    .select({ id: customerGroup.id })
    .from(customerGroup)
    .where(
      and(eq(customerGroup.id, groupId), eq(customerGroup.organizationId, ctx.organization.id)),
    );
  if (!g) {
    throw new DomainError(422, "VALIDATION", "Some fields are invalid.", [
      { path: "customerGroupId", message: "Choose a customer group" },
    ]);
  }
}

function codeTaken(code: string): DomainError {
  return new DomainError(409, "CONTACT_ID_TAKEN", `Contact ID ${code} is already used.`, [
    { path: "code", message: "This Contact ID is already used" },
  ]);
}

function isUniqueViolation(err: unknown, constraint: string): boolean {
  const e = err as { code?: string; constraint_name?: string; cause?: unknown };
  if (e?.code === "23505" && e.constraint_name === constraint) return true;
  return e?.cause ? isUniqueViolation(e.cause, constraint) : false;
}

/** Next CO#### under a per-organization advisory lock (held until the transaction ends). */
async function nextCode(tx: Tx, orgId: string): Promise<string> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"contact-code:" + orgId}))`);
  const [r] = await tx
    .select({
      n: sql<number>`coalesce(max(substring(${contact.code} from 3)::int), 0)`,
    })
    .from(contact)
    .where(and(eq(contact.organizationId, orgId), sql`${contact.code} ~ '^CO[0-9]{1,9}$'`));
  return `CO${String((r?.n ?? 0) + 1).padStart(4, "0")}`;
}

export async function createContact(ctx: StaffContext, input: ContactInput): Promise<Contact> {
  requireSides(ctx, sidesOf(input.type), MANAGE);
  const extra = await extraFields(ctx.organization.id, "contact");
  try {
    const id = await getDb().transaction(async (tx) => {
      await assertGroup(tx, ctx, input.type === "supplier" ? null : input.customerGroupId);
      const code = input.code ?? (await nextCode(tx, ctx.organization.id));
      const [r] = await tx
        .insert(contact)
        .values({
          organizationId: ctx.organization.id,
          code,
          createdBy: ctx.user.id,
          ...values(input),
          customFields: mergeCustomFields({}, input.customFields, extra),
        })
        .returning({ id: contact.id, code: contact.code, type: contact.type });
      if (!r) throw new Error("Contact insert failed");
      await tx.insert(auditEvent).values({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        action: "contact.created",
        entityType: "contact",
        entityId: r.id,
        data: { type: r.type, code: r.code },
      });
      return r.id;
    });
    return await load(ctx, id);
  } catch (err) {
    if (isUniqueViolation(err, "contact_org_code_uq")) throw codeTaken(input.code ?? "");
    throw err;
  }
}

function assertEditable(c: Contact) {
  if (c.isDefault) {
    throw new DomainError(
      409,
      "SYSTEM_CONTACT",
      "The Walk-in Customer is built in and cannot be changed or removed.",
    );
  }
}

export async function updateContact(
  ctx: StaffContext,
  id: string,
  input: UpdateContactInput,
): Promise<Contact> {
  const current = await getContact(ctx, id);
  // Need manage on every side the contact had and every side it will have.
  requireSides(ctx, [...new Set([...sidesOf(current.type), ...sidesOf(input.type)])], MANAGE);
  assertEditable(current);
  const extra = await extraFields(ctx.organization.id, "contact");
  const next = {
    ...values(input),
    code: input.code ?? current.code,
    customFields: mergeCustomFields(current.customFields, input.customFields, extra),
  };
  const changed: string[] = FIELDS.filter((f) => current[f] !== next[f]);
  if (!sameCustomFields(current.customFields, next.customFields)) changed.push("customFields");
  try {
    await getDb().transaction(async (tx) => {
      await assertGroup(tx, ctx, next.customerGroupId);
      const [r] = await tx
        .update(contact)
        .set(next)
        .where(
          and(
            eq(contact.id, id),
            eq(contact.organizationId, ctx.organization.id),
            sql`date_trunc('milliseconds', ${contact.updatedAt}) = ${new Date(input.expectedUpdatedAt).toISOString()}::timestamptz`,
          ),
        )
        .returning({ id: contact.id });
      if (!r) {
        throw new DomainError(
          409,
          "STALE",
          "Someone else changed this contact. Reload and try again.",
        );
      }
      if (changed.length) {
        await tx.insert(auditEvent).values({
          organizationId: ctx.organization.id,
          actorUserId: ctx.user.id,
          action: "contact.updated",
          entityType: "contact",
          entityId: id,
          data: {
            fields: changed,
            ...(changed.includes("type") ? { type: { from: current.type, to: next.type } } : {}),
          },
        });
      }
    });
  } catch (err) {
    if (isUniqueViolation(err, "contact_org_code_uq")) throw codeTaken(next.code);
    throw err;
  }
  return load(ctx, id);
}

export async function setContactActive(
  ctx: StaffContext,
  id: string,
  active: boolean,
  expectedUpdatedAt: string,
): Promise<Contact> {
  const current = await getContact(ctx, id);
  requireSides(ctx, sidesOf(current.type), MANAGE);
  assertEditable(current);
  await getDb().transaction(async (tx) => {
    const [r] = await tx
      .update(contact)
      .set({ isActive: active })
      .where(
        and(
          eq(contact.id, id),
          eq(contact.organizationId, ctx.organization.id),
          sql`date_trunc('milliseconds', ${contact.updatedAt}) = ${new Date(expectedUpdatedAt).toISOString()}::timestamptz`,
        ),
      )
      .returning({ id: contact.id });
    if (!r) {
      throw new DomainError(
        409,
        "STALE",
        "Someone else changed this contact. Reload and try again.",
      );
    }
    if (current.isActive !== active) {
      await tx.insert(auditEvent).values({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        action: active ? "contact.activated" : "contact.deactivated",
        entityType: "contact",
        entityId: id,
        data: { code: current.code },
      });
    }
  });
  return load(ctx, id);
}

export async function deleteContact(ctx: StaffContext, id: string): Promise<void> {
  const current = await getContact(ctx, id);
  requireSides(ctx, sidesOf(current.type), MANAGE);
  assertEditable(current);
  try {
    await getDb().transaction(async (tx) => {
      await tx
        .delete(contact)
        .where(and(eq(contact.id, id), eq(contact.organizationId, ctx.organization.id)));
      await tx.insert(auditEvent).values({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        action: "contact.deleted",
        entityType: "contact",
        entityId: id,
        data: { code: current.code, type: current.type, name: current.displayName },
      });
    });
  } catch (err) {
    // Purchases/sales (M04+) reference contacts with ON DELETE RESTRICT.
    const e = err as { code?: string; cause?: { code?: string } };
    if (e?.code === "23503" || e?.cause?.code === "23503") {
      throw new DomainError(
        409,
        "CONTACT_IN_USE",
        "This contact has transactions. Deactivate it instead of deleting it.",
      );
    }
    throw err;
  }
}
