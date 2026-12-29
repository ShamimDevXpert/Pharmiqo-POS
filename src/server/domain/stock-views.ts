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
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { businessDate } from "@/lib/dates";
import { productLabel } from "@/lib/products";
import { expiryState, type ExpiryState } from "@/lib/stock";
import { positionText } from "@/lib/stock-documents";
import type { StockExpiryQuery, StockReportQuery } from "@/lib/validation/stock-views";
import { AuthError, type StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import {
  batch,
  branch,
  brand,
  category,
  product,
  productBarcode,
  productPosition,
  stockBalance,
  unit,
} from "@/server/db/schema";
import { expiryAlertDays } from "@/server/domain/settings";

function need(ctx: StaffContext) {
  if (!ctx.permissions.has("stock.view")) {
    throw new AuthError(403, "FORBIDDEN", "You do not have permission to do that.");
  }
}
const canSeeCost = (ctx: StaffContext) => ctx.permissions.has("catalog.manage");
const escapeLike = (s: string) => s.replace(/[\\%_]/g, "\\$&");

/** The caller's branches, narrowed to one when the filter names it; none when it names another. */
function branchIds(ctx: StaffContext, only: string): string[] {
  const ids = ctx.branches.map((b) => b.id);
  return only ? ids.filter((id) => id === only) : ids;
}

function productFilters(
  q: { q: string; category: string; brand: string; unit: string },
  where: SQL[],
) {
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
          getDb()
            .select({ one: sql`1` })
            .from(productBarcode)
            .where(and(eq(productBarcode.productId, product.id), ilike(productBarcode.code, like))),
        ),
      )!,
    );
  }
}

export type StockStatus = "out" | "low" | "ok";

/** D51: out at zero; low at or below the alert quantity; otherwise in stock. */
export function stockStatus(quantity: number, alertQuantity: number | null): StockStatus {
  if (quantity <= 0) return "out";
  return alertQuantity !== null && quantity <= alertQuantity ? "low" : "ok";
}

// Per product and branch, from the balances (which the ledger tests keep equal to the ledger).
const held = sql`from stock_balance sb join batch bt on bt.id = sb.batch_id where sb.product_id = ${product.id} and sb.branch_id = ${branch.id}`;
const qtySql = sql<number>`coalesce((select sum(sb.quantity) ${held}), 0)`.mapWith(Number);
const valueSql = sql<number>`coalesce((select sum(sb.quantity * bt.unit_cost) ${held}), 0)`.mapWith(
  Number,
);
const nextExpirySql = sql<
  string | null
>`(select min(bt.expiry_date)::text ${held} and sb.quantity > 0)`;

export type StockReportRow = {
  productId: string;
  productName: string;
  sku: string;
  isActive: boolean;
  branchId: string;
  branchName: string;
  categoryName: string | null;
  brandName: string | null;
  unitShortName: string;
  quantity: number;
  alertQuantity: number | null;
  status: StockStatus;
  /** Earliest expiry among the batches that hold stock; null = none expires or nothing held. */
  nextExpiry: string | null;
  expiry: ExpiryState;
  /** Rack, row and position there, else the product's general shelf text (D119). */
  position: string | null;
  /** Poisha at batch cost; null when the caller may not see cost. */
  value: number | null;
};

