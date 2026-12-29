import "server-only";
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  ilike,
  inArray,
  isNull,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { BarcodeType } from "@/lib/barcode";
import type {
  PriceUpdateInput,
  ProductSearchQuery,
  ProductInput,
  ProductListQuery,
  UpdateProductInput,
} from "@/lib/validation/products";
import { AuthError, type StaffContext } from "@/server/auth/context";
import { mergeCustomFields, sameCustomFields, type CustomFields } from "@/lib/custom-fields";
import { getDb } from "@/server/db/client";
import {
  auditEvent,
  batch,
  brand,
  category,
  product,
  productBarcode,
  productPack,
  stockBalance,
  unit,
} from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";
import { extraFields } from "@/server/domain/settings";
import { canViewStock, hasStockHistory, stockAtBranch } from "@/server/domain/stock";

export type ProductPack = {
  unitId: string;
  unitName: string;
  unitShortName: string;
  /** Stock units in one pack. */
  quantity: number;
};

export type Product = {
  id: string;
  name: string;
  genericName: string | null;
  strength: string | null;
  sku: string;
  barcodeType: BarcodeType;
  unitId: string;
  unitName: string;
  unitShortName: string;
  categoryId: string | null;
  categoryName: string | null;
  brandId: string | null;
  brandName: string | null;
  alertQuantity: number | null;
  /** False when the caller may not see cost; `purchasePrice` is then always null. */
  costVisible: boolean;
  /** Poisha per stock unit; null = not set (or hidden). */
  purchasePrice: number | null;
  /** Poisha per stock unit. */
  sellingPrice: number;
  rackLocation: string | null;
  description: string | null;
  /** Extra fields (D103). */
  customFields: CustomFields;
  isActive: boolean;
  /** Stock units on hand at the caller's selected branch; null when not shown (list only). */
  stock: number | null;
  packs: ProductPack[];
  barcodes: string[];
  createdAt: string;
  updatedAt: string;
};

const canManage = (ctx: StaffContext) => ctx.permissions.has("catalog.manage");
/** Managing the catalog includes seeing it. */
export const canViewProducts = (ctx: StaffContext) =>
  ctx.permissions.has("products.view") || canManage(ctx);

function forbid(): never {
  throw new AuthError(403, "FORBIDDEN", "You do not have permission to do that.");
}
const requireView = (ctx: StaffContext) => {
  if (!canViewProducts(ctx)) forbid();
};
const requireManage = (ctx: StaffContext) => {
  if (!canManage(ctx)) forbid();
};

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const selection = {
  p: product,
  unitName: unit.name,
  unitShortName: unit.shortName,
  categoryName: category.name,
  brandName: brand.name,
};
type Joined = {
  p: typeof product.$inferSelect;
  unitName: string;
  unitShortName: string;
  categoryName: string | null;
  brandName: string | null;
};

function toProduct(
  ctx: StaffContext,
  r: Joined,
  packs: ProductPack[],
  barcodes: string[],
): Product {
  const costVisible = canManage(ctx);
  return {
    id: r.p.id,
    name: r.p.name,
    genericName: r.p.genericName,
    strength: r.p.strength,
    sku: r.p.sku,
    barcodeType: r.p.barcodeType,
    unitId: r.p.unitId,
    unitName: r.unitName,
    unitShortName: r.unitShortName,
    categoryId: r.p.categoryId,
    categoryName: r.categoryName,
    brandId: r.p.brandId,
    brandName: r.brandName,
    alertQuantity: r.p.alertQuantity,
    costVisible,
    purchasePrice: costVisible ? r.p.purchasePrice : null,
    sellingPrice: r.p.sellingPrice,
    rackLocation: r.p.rackLocation,
    description: r.p.description,
    customFields: r.p.customFields,
    isActive: r.p.isActive,
    stock: null,
    packs,
    barcodes,
    createdAt: r.p.createdAt.toISOString(),
    updatedAt: r.p.updatedAt.toISOString(),
  };
}

