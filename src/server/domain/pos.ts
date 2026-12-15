import "server-only";
import { and, asc, eq, gt, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { businessDate } from "@/lib/dates";
import type { PosCustomerQuery, PosProductQuery } from "@/lib/validation/sales";
import { AuthError, type StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import {
  batch,
  brand,
  category,
  commissionAgent,
  contact,
  customerGroup,
  product,
  productPack,
  stockBalance,
  unit,
} from "@/server/db/schema";
import { contactAdvanceSql, contactDueSql } from "@/server/domain/advance";
import { DomainError } from "@/server/domain/errors";
import { productSearch } from "@/server/domain/products";
import { currentRegister } from "@/server/domain/registers";
import { canChooseLot, canSell } from "@/server/domain/sales";

const forbidden = () => new AuthError(403, "FORBIDDEN", "You do not have permission to do that.");

export type PosProduct = {
  id: string;
  name: string;
  genericName: string | null;
  strength: string | null;
  sku: string;
  /** The stock unit. */
  unitId: string;
  unitName: string;
  unitShortName: string;
  /** Poisha per stock unit. */
  sellingPrice: number;
  /** Pack sizes the product is also sold in, in stock units. */
  packs: { unitId: string; unitName: string; quantity: number }[];
  /** Stock units at the register's location that can be sold today. */
  sellable: number;
  /** Stock units there that are expired (never sold). */
  expired: number;
  /** Earliest expiry date among the sellable batches; null when none of them expires. */
  nextExpiry: string | null;
  /** The whole search text is this product's SKU or one of its barcodes (a scan). */
  exact: boolean;
};

/**
 * D66: products for the counter, with what can be sold right now at the location of the
 * caller's open register. Never carries a cost. The figures are a guide; the sale itself
 * decides on locked stock (D61).
 */
export async function posProducts(
  ctx: StaffContext,
  q: PosProductQuery,
  /** D80: exactly these products (a saved cart being opened), whatever the limit. */
  only?: string[],
): Promise<{ items: PosProduct[] }> {
  if (!canSell(ctx)) throw forbidden();
  const register = await currentRegister(ctx);
  if (!register) {
    throw new DomainError(409, "REGISTER_REQUIRED", "Open your cash register before selling.");
  }
  const db = getDb();
  const org = ctx.organization.id;
  const today = businessDate(new Date());
  const { where, exact, order } = productSearch(org, q.q);
  if (q.category) where.push(eq(product.categoryId, q.category));
  if (q.brand) where.push(eq(product.brandId, q.brand));
  if (only) {
    if (!only.length) return { items: [] };
    where.push(inArray(product.id, only));
  }
  // Q4 / D62: sellable until the day before the expiry date.
  const shelf = (condition: SQL) =>
    sql<number>`coalesce((select sum(sb.quantity) from stock_balance sb join batch bt on bt.id = sb.batch_id where sb.product_id = "product"."id" and sb.branch_id = ${register.branchId} and sb.quantity > 0 and ${condition}), 0)::int`.mapWith(
      Number,
    );
  const rows = await db
    .select({
      id: product.id,
      name: product.name,
      genericName: product.genericName,
      strength: product.strength,
      sku: product.sku,
      unitId: product.unitId,
      unitName: unit.name,
      unitShortName: unit.shortName,
      sellingPrice: product.sellingPrice,
      sellable: shelf(sql`(bt.expiry_date is null or bt.expiry_date > ${today}::date)`),
      expired: shelf(sql`bt.expiry_date <= ${today}::date`),
      nextExpiry: sql<
        string | null
      >`(select min(bt.expiry_date)::text from stock_balance sb join batch bt on bt.id = sb.batch_id where sb.product_id = "product"."id" and sb.branch_id = ${register.branchId} and sb.quantity > 0 and bt.expiry_date > ${today}::date)`,
      exact: q.q ? exact : sql<boolean>`false`,
    })
    .from(product)
    .innerJoin(unit, eq(unit.id, product.unitId))
    .where(and(...where))
    .orderBy(...(q.q ? order : [sql`lower(${product.name})`, asc(product.id)]))
    .limit(only ? only.length : q.limit);
  const packs = rows.length
    ? await db
        .select({
          productId: productPack.productId,
          unitId: productPack.unitId,
          unitName: unit.name,
          quantity: productPack.quantity,
        })
        .from(productPack)
        .innerJoin(unit, eq(unit.id, productPack.unitId))
        .where(
          and(
            eq(productPack.organizationId, org),
            inArray(
              productPack.productId,
              rows.map((r) => r.id),
            ),
          ),
        )
        .orderBy(asc(productPack.quantity), asc(unit.name))
    : [];
  return {
    items: rows.map((r) => ({
      ...r,
      packs: packs
        .filter((p) => p.productId === r.id)
        .map(({ productId: _p, ...p }) => {
          void _p;
          return p;
        }),
    })),
  };
}

export type PosCustomer = {
  id: string;
  name: string;
  code: string;
  mobile: string | null;
  /** The Walk-in Customer: no credit. */
  isDefault: boolean;
  groupName: string | null;
  /** D70: the customer group's discount in basis points; 0 without a group. */
  groupDiscountBp: number;
  /** Poisha; null = no limit. */
  creditLimit: number | null;
  /** What the customer owes over all sales, poisha. */
  due: number;
  /** D90: the customer's advance balance, poisha. */
  advance: number;
};

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const customerName = sql<string>`case when ${contact.kind} = 'business' and coalesce(${contact.businessName}, '') <> '' then ${contact.businessName} else concat_ws(' ', ${contact.prefix}, ${contact.firstName}, ${contact.middleName}, ${contact.lastName}) end`;

/** Active customers of the business for the counter: by name, customer id or mobile. */
export async function posCustomers(
  ctx: StaffContext,
  q: PosCustomerQuery,
  /** D80: exactly this customer (a saved cart being opened). */
  only?: string,
): Promise<{ items: PosCustomer[] }> {
  if (!canSell(ctx)) throw forbidden();
  const where: SQL[] = [
    eq(contact.organizationId, ctx.organization.id),
    inArray(contact.type, ["customer", "both"]),
    eq(contact.isActive, true),
  ];
  if (only) where.push(eq(contact.id, only));
  for (const word of q.q.split(/\s+/).filter(Boolean).slice(0, 6)) {
    const like = `%${escapeLike(word)}%`;
    where.push(
      or(
        ilike(contact.firstName, like),
        ilike(contact.middleName, like),
        ilike(contact.lastName, like),
        ilike(contact.businessName, like),
        ilike(contact.code, like),
        ilike(contact.mobile, like),
      )!,
    );
  }
  const items = await getDb()
    .select({
      id: contact.id,
      name: customerName,
      code: contact.code,
      mobile: contact.mobile,
      isDefault: contact.isDefault,
      groupName: customerGroup.name,
      groupDiscountBp: sql<number>`coalesce(${customerGroup.discountBp}, 0)`.mapWith(Number),
      creditLimit: contact.creditLimit,
      due: contactDueSql.mapWith(Number),
      advance: contactAdvanceSql.mapWith(Number),
    })
    .from(contact)
    .leftJoin(customerGroup, eq(customerGroup.id, contact.customerGroupId))
    .where(and(...where))
    .orderBy(sql`${contact.isDefault} desc`, sql`lower(${customerName})`, asc(contact.id))
    .limit(q.limit);
  return { items };
}

export type PosOptions = {
  agents: { id: string; name: string; commissionBp: number }[];
  categories: { id: string; name: string }[];
  brands: { id: string; name: string }[];
};

/** The short lists of the counter: commission agents, categories and brands of the business. */
export async function posOptions(ctx: StaffContext): Promise<PosOptions> {
  if (!canSell(ctx)) throw forbidden();
  const db = getDb();
  const org = ctx.organization.id;
  const agentName = sql<string>`concat_ws(' ', ${commissionAgent.prefix}, ${commissionAgent.firstName}, ${commissionAgent.lastName})`;
  const [agents, categories, brands] = await Promise.all([
    db
      .select({
        id: commissionAgent.id,
        name: agentName,
        commissionBp: commissionAgent.commissionBp,
      })
      .from(commissionAgent)
      .where(eq(commissionAgent.organizationId, org))
      .orderBy(sql`lower(${agentName})`, asc(commissionAgent.id)),
    db
      .select({ id: category.id, name: category.name })
      .from(category)
      .where(eq(category.organizationId, org))
      .orderBy(sql`lower(${category.name})`),
    db
      .select({ id: brand.id, name: brand.name })
      .from(brand)
      .where(eq(brand.organizationId, org))
      .orderBy(sql`lower(${brand.name})`),
  ]);
  return { agents, categories, brands };
}

export type PosLot = {
  batchId: string;
  lotNumber: string | null;
  /** Null when the lot does not expire. */
  expiryDate: string | null;
  /** Stock units of this lot at the register's location. */
  available: number;
};

/**
 * D91: the lots of one product that can be sold today at the location of the caller's open
 * register, in first-expiry-first-out order. Expired lots are never offered (D62). No cost.
 */
export async function posLots(ctx: StaffContext, productId: string): Promise<{ items: PosLot[] }> {
  if (!canSell(ctx) || !canChooseLot(ctx)) throw forbidden();
  const register = await currentRegister(ctx);
  if (!register) {
    throw new DomainError(409, "REGISTER_REQUIRED", "Open your cash register before selling.");
  }
  const today = businessDate(new Date());
  const rows = await getDb()
    .select({
      batchId: batch.id,
      lotNumber: batch.lotNumber,
      expiryDate: batch.expiryDate,
      available: stockBalance.quantity,
    })
    .from(stockBalance)
    .innerJoin(batch, eq(batch.id, stockBalance.batchId))
    .where(
      and(
        eq(stockBalance.organizationId, ctx.organization.id),
        eq(stockBalance.branchId, register.branchId),
        eq(stockBalance.productId, productId),
        gt(stockBalance.quantity, 0),
        or(isNull(batch.expiryDate), gt(batch.expiryDate, today)),
      ),
    )
    .orderBy(sql`${batch.expiryDate} asc nulls last`, asc(batch.createdAt), asc(batch.id));
  return { items: rows };
}
