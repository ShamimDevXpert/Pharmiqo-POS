import "server-only";
import { and, asc, count, desc, eq, ilike, sql, type SQL } from "drizzle-orm";
import { customLabelLayout, type LabelStock } from "@/lib/labels";
import type {
  LabelLayoutInput,
  SettingsListQuery,
  UpdateLabelLayoutInput,
} from "@/lib/validation/settings";
import type { StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { businessSetting, labelLayout } from "@/server/db/schema";
import { DomainError } from "./errors";
import { audit, changedFields, like, stale, unchangedSince, violates } from "./records";
import { lockSettings } from "./settings";

const cols = {
  id: labelLayout.id,
  name: labelLayout.name,
  kind: sql<"roll" | "sheet">`${labelLayout.kind}`,
  labelW: labelLayout.labelW,
  labelH: labelLayout.labelH,
  cols: labelLayout.cols,
  rows: labelLayout.rows,
  marginTop: labelLayout.marginTop,
  marginLeft: labelLayout.marginLeft,
  gapX: labelLayout.gapX,
  gapY: labelLayout.gapY,
  updatedAt: labelLayout.updatedAt,
};
const out = <T extends { updatedAt: Date }>(r: T) => ({
  ...r,
  updatedAt: r.updatedAt.toISOString(),
});

export async function listLabelLayouts(
  ctx: StaffContext,
  q: SettingsListQuery,
  opts: { all?: boolean } = {},
) {
  const where: SQL[] = [eq(labelLayout.organizationId, ctx.organization.id)];
  if (q.q) where.push(ilike(labelLayout.name, like(q.q)));
  const base = getDb()
    .select(cols)
    .from(labelLayout)
    .where(and(...where))
    .orderBy((q.dir === "desc" ? desc : asc)(sql`lower(${labelLayout.name})`), asc(labelLayout.id));
  const items = opts.all
    ? await base.limit(10000)
    : await base.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const [n] = await getDb()
    .select({ n: count() })
    .from(labelLayout)
    .where(and(...where));
  return { items: items.map(out), total: n?.n ?? 0, page: q.page, pageSize: q.pageSize };
}

export async function getLabelLayout(ctx: StaffContext, id: string) {
  const [r] = await getDb()
    .select(cols)
    .from(labelLayout)
    .where(and(eq(labelLayout.id, id), eq(labelLayout.organizationId, ctx.organization.id)));
  if (!r) throw new DomainError(404, "NOT_FOUND", "Sticker size not found.");
  return out(r);
}

function taken(err: unknown): never {
  if (violates(err, "23505", "label_layout_org_name_uq")) {
    throw new DomainError(409, "NAME_TAKEN", "A sticker size with this name already exists.", [
      { path: "name", message: "This name is already used" },
    ]);
  }
  throw err;
}

const values = (i: LabelLayoutInput) => ({
  name: i.name,
  kind: i.kind,
  labelW: i.labelW,
  labelH: i.labelH,
  cols: i.cols,
  rows: i.rows,
  marginTop: i.marginTop,
  marginLeft: i.marginLeft,
  gapX: i.gapX,
  gapY: i.gapY,
});

export async function createLabelLayout(ctx: StaffContext, input: LabelLayoutInput) {
  const id = await getDb()
    .transaction(async (tx) => {
      const [r] = await tx
        .insert(labelLayout)
        .values({ organizationId: ctx.organization.id, ...values(input) })
        .returning({ id: labelLayout.id });
      if (!r) throw new Error("Sticker size insert failed");
      await audit(tx, ctx, "label_layout.created", "label_layout", r.id, values(input));
      return r.id;
    })
    .catch(taken);
  return getLabelLayout(ctx, id);
}

export async function updateLabelLayout(
  ctx: StaffContext,
  id: string,
  input: UpdateLabelLayoutInput,
) {
  const before = await getLabelLayout(ctx, id);
  const next = values(input);
  await getDb()
    .transaction(async (tx) => {
      const [r] = await tx
        .update(labelLayout)
        .set(next)
        .where(
          and(
            eq(labelLayout.id, id),
            eq(labelLayout.organizationId, ctx.organization.id),
            unchangedSince(labelLayout.updatedAt, input.expectedUpdatedAt),
          ),
        )
        .returning({ id: labelLayout.id });
      if (!r) throw stale();
      const fields = changedFields<typeof next>(
        before,
        next,
        Object.keys(next) as (keyof typeof next)[],
      );
      if (fields.length) {
        await audit(tx, ctx, "label_layout.updated", "label_layout", id, { fields });
      }
    })
    .catch(taken);
  return getLabelLayout(ctx, id);
}

export async function deleteLabelLayout(ctx: StaffContext, id: string) {
  const current = await getLabelLayout(ctx, id);
  await getDb().transaction(async (tx) => {
    // The default is an id without a foreign key (it may be a built-in size), so check it here.
    const settings = await lockSettings(tx, ctx.organization.id);
    if (settings.defaultLabelLayout === id) {
      throw new DomainError(
        409,
        "LABEL_IS_DEFAULT",
        "Print Labels starts with this size. Choose another default size first.",
      );
    }
    await tx
      .delete(labelLayout)
      .where(and(eq(labelLayout.id, id), eq(labelLayout.organizationId, ctx.organization.id)));
    await audit(tx, ctx, "label_layout.deleted", "label_layout", id, { name: current.name });
  });
}

/** What Print Labels can print on: the business's own sizes and the one it starts with. */
export async function labelSetup(org: string): Promise<{ own: LabelStock[]; preset: string }> {
  const db = getDb();
  const [rows, [s]] = await Promise.all([
    db
      .select(cols)
      .from(labelLayout)
      .where(eq(labelLayout.organizationId, org))
      .orderBy(sql`lower(${labelLayout.name})`),
    db
      .select({ preset: businessSetting.defaultLabelLayout })
      .from(businessSetting)
      .where(eq(businessSetting.organizationId, org)),
  ]);
  return {
    own: rows.map((r) => ({ id: r.id, name: r.name, layout: customLabelLayout(r) })),
    preset: s?.preset ?? "roll-38x25",
  };
}