const from = () =>
  getDb()
    .select(selection)
    .from(product)
    .innerJoin(unit, eq(unit.id, product.unitId))
    .leftJoin(category, eq(category.id, product.categoryId))
    .leftJoin(brand, eq(brand.id, product.brandId));

async function childrenOf(ids: string[]) {
  const packs = new Map<string, ProductPack[]>();
  const barcodes = new Map<string, string[]>();
  if (!ids.length) return { packs, barcodes };
  const db = getDb();
  const [packRows, codeRows] = await Promise.all([
    db
      .select({
        productId: productPack.productId,
        unitId: productPack.unitId,
        unitName: unit.name,
        unitShortName: unit.shortName,
        quantity: productPack.quantity,
      })
      .from(productPack)
      .innerJoin(unit, eq(unit.id, productPack.unitId))
      .where(inArray(productPack.productId, ids))
      .orderBy(asc(productPack.quantity), asc(productPack.id)),
    db
      .select({ productId: productBarcode.productId, code: productBarcode.code })
      .from(productBarcode)
      .where(inArray(productBarcode.productId, ids))
      .orderBy(asc(productBarcode.createdAt), asc(productBarcode.id)),
  ]);
  for (const { productId, ...p } of packRows) {
    packs.set(productId, [...(packs.get(productId) ?? []), p]);
  }
  for (const { productId, code } of codeRows) {
    barcodes.set(productId, [...(barcodes.get(productId) ?? []), code]);
  }
  return { packs, barcodes };
}

/** V01 0:24 product list. Purchase price is included only for catalog managers. */
export async function listProducts(
  ctx: StaffContext,
  q: ProductListQuery,
  opts: { all?: boolean } = {},
) {
  requireView(ctx);
  const db = getDb();
  const where: SQL[] = [eq(product.organizationId, ctx.organization.id)];
  if (q.status === "active") where.push(eq(product.isActive, true));
  if (q.status === "inactive") where.push(eq(product.isActive, false));
  if (q.category === "none") where.push(isNull(product.categoryId));
  else if (q.category) where.push(eq(product.categoryId, q.category));
  if (q.brand === "none") where.push(isNull(product.brandId));
  else if (q.brand) where.push(eq(product.brandId, q.brand));
  if (q.unit) where.push(eq(product.unitId, q.unit));
  if (q.q) {
    const like = `%${escapeLike(q.q)}%`;
    where.push(
      or(
        ilike(product.name, like),
        ilike(product.genericName, like),
        ilike(product.strength, like),
        ilike(product.sku, like),
        exists(
          db
            .select({ one: sql`1` })
            .from(productBarcode)
            .where(and(eq(productBarcode.productId, product.id), ilike(productBarcode.code, like))),
        ),
      )!,
    );
  }
  // Sorting by cost would leak its order to someone who cannot see it.
  const sort = q.sort === "purchasePrice" && !canManage(ctx) ? "name" : q.sort;
  const dir = q.dir === "desc" ? desc : asc;
  const sortCol = {
    name: sql`lower(${product.name})`,
    sku: sql`lower(${product.sku})`,
    category: sql`lower(coalesce(${category.name}, ''))`,
    brand: sql`lower(coalesce(${brand.name}, ''))`,
    sellingPrice: product.sellingPrice,
    purchasePrice: sql`coalesce(${product.purchasePrice}, -1)`,
    added: product.createdAt,
  }[sort];
  const base = from()
    .where(and(...where))
    .orderBy(dir(sortCol), asc(product.id));
  const rows = opts.all
    ? await base.limit(20000)
    : await base.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const [total] = await db
    .select({ n: count() })
    .from(product)
    .where(and(...where));
  const ids = rows.map((r) => r.p.id);
  const kids = await childrenOf(ids);
  const at = canViewStock(ctx) ? ctx.currentBranch : null;
  const stock = at ? await stockAtBranch(ctx, at.id, ids) : null;
  return {
    items: rows.map((r) => ({
      ...toProduct(ctx, r, kids.packs.get(r.p.id) ?? [], kids.barcodes.get(r.p.id) ?? []),
      stock: stock ? (stock.get(r.p.id) ?? 0) : null,
    })),
    total: total?.n ?? 0,
    page: q.page,
    pageSize: q.pageSize,
  };
}