/** D51 Stock Report: every product at every location the caller works in. */
export async function stockReport(
  ctx: StaffContext,
  q: StockReportQuery,
  opts: { all?: boolean } = {},
) {
  need(ctx);
  const db = getDb();
  const costVisible = canSeeCost(ctx);
  const ids = branchIds(ctx, q.branch);
  const empty = {
    items: [] as StockReportRow[],
    total: 0,
    valueTotal: costVisible ? 0 : null,
    costVisible,
    page: q.page,
    pageSize: q.pageSize,
  };
  if (!ids.length) return empty;
  const where: SQL[] = [
    eq(product.organizationId, ctx.organization.id),
    sql`(${product.isActive} or ${qtySql} > 0)`,
  ];
  productFilters(q, where);
  if (q.view === "in") where.push(sql`${qtySql} > 0`);
  if (q.view === "out") where.push(sql`${qtySql} <= 0`);
  if (q.view === "alert") {
    where.push(sql`${product.alertQuantity} is not null and ${qtySql} <= ${product.alertQuantity}`);
  }
  // Sorting by value would leak its order to someone who cannot see it.
  const sort = q.sort === "value" && !costVisible ? "name" : q.sort;
  const dir = q.dir === "desc" ? desc : asc;
  const sortCol = {
    name: sql`lower(${product.name})`,
    sku: sql`lower(${product.sku})`,
    location: sql`lower(${branch.name})`,
    category: sql`lower(coalesce(${category.name}, ''))`,
    brand: sql`lower(coalesce(${brand.name}, ''))`,
    quantity: qtySql,
    expiry: nextExpirySql,
    value: valueSql,
  }[sort];
  const order =
    sort === "expiry"
      ? q.dir === "desc"
        ? sql`${nextExpirySql} desc nulls last`
        : sql`${nextExpirySql} asc nulls last`
      : dir(sortCol);
  const base = db
    .select({
      productId: product.id,
      name: product.name,
      strength: product.strength,
      sku: product.sku,
      isActive: product.isActive,
      branchId: branch.id,
      branchName: branch.name,
      categoryName: category.name,
      brandName: brand.name,
      unitShortName: unit.shortName,
      quantity: qtySql,
      alertQuantity: product.alertQuantity,
      nextExpiry: nextExpirySql,
      value: valueSql,
      rackLocation: product.rackLocation,
      rack: productPosition.rack,
      rowName: productPosition.rowName,
      place: productPosition.position,
    })
    .from(product)
    .innerJoin(
      branch,
      and(eq(branch.organizationId, product.organizationId), inArray(branch.id, ids)),
    )
    .innerJoin(unit, eq(unit.id, product.unitId))
    .leftJoin(category, eq(category.id, product.categoryId))
    .leftJoin(brand, eq(brand.id, product.brandId))
    .leftJoin(
      productPosition,
      and(eq(productPosition.productId, product.id), eq(productPosition.branchId, branch.id)),
    )
    .where(and(...where))
    .orderBy(
      order,
      sql`lower(${product.name})`,
      asc(product.id),
      sql`lower(${branch.name})`,
      asc(branch.id),
    );
  const rows = opts.all
    ? await base.limit(20000)
    : await base.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const [sum] = await db
    .select({ n: count(), value: sql<string>`coalesce(sum(${valueSql}), 0)::text` })
    .from(product)
    .innerJoin(
      branch,
      and(eq(branch.organizationId, product.organizationId), inArray(branch.id, ids)),
    )
    .where(and(...where));
  const today = businessDate(new Date());
  const soonDays = await expiryAlertDays(ctx.organization.id);
  return {
    items: rows.map(
      ({ name, strength, value, rack, rowName, place, rackLocation, ...r }): StockReportRow => ({
        ...r,
        position: positionText({ rack, rowName, position: place }, rackLocation),
        productName: productLabel({ name, strength }),
        status: stockStatus(r.quantity, r.alertQuantity),
        expiry: expiryState(r.nextExpiry, today, soonDays),
        value: costVisible ? value : null,
      }),
    ),
    total: sum?.n ?? 0,
    /** Value of every row that matches the filters (all pages), poisha; null without cost access. */
    valueTotal: costVisible ? Number(sum?.value ?? 0) : null,
    costVisible,
    page: q.page,
    pageSize: q.pageSize,
  };
}

