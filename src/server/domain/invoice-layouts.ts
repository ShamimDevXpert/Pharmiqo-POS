import "server-only";
import { and, asc, count, desc, eq, ilike, ne, sql, type SQL } from "drizzle-orm";
import type {
  InvoiceLayoutInput,
  SettingsListQuery,
  UpdateInvoiceLayoutInput,
} from "@/lib/validation/settings";
import type { StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { invoiceLayout } from "@/server/db/schema";
import { DomainError } from "./errors";
import { audit, changedFields, like, stale, unchangedSince, violates, type Tx } from "./records";
import { lockSettings } from "./settings";

const cols = {
  id: invoiceLayout.id,
  name: invoiceLayout.name,
  headerText: invoiceLayout.headerText,
  footerText: invoiceLayout.footerText,
  showBangla: invoiceLayout.showBangla,
  showTaxNumber: invoiceLayout.showTaxNumber,
  showLicense: invoiceLayout.showLicense,
  showCustomerMobile: invoiceLayout.showCustomerMobile,
  showSeller: invoiceLayout.showSeller,
  showLots: invoiceLayout.showLots,
  showWords: invoiceLayout.showWords,
  isDefault: invoiceLayout.isDefault,
  /** Locations that chose this layout themselves. */
  locations: sql<number>`(select count(*)::int from "branch" b where b.invoice_layout_id = "invoice_layout"."id")`,
  updatedAt: invoiceLayout.updatedAt,
};
const out = <T extends { updatedAt: Date }>(r: T) => ({
  ...r,
  updatedAt: r.updatedAt.toISOString(),
});

export async function listInvoiceLayouts(
  ctx: StaffContext,
  q: SettingsListQuery,
  opts: { all?: boolean } = {},
) {
  const where: SQL[] = [eq(invoiceLayout.organizationId, ctx.organization.id)];
  if (q.q) where.push(ilike(invoiceLayout.name, like(q.q)));
  const base = getDb()
    .select(cols)
    .from(invoiceLayout)
    .where(and(...where))
    .orderBy(
      (q.dir === "desc" ? desc : asc)(sql`lower(${invoiceLayout.name})`),
      asc(invoiceLayout.id),
    );
  const items = opts.all
    ? await base.limit(10000)
    : await base.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const [n] = await getDb()
    .select({ n: count() })
    .from(invoiceLayout)
    .where(and(...where));
  return { items: items.map(out), total: n?.n ?? 0, page: q.page, pageSize: q.pageSize };
}

export async function getInvoiceLayout(ctx: StaffContext, id: string) {
  const [r] = await getDb()
    .select(cols)
    .from(invoiceLayout)
    .where(and(eq(invoiceLayout.id, id), eq(invoiceLayout.organizationId, ctx.organization.id)));
  if (!r) throw new DomainError(404, "NOT_FOUND", "Invoice layout not found.");
  return out(r);
}

function taken(err: unknown): never {
  if (violates(err, "23505", "invoice_layout_org_name_uq")) {
    throw new DomainError(409, "NAME_TAKEN", "An invoice layout with this name already exists.", [
      { path: "name", message: "This name is already used" },
    ]);
  }
  throw err;
}

const values = (i: InvoiceLayoutInput) => ({
  name: i.name,
  headerText: i.headerText,
  footerText: i.footerText,
  showBangla: i.showBangla,
  showTaxNumber: i.showTaxNumber,
  showLicense: i.showLicense,
  showCustomerMobile: i.showCustomerMobile,
  showSeller: i.showSeller,
  showLots: i.showLots,
  showWords: i.showWords,
  isDefault: i.isDefault,
});

/** One default per business: the last one chosen wins. */
async function clearDefault(tx: Tx, org: string, exceptId?: string) {
  await lockSettings(tx, org);
  await tx
    .update(invoiceLayout)
    .set({ isDefault: false })
    .where(
      and(
        eq(invoiceLayout.organizationId, org),
        eq(invoiceLayout.isDefault, true),
        ...(exceptId ? [ne(invoiceLayout.id, exceptId)] : []),
      ),
    );
}

export async function createInvoiceLayout(ctx: StaffContext, input: InvoiceLayoutInput) {
  const id = await getDb()
    .transaction(async (tx) => {
      if (input.isDefault) await clearDefault(tx, ctx.organization.id);
      const [r] = await tx
        .insert(invoiceLayout)
        .values({ organizationId: ctx.organization.id, ...values(input) })
        .returning({ id: invoiceLayout.id });
      if (!r) throw new Error("Invoice layout insert failed");
      await audit(tx, ctx, "invoice_layout.created", "invoice_layout", r.id, {
        name: input.name,
        isDefault: input.isDefault,
      });
      return r.id;
    })
    .catch(taken);
  return getInvoiceLayout(ctx, id);
}

export async function updateInvoiceLayout(
  ctx: StaffContext,
  id: string,
  input: UpdateInvoiceLayoutInput,
) {
  const before = await getInvoiceLayout(ctx, id);
  const next = values(input);
  await getDb()
    .transaction(async (tx) => {
      if (next.isDefault) await clearDefault(tx, ctx.organization.id, id);
      const [r] = await tx
        .update(invoiceLayout)
        .set(next)
        .where(
          and(
            eq(invoiceLayout.id, id),
            eq(invoiceLayout.organizationId, ctx.organization.id),
            unchangedSince(invoiceLayout.updatedAt, input.expectedUpdatedAt),
          ),
        )
        .returning({ id: invoiceLayout.id });
      if (!r) throw stale();
      const fields = changedFields<typeof next>(
        before,
        next,
        Object.keys(next) as (keyof typeof next)[],
      );
      if (fields.length) {
        await audit(tx, ctx, "invoice_layout.updated", "invoice_layout", id, { fields });
      }
    })
    .catch(taken);
  return getInvoiceLayout(ctx, id);
}

export async function deleteInvoiceLayout(ctx: StaffContext, id: string) {
  const current = await getInvoiceLayout(ctx, id);
  try {
    await getDb().transaction(async (tx) => {
      await tx
        .delete(invoiceLayout)
        .where(
          and(eq(invoiceLayout.id, id), eq(invoiceLayout.organizationId, ctx.organization.id)),
        );
      await audit(tx, ctx, "invoice_layout.deleted", "invoice_layout", id, { name: current.name });
    });
  } catch (err) {
    if (violates(err, "23503")) {
      throw new DomainError(
        409,
        "LAYOUT_IN_USE",
        "A business location prints with this layout. Choose another one for it first.",
      );
    }
    throw err;
  }
}

/** For the location form's select. */
export async function invoiceLayoutOptions(ctx: StaffContext) {
  return getDb()
    .select({ id: invoiceLayout.id, name: invoiceLayout.name })
    .from(invoiceLayout)
    .where(eq(invoiceLayout.organizationId, ctx.organization.id))
    .orderBy(asc(sql`lower(${invoiceLayout.name})`));
}