async function load(ctx: StaffContext, id: string): Promise<Product> {
  const [r] = await from().where(
    and(eq(product.id, id), eq(product.organizationId, ctx.organization.id)),
  );
  if (!r) throw new DomainError(404, "NOT_FOUND", "Product not found.");
  const kids = await childrenOf([id]);
  return toProduct(ctx, r, kids.packs.get(id) ?? [], kids.barcodes.get(id) ?? []);
}

export async function getProduct(ctx: StaffContext, id: string): Promise<Product> {
  requireView(ctx);
  return load(ctx, id);
}

/** Selects for the product form (managers) and the list filters (viewers). */
export async function productFormOptions(ctx: StaffContext) {
  requireView(ctx);
  const db = getDb();
  const org = ctx.organization.id;
  const [units, categories, brands] = await Promise.all([
    db
      .select({
        id: unit.id,
        name: unit.name,
        shortName: unit.shortName,
        baseUnitId: unit.baseUnitId,
        baseMultiplier: unit.baseMultiplier,
      })
      .from(unit)
      .where(eq(unit.organizationId, org))
      .orderBy(asc(sql`lower(${unit.name})`)),
    db
      .select({ id: category.id, name: category.name })
      .from(category)
      .where(eq(category.organizationId, org))
      .orderBy(asc(sql`lower(${category.name})`)),
    db
      .select({ id: brand.id, name: brand.name })
      .from(brand)
      .where(eq(brand.organizationId, org))
      .orderBy(asc(sql`lower(${brand.name})`)),
  ]);
  return { units, categories, brands };
}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];
const invalid = (path: string, message: string) =>
  new DomainError(422, "VALIDATION", "Some fields are invalid.", [{ path, message }]);

/** Every referenced row must belong to this organization; the stock unit must be a plain unit. */
async function assertReferences(tx: Tx, ctx: StaffContext, input: ProductInput) {
  const org = ctx.organization.id;
  const unitIds = [input.unitId, ...input.packs.map((p) => p.unitId)];
  // Locked so a unit cannot become a multiple (or disappear) while this product is saved.
  const units = await tx
    .select({ id: unit.id, baseUnitId: unit.baseUnitId })
    .from(unit)
    .where(and(inArray(unit.id, unitIds), eq(unit.organizationId, org)))
    .orderBy(asc(unit.id))
    .for("update");
  const byId = new Map(units.map((u) => [u.id, u]));
  const stock = byId.get(input.unitId);
  if (!stock) throw invalid("unitId", "Choose a unit");
  if (stock.baseUnitId) {
    throw invalid("unitId", "Choose the smallest unit you sell; add larger units as pack sizes");
  }
  input.packs.forEach((p, i) => {
    if (!byId.has(p.unitId)) throw invalid(`packs.${i}.unitId`, "Choose a unit");
  });
  if (input.categoryId) {
    const [c] = await tx
      .select({ id: category.id })
      .from(category)
      .where(and(eq(category.id, input.categoryId), eq(category.organizationId, org)));
    if (!c) throw invalid("categoryId", "Choose a category");
  }
  if (input.brandId) {
    const [b] = await tx
      .select({ id: brand.id })
      .from(brand)
      .where(and(eq(brand.id, input.brandId), eq(brand.organizationId, org)));
    if (!b) throw invalid("brandId", "Choose a brand");
  }
}