/** `today` + `days`, as an ISO date. */
function plusDays(today: string, days: number): string {
  return new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Whole days from `today` to `expiryDate`; negative once expired. */
export function daysUntil(expiryDate: string, today: string): number {
  return Math.round(
    (Date.parse(`${expiryDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
  );
}

export type StockExpiryRow = {
  batchId: string;
  productId: string;
  productName: string;
  sku: string;
  branchId: string;
  branchName: string;
  unitShortName: string;
  quantity: number;
  lotNumber: string | null;
  expiryDate: string | null;
  expiry: ExpiryState;
  /** Days until expiry (0 = today, negative = expired); null without an expiry date. */
  daysLeft: number | null;
};

const VIEW_DAYS = { d30: 30, d60: 60, d90: 90 } as const;

/** D52 Stock Expiry (V01 2:03): every batch that holds stock at the caller's locations. */
export async function stockExpiry(
  ctx: StaffContext,
  q: StockExpiryQuery,
  opts: { all?: boolean } = {},
) {
  need(ctx);
  const db = getDb();
  const ids = branchIds(ctx, q.branch);
  if (!ids.length) {
    return { items: [] as StockExpiryRow[], total: 0, page: q.page, pageSize: q.pageSize };
  }
  const today = businessDate(new Date());
  const soonDays = await expiryAlertDays(ctx.organization.id);
  const where: SQL[] = [
    eq(stockBalance.organizationId, ctx.organization.id),
    inArray(stockBalance.branchId, ids),
    gt(stockBalance.quantity, 0),
  ];
  productFilters(q, where);
  if (q.view === "expired") where.push(sql`${batch.expiryDate} <= ${today}::date`);
  if (q.view === "none") where.push(isNull(batch.expiryDate));
  if (q.view === "attention") {
    where.push(sql`${batch.expiryDate} <= ${plusDays(today, soonDays)}::date`);
  }
  if (q.view === "soon") {
    where.push(
      sql`${batch.expiryDate} > ${today}::date and ${batch.expiryDate} <= ${plusDays(today, soonDays)}::date`,
    );
  }
  if (q.view === "d30" || q.view === "d60" || q.view === "d90") {
    where.push(
      sql`${batch.expiryDate} > ${today}::date and ${batch.expiryDate} <= ${plusDays(today, VIEW_DAYS[q.view])}::date`,
    );
  }
  const dir = q.dir === "desc" ? desc : asc;
  const order =
    q.sort === "expiry"
      ? q.dir === "desc"
        ? sql`${batch.expiryDate} desc nulls last`
        : sql`${batch.expiryDate} asc nulls last`
      : dir(
          {
            name: sql`lower(${product.name})`,
            sku: sql`lower(${product.sku})`,
            location: sql`lower(${branch.name})`,
            quantity: stockBalance.quantity,
            lot: sql`lower(coalesce(${batch.lotNumber}, ''))`,
          }[q.sort],
        );
  const base = db
    .select({
      batchId: batch.id,
      productId: product.id,
      name: product.name,
      strength: product.strength,
      sku: product.sku,
      branchId: branch.id,
      branchName: branch.name,
      unitShortName: unit.shortName,
      quantity: stockBalance.quantity,
      lotNumber: batch.lotNumber,
      expiryDate: batch.expiryDate,
    })
    .from(stockBalance)
    .innerJoin(batch, eq(batch.id, stockBalance.batchId))
    .innerJoin(product, eq(product.id, stockBalance.productId))
    .innerJoin(unit, eq(unit.id, product.unitId))
    .innerJoin(branch, eq(branch.id, stockBalance.branchId))
    .where(and(...where))
    .orderBy(
      order,
      sql`lower(${product.name})`,
      asc(batch.createdAt),
      asc(batch.id),
      sql`lower(${branch.name})`,
      asc(branch.id),
    );
  const rows = opts.all
    ? await base.limit(20000)
    : await base.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const [sum] = await db
    .select({ n: count() })
    .from(stockBalance)
    .innerJoin(batch, eq(batch.id, stockBalance.batchId))
    .innerJoin(product, eq(product.id, stockBalance.productId))
    .where(and(...where));
  return {
    items: rows.map(({ name, strength, ...r }): StockExpiryRow => ({
      ...r,
      productName: productLabel({ name, strength }),
      expiry: expiryState(r.expiryDate, today, soonDays),
      daysLeft: r.expiryDate ? daysUntil(r.expiryDate, today) : null,
    })),
    total: sum?.n ?? 0,
    page: q.page,
    pageSize: q.pageSize,
  };
}

/** D53 dashboard alerts for one location: counts and the first five of each. */
export async function stockAlerts(ctx: StaffContext, branchId: string) {
  need(ctx);
  const common = { q: "", branch: branchId, category: "", brand: "", unit: "", page: 1 };
  const [low, expired, soon, soonDays] = await Promise.all([
    stockReport(ctx, { ...common, view: "alert", sort: "quantity", dir: "asc", pageSize: 10 }),
    stockExpiry(ctx, { ...common, view: "expired", sort: "expiry", dir: "asc", pageSize: 10 }),
    stockExpiry(ctx, { ...common, view: "soon", sort: "expiry", dir: "asc", pageSize: 10 }),
    expiryAlertDays(ctx.organization.id),
  ]);
  return {
    soonDays,
    low: { count: low.total, items: low.items.slice(0, 5) },
    expiry: {
      expired: expired.total,
      soon: soon.total,
      items: [...expired.items, ...soon.items].slice(0, 5),
    },
  };
}

/** Selects of the two views' filters. */
export async function stockFilterOptions(ctx: StaffContext) {
  need(ctx);
  const db = getDb();
  const org = ctx.organization.id;
  const [units, categories, brands] = await Promise.all([
    db
      .select({ id: unit.id, name: unit.name })
      .from(unit)
      .where(and(eq(unit.organizationId, org), isNull(unit.baseUnitId)))
      .orderBy(sql`lower(${unit.name})`),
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
  return {
    branches: ctx.branches.map((b) => ({ id: b.id, name: b.name })),
    units,
    categories,
    brands,
  };
}
