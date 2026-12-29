import "server-only";
import { and, eq } from "drizzle-orm";
import { namedFields, type CustomFieldOwner, type FieldLabels } from "@/lib/custom-fields";
import { LABEL_LAYOUT_IDS } from "@/lib/labels";
import type { BusinessInput, DefaultLabelInput, FieldLabelsInput } from "@/lib/validation/settings";
import type { StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { businessSetting, labelLayout, organization, taxRate } from "@/server/db/schema";
import { audit, changedFields, invalid, stale, unchangedSince, type Tx } from "./records";

/** D99: one row of settings per business; the names stay on the organization. */
export async function getBusiness(ctx: StaffContext) {
  const [r] = await getDb()
    .select({
      name: organization.name,
      nameBn: organization.nameBn,
      address: businessSetting.address,
      phone: businessSetting.phone,
      email: businessSetting.email,
      website: businessSetting.website,
      taxNumber: businessSetting.taxNumber,
      licenseNo: businessSetting.licenseNo,
      expiryAlertDays: businessSetting.expiryAlertDays,
      roundTo: businessSetting.roundTo,
      defaultTaxId: businessSetting.defaultTaxId,
      defaultLabelLayout: businessSetting.defaultLabelLayout,
      fieldLabels: businessSetting.fieldLabels,
      updatedAt: businessSetting.updatedAt,
    })
    .from(businessSetting)
    .innerJoin(organization, eq(organization.id, businessSetting.organizationId))
    .where(eq(businessSetting.organizationId, ctx.organization.id));
  if (!r) throw new Error("This business has no settings row");
  return { ...r, updatedAt: r.updatedAt.toISOString() };
}
export type Business = Awaited<ReturnType<typeof getBusiness>>;

/** The settings row, locked, so two changes that depend on each other cannot cross. */
export async function lockSettings(tx: Tx, org: string) {
  const [r] = await tx
    .select()
    .from(businessSetting)
    .where(eq(businessSetting.organizationId, org))
    .for("update");
  if (!r) throw new Error("This business has no settings row");
  return r;
}

async function save(
  tx: Tx,
  ctx: StaffContext,
  values: Partial<typeof businessSetting.$inferInsert>,
  expected: string,
) {
  const [r] = await tx
    .update(businessSetting)
    .set({ ...values, updatedAt: new Date() })
    .where(
      and(
        eq(businessSetting.organizationId, ctx.organization.id),
        unchangedSince(businessSetting.updatedAt, expected),
      ),
    )
    .returning({ id: businessSetting.organizationId });
  if (!r) throw stale();
}

const FIELDS = [
  "name",
  "nameBn",
  "address",
  "phone",
  "email",
  "website",
  "taxNumber",
  "licenseNo",
  "expiryAlertDays",
  "roundTo",
  "defaultTaxId",
] as const;

export async function updateBusiness(ctx: StaffContext, input: BusinessInput): Promise<Business> {
  const org = ctx.organization.id;
  const { expectedUpdatedAt, ...next } = input;
  const before = await getBusiness(ctx);
  await getDb().transaction(async (tx) => {
    await lockSettings(tx, org);
    if (next.defaultTaxId) {
      const [tax] = await tx
        .select({ isActive: taxRate.isActive })
        .from(taxRate)
        .where(and(eq(taxRate.organizationId, org), eq(taxRate.id, next.defaultTaxId)))
        .for("share");
      if (!tax?.isActive) throw invalid("defaultTaxId", "Choose a tax rate that is in use");
    }
    const { name, nameBn, ...settings } = next;
    await save(tx, ctx, settings, expectedUpdatedAt);
    await tx.update(organization).set({ name, nameBn }).where(eq(organization.id, org));
    const fields = changedFields<Pick<Business, (typeof FIELDS)[number]>>(before, next, [
      ...FIELDS,
    ]);
    if (fields.length) {
      await audit(tx, ctx, "settings.business_updated", "business_setting", org, {
        fields,
        // What changes a total is kept with both values.
        ...(fields.includes("roundTo")
          ? { roundTo: { from: before.roundTo, to: next.roundTo } }
          : {}),
        ...(fields.includes("defaultTaxId")
          ? { defaultTaxId: { from: before.defaultTaxId, to: next.defaultTaxId } }
          : {}),
      });
    }
  });
  return getBusiness(ctx);
}

export async function updateDefaultLabel(ctx: StaffContext, input: DefaultLabelInput) {
  const org = ctx.organization.id;
  const id = input.defaultLabelLayout;
  await getDb().transaction(async (tx) => {
    const before = await lockSettings(tx, org);
    if (!(LABEL_LAYOUT_IDS as readonly string[]).includes(id)) {
      const [own] = await tx
        .select({ id: labelLayout.id })
        .from(labelLayout)
        .where(and(eq(labelLayout.organizationId, org), eq(labelLayout.id, id)));
      if (!own) throw invalid("defaultLabelLayout", "Choose a sticker size");
    }
    await save(tx, ctx, { defaultLabelLayout: id }, input.expectedUpdatedAt);
    if (before.defaultLabelLayout !== id) {
      await audit(tx, ctx, "settings.default_label_updated", "business_setting", org, {
        from: before.defaultLabelLayout,
        to: id,
      });
    }
  });
  return getBusiness(ctx);
}

export async function updateFieldLabels(ctx: StaffContext, input: FieldLabelsInput) {
  const org = ctx.organization.id;
  const clean = (o: Record<string, string | null>) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v));
  const fieldLabels = {
    contact: clean(input.contact),
    product: clean(input.product),
  } as FieldLabels;
  await getDb().transaction(async (tx) => {
    const before = await lockSettings(tx, org);
    await save(tx, ctx, { fieldLabels }, input.expectedUpdatedAt);
    await audit(tx, ctx, "settings.field_labels_updated", "business_setting", org, {
      from: before.fieldLabels,
      to: fieldLabels,
    });
  });
  return getBusiness(ctx);
}

/** "Expiring soon" means within this many days. */
export async function expiryAlertDays(org: string): Promise<number> {
  const [r] = await getDb()
    .select({ days: businessSetting.expiryAlertDays })
    .from(businessSetting)
    .where(eq(businessSetting.organizationId, org));
  return r?.days ?? 90;
}

/** The extra fields in use on a contact or a product (D103). */
export async function extraFields(org: string, owner: CustomFieldOwner) {
  const [r] = await getDb()
    .select({ labels: businessSetting.fieldLabels })
    .from(businessSetting)
    .where(eq(businessSetting.organizationId, org));
  return namedFields(r?.labels ?? {}, owner);
}