/** One lock per organization for everything that reads or writes product codes. */
async function lockCodes(tx: Tx, orgId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"product-code:" + orgId}))`);
}

/** Lower-cased codes (SKUs and barcodes) already used by other products. */
async function takenCodes(tx: Tx, orgId: string, codes: string[], exceptProductId?: string) {
  const lower = codes.map((c) => c.toLowerCase());
  if (!lower.length) return new Set<string>();
  const notSelf = exceptProductId ? [ne(product.id, exceptProductId)] : [];
  const notSelfCode = exceptProductId ? [ne(productBarcode.productId, exceptProductId)] : [];
  const [skus, barcodes] = await Promise.all([
    tx
      .select({ code: sql<string>`lower(${product.sku})` })
      .from(product)
      .where(
        and(
          eq(product.organizationId, orgId),
          inArray(sql`lower(${product.sku})`, lower),
          ...notSelf,
        ),
      ),
    tx
      .select({ code: sql<string>`lower(${productBarcode.code})` })
      .from(productBarcode)
      .where(
        and(
          eq(productBarcode.organizationId, orgId),
          inArray(sql`lower(${productBarcode.code})`, lower),
          ...notSelfCode,
        ),
      ),
  ]);
  return new Set([...skus, ...barcodes].map((r) => r.code));
}

function codeTaken(path: string, code: string): DomainError {
  return new DomainError(
    409,
    "PRODUCT_CODE_TAKEN",
    `The code ${code} already belongs to another product.`,
    [{ path, message: "This code already belongs to another product" }],
  );
}

async function assertCodesFree(
  tx: Tx,
  orgId: string,
  sku: string | null,
  barcodes: string[],
  exceptProductId?: string,
) {
  const taken = await takenCodes(tx, orgId, [...(sku ? [sku] : []), ...barcodes], exceptProductId);
  if (sku && taken.has(sku.toLowerCase())) throw codeTaken("sku", sku);
  barcodes.forEach((c, i) => {
    if (taken.has(c.toLowerCase())) throw codeTaken(`barcodes.${i}`, c);
  });
}

const FIRST_AUTO_SKU = 1001;

/** Next free numeric SKU; call with the code lock held. */
async function nextSku(tx: Tx, orgId: string, reserved: string[]): Promise<string> {
  const [r] = await tx
    .select({ n: sql<number>`coalesce(max(${product.sku}::bigint), 0)::int` })
    .from(product)
    .where(and(eq(product.organizationId, orgId), sql`${product.sku} ~ '^[0-9]{4,9}$'`));
  let n = Math.max((r?.n ?? 0) + 1, FIRST_AUTO_SKU);
  const own = new Set(reserved.map((c) => c.toLowerCase()));
  for (let tries = 0; tries < 50; tries++, n++) {
    const candidate = String(n);
    if (own.has(candidate)) continue;
    if (!(await takenCodes(tx, orgId, [candidate])).has(candidate)) return candidate;
  }
  throw new Error("Could not allocate a SKU");
}

const values = (input: ProductInput) => ({
  name: input.name,
  genericName: input.genericName,
  strength: input.strength,
  barcodeType: input.barcodeType,
  unitId: input.unitId,
  categoryId: input.categoryId,
  brandId: input.brandId,
  alertQuantity: input.alertQuantity,
  purchasePrice: input.purchasePrice,
  sellingPrice: input.sellingPrice,
  rackLocation: input.rackLocation,
  description: input.description,
});
const FIELDS = [
  "name",
  "genericName",
  "strength",
  "sku",
  "barcodeType",
  "unitId",
  "categoryId",
  "brandId",
  "alertQuantity",
  "purchasePrice",
  "sellingPrice",
  "rackLocation",
  "description",
] as const;

async function writeChildren(tx: Tx, orgId: string, productId: string, input: ProductInput) {
  if (input.packs.length) {
    await tx.insert(productPack).values(
      input.packs.map((p) => ({
        organizationId: orgId,
        productId,
        unitId: p.unitId,
        quantity: p.quantity,
      })),
    );
  }
  if (input.barcodes.length) {
    // Explicit timestamps keep the typed order (rows of one statement share now()).
    const now = Date.now();
    await tx.insert(productBarcode).values(
      input.barcodes.map((code, i) => ({
        organizationId: orgId,
        productId,
        code,
        createdAt: new Date(now + i),
      })),
    );
  }
}

function isUniqueViolation(err: unknown): string | null {
  const e = err as { code?: string; constraint_name?: string; cause?: unknown };
  if (e?.code === "23505") return e.constraint_name ?? "";
  return e?.cause ? isUniqueViolation(e.cause) : null;
}

/** Backstop for the unique indexes (the domain check under the code lock normally answers first). */
function mapUnique(err: unknown, sku: string | null): never {
  const constraint = isUniqueViolation(err);
  if (constraint === "product_org_sku_uq") throw codeTaken("sku", sku ?? "");
  if (constraint === "product_barcode_org_code_uq") throw codeTaken("barcodes", "");
  throw err;
}

export async function createProduct(ctx: StaffContext, input: ProductInput): Promise<Product> {
  requireManage(ctx);
  const org = ctx.organization.id;
  const extra = await extraFields(org, "product");
  try {
    const id = await getDb().transaction(async (tx) => {
      await assertReferences(tx, ctx, input);
      await lockCodes(tx, org);
      await assertCodesFree(tx, org, input.sku, input.barcodes);
      const sku = input.sku ?? (await nextSku(tx, org, input.barcodes));
      const [r] = await tx
        .insert(product)
        .values({
          organizationId: org,
          sku,
          createdBy: ctx.user.id,
          ...values(input),
          customFields: mergeCustomFields({}, input.customFields, extra),
        })
        .returning({ id: product.id });
      if (!r) throw new Error("Product insert failed");
      await writeChildren(tx, org, r.id, input);
      await tx.insert(auditEvent).values({
        organizationId: org,
        actorUserId: ctx.user.id,
        action: "product.created",
        entityType: "product",
        entityId: r.id,
        data: { sku, name: input.name, sellingPrice: input.sellingPrice },
      });
      return r.id;
    });
    return await load(ctx, id);
  } catch (err) {
    mapUnique(err, input.sku);
  }
}

const packKey = (packs: { unitId: string; quantity: number }[]) =>
  packs
    .map((p) => `${p.unitId}:${p.quantity}`)
    .sort()
    .join(",");

export async function updateProduct(
  ctx: StaffContext,
  id: string,
  input: UpdateProductInput,
): Promise<Product> {
  requireManage(ctx);
  const org = ctx.organization.id;
  const current = await load(ctx, id);
  const extra = await extraFields(org, "product");
  const next = {
    ...values(input),
    sku: input.sku ?? current.sku,
    customFields: mergeCustomFields(current.customFields, input.customFields, extra),
  };
  try {
    await getDb().transaction(async (tx) => {
      await assertReferences(tx, ctx, input);
      await lockCodes(tx, org);
      await assertCodesFree(tx, org, next.sku, input.barcodes, id);
      const [r] = await tx
        .update(product)
        .set(next)
        .where(
          and(
            eq(product.id, id),
            eq(product.organizationId, org),
            sql`date_trunc('milliseconds', ${product.updatedAt}) = ${new Date(input.expectedUpdatedAt).toISOString()}::timestamptz`,
          ),
        )
        .returning({ id: product.id });
      if (!r) {
        throw new DomainError(
          409,
          "STALE",
          "Someone else changed this product. Reload and try again.",
        );
      }
      // Quantities are counted in the stock unit, so it is frozen once any stock has moved.
      if (current.unitId !== next.unitId && (await hasStockHistory(tx, id))) {
        throw new DomainError(
          409,
          "PRODUCT_HAS_STOCK",
          "This product already has stock, so its stock unit cannot change.",
          [{ path: "unitId", message: "The stock unit cannot change once the product has stock" }],
        );
      }
      const packsChanged = packKey(current.packs) !== packKey(input.packs);
      const codesChanged = current.barcodes.join("\n") !== input.barcodes.join("\n");
      if (packsChanged) await tx.delete(productPack).where(eq(productPack.productId, id));
      if (codesChanged) await tx.delete(productBarcode).where(eq(productBarcode.productId, id));
      await writeChildren(tx, org, id, {
        ...input,
        packs: packsChanged ? input.packs : [],
        barcodes: codesChanged ? input.barcodes : [],
      });
      const fields: string[] = FIELDS.filter((f) => current[f] !== next[f]);
      if (!sameCustomFields(current.customFields, next.customFields)) fields.push("customFields");
      if (packsChanged) fields.push("packs");
      if (codesChanged) fields.push("barcodes");
      if (fields.length) {
        await tx.insert(auditEvent).values({
          organizationId: org,
          actorUserId: ctx.user.id,
          action: "product.updated",
          entityType: "product",
          entityId: id,
          data: {
            fields,
            // Price history: old and new values, in poisha.
            ...(fields.includes("sellingPrice")
              ? { sellingPrice: { from: current.sellingPrice, to: next.sellingPrice } }
              : {}),
            ...(fields.includes("purchasePrice")
              ? { purchasePrice: { from: current.purchasePrice, to: next.purchasePrice } }
              : {}),
          },
        });
      }
    });
  } catch (err) {
    mapUnique(err, next.sku);
  }
  return load(ctx, id);
}

export async function setProductActive(
  ctx: StaffContext,
  id: string,
  active: boolean,
  expectedUpdatedAt: string,
): Promise<Product> {
  requireManage(ctx);
  const current = await load(ctx, id);
  await getDb().transaction(async (tx) => {
    const [r] = await tx
      .update(product)
      .set({ isActive: active })
      .where(
        and(
          eq(product.id, id),
          eq(product.organizationId, ctx.organization.id),
          sql`date_trunc('milliseconds', ${product.updatedAt}) = ${new Date(expectedUpdatedAt).toISOString()}::timestamptz`,
        ),
      )
      .returning({ id: product.id });
    if (!r) {
      throw new DomainError(
        409,
        "STALE",
        "Someone else changed this product. Reload and try again.",
      );
    }
    if (current.isActive !== active) {
      await tx.insert(auditEvent).values({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        action: active ? "product.activated" : "product.deactivated",
        entityType: "product",
        entityId: id,
        data: { sku: current.sku },
      });
    }
  });
  return load(ctx, id);
}

export async function deleteProduct(ctx: StaffContext, id: string): Promise<void> {
  requireManage(ctx);
  const current = await load(ctx, id);
  try {
    await getDb().transaction(async (tx) => {
      await tx
        .delete(product)
        .where(and(eq(product.id, id), eq(product.organizationId, ctx.organization.id)));
      await tx.insert(auditEvent).values({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        action: "product.deleted",
        entityType: "product",
        entityId: id,
        data: { sku: current.sku, name: current.name },
      });
    });
  } catch (err) {
    // Purchases, stock and sales (M04+) reference products with ON DELETE RESTRICT.
    const e = err as { code?: string; cause?: { code?: string } };
    if (e?.code === "23503" || e?.cause?.code === "23503") {
      throw new DomainError(
        409,
        "PRODUCT_IN_USE",
        "This product has stock or transactions. Deactivate it instead of deleting it.",
      );
    }
    throw err;
  }
}

/**
 * Update Price: set the default prices of many products in one transaction. Nothing is saved
 * unless every row is current; unchanged rows are left untouched.
 */
export async function updateProductPrices(
  ctx: StaffContext,
  input: PriceUpdateInput,
): Promise<{ updated: number }> {
  requireManage(ctx);
  const org = ctx.organization.id;
  // Fixed lock order (by id) so two overlapping saves cannot deadlock.
  const items = input.items
    .map((item, index) => ({ ...item, index }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return getDb().transaction(async (tx) => {
    const rows = await tx
      .select({
        id: product.id,
        updatedAt: product.updatedAt,
        purchasePrice: product.purchasePrice,
        sellingPrice: product.sellingPrice,
      })
      .from(product)
      .where(
        and(
          eq(product.organizationId, org),
          inArray(
            product.id,
            items.map((i) => i.id),
          ),
        ),
      )
      .orderBy(asc(product.id))
      .for("update");
    const byId = new Map(rows.map((r) => [r.id, r]));
    const problems: { path: string; message: string }[] = [];
    for (const item of items) {
      const row = byId.get(item.id);
      if (!row) {
        problems.push({ path: `items.${item.index}`, message: "This product no longer exists" });
      } else if (row.updatedAt.getTime() !== new Date(item.expectedUpdatedAt).getTime()) {
        problems.push({
          path: `items.${item.index}`,
          message: "Someone else changed this product",
        });
      }
    }
    if (problems.length) {
      problems.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
      throw new DomainError(
        409,
        "STALE",
        "Some products were changed by someone else. Nothing was saved; reload and try again.",
        problems,
      );
    }
    let updated = 0;
    for (const item of items) {
      const row = byId.get(item.id)!;
      const sellingChanged = row.sellingPrice !== item.sellingPrice;
      const purchaseChanged = row.purchasePrice !== item.purchasePrice;
      if (!sellingChanged && !purchaseChanged) continue;
      await tx
        .update(product)
        .set({ sellingPrice: item.sellingPrice, purchasePrice: item.purchasePrice })
        .where(and(eq(product.id, item.id), eq(product.organizationId, org)));
      await tx.insert(auditEvent).values({
        organizationId: org,
        actorUserId: ctx.user.id,
        action: "product.price_updated",
        entityType: "product",
        entityId: item.id,
        data: {
          ...(sellingChanged
            ? { sellingPrice: { from: row.sellingPrice, to: item.sellingPrice } }
            : {}),
          ...(purchaseChanged
            ? { purchasePrice: { from: row.purchasePrice, to: item.purchasePrice } }
            : {}),
        },
      });
      updated += 1;
    }
    return { updated };
  });
}

/** A product as pickers and labels need it: never the purchase price. */
export type ProductHit = {
  id: string;
  name: string;
  genericName: string | null;
  strength: string | null;
  sku: string;
  barcodeType: BarcodeType;
  unitShortName: string;
  /** Poisha per stock unit. */
  sellingPrice: number;
  /** The whole search text is this product's SKU or one of its barcodes (a scan). */
  exact: boolean;
};

const hitSelection = {
  id: product.id,
  name: product.name,
  genericName: product.genericName,
  strength: product.strength,
  sku: product.sku,
  barcodeType: product.barcodeType,
  unitShortName: unit.shortName,
  sellingPrice: product.sellingPrice,
};
// The join keeps column names table-qualified, which the barcode sub-queries below rely on.
const hits = () =>
  getDb().select(hitSelection).from(product).innerJoin(unit, eq(unit.id, product.unitId));

/**
 * Picker search over active products: every word must appear in the name, generic name,
 * strength, SKU or a barcode. A scanned code (exact SKU or barcode, any case) comes first.
 */
export async function searchProducts(
  ctx: StaffContext,
  q: ProductSearchQuery,
): Promise<{ items: ProductHit[] }> {
  requireView(ctx);
  return { items: await productHits(ctx.organization.id, q) };
}

/**
 * The conditions of a product search over active products, for a query that selects from
 * `product`: every word must appear in the name, generic name, strength, SKU or a barcode.
 * `exact` says that the whole text is the product's SKU or one of its barcodes (a scan);
 * `order` puts such a product first, then names that begin with the text.
 */
export function productSearch(orgId: string, text: string) {
  const db = getDb();
  const hasCode = (match: SQL) =>
    exists(
      db
        .select({ one: sql`1` })
        .from(productBarcode)
        .where(and(eq(productBarcode.productId, product.id), match)),
    );
  const where: SQL[] = [eq(product.organizationId, orgId), eq(product.isActive, true)];
  for (const word of text.split(/\s+/).filter(Boolean).slice(0, 6)) {
    const like = `%${escapeLike(word)}%`;
    where.push(
      or(
        ilike(product.name, like),
        ilike(product.genericName, like),
        ilike(product.strength, like),
        ilike(product.sku, like),
        hasCode(ilike(productBarcode.code, like)),
      )!,
    );
  }
  const code = text.toLowerCase();
  const exact = sql<boolean>`(lower(${product.sku}) = ${code} or ${hasCode(sql`lower(${productBarcode.code}) = ${code}`)})`;
  const order = [
    sql`case when ${exact} then 0 when ${product.name} ilike ${`${escapeLike(text)}%`} then 1 else 2 end`,
    sql`lower(${product.name})`,
    asc(product.id),
  ];
  return { where, exact, order };
}

/** The search itself, without a permission check: callers decide who may search. */
export async function productHits(orgId: string, q: ProductSearchQuery): Promise<ProductHit[]> {
  const { where, exact, order } = productSearch(orgId, q.q);
  return getDb()
    .select({ ...hitSelection, exact })
    .from(product)
    .innerJoin(unit, eq(unit.id, product.unitId))
    .where(and(...where))
    .orderBy(...order)
    .limit(q.limit);
}

/** Active products of this organization among `ids`, in the order asked; others are left out. */
export async function productsForLabels(ctx: StaffContext, ids: string[]): Promise<ProductHit[]> {
  requireView(ctx);
  if (!ids.length) return [];
  const rows = await hits().where(
    and(
      eq(product.organizationId, ctx.organization.id),
      eq(product.isActive, true),
      inArray(product.id, ids),
    ),
  );
  const byId = new Map(rows.map((r) => [r.id, { ...r, exact: false }]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export type LabelBatch = {
  id: string;
  productId: string;
  lotNumber: string | null;
  expiryDate: string | null;
  /** Stock units at the caller's locations; 0 when the caller may not see stock. */
  quantity: number;
};

const labelBatchColumns = {
  id: batch.id,
  productId: batch.productId,
  lotNumber: batch.lotNumber,
  expiryDate: batch.expiryDate,
};

/** Batches of this organization among `ids` (D54): what a label link may name. */
export async function batchesForLabels(ctx: StaffContext, ids: string[]): Promise<LabelBatch[]> {
  requireView(ctx);
  if (!ids.length) return [];
  const rows = await getDb()
    .select(labelBatchColumns)
    .from(batch)
    .where(and(eq(batch.organizationId, ctx.organization.id), inArray(batch.id, ids)));
  return rows.map((r) => ({ ...r, quantity: 0 }));
}

/**
 * Batches a label row can choose from: those holding stock at the caller's locations, first to
 * expire first. Empty without `stock.view`.
 */
export async function labelBatchOptions(
  ctx: StaffContext,
  productIds: string[],
): Promise<LabelBatch[]> {
  requireView(ctx);
  const branchIds = ctx.branches.map((b) => b.id);
  if (!productIds.length || !branchIds.length || !canViewStock(ctx)) return [];
  const quantity = sql<number>`sum(${stockBalance.quantity})::int`;
  return getDb()
    .select({ ...labelBatchColumns, quantity })
    .from(stockBalance)
    .innerJoin(batch, eq(batch.id, stockBalance.batchId))
    .where(
      and(
        eq(stockBalance.organizationId, ctx.organization.id),
        inArray(stockBalance.productId, productIds),
        inArray(stockBalance.branchId, branchIds),
        gt(stockBalance.quantity, 0),
      ),
    )
    .groupBy(batch.id)
    .orderBy(sql`${batch.expiryDate} asc nulls last`, asc(batch.createdAt), asc(batch.id));
}
