import "server-only";
import { and, asc, desc, eq, gte, ilike, lte, or, sql, type SQL } from "drizzle-orm";
import type { SaleReturnListQuery } from "@/lib/validation/returns";
import { AuthError, type StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { branch, contact, sale, saleReturn, user } from "@/server/db/schema";
import { contactName } from "@/server/domain/opening-balances";
import { like } from "@/server/domain/records";
import { canReturnSales } from "@/server/domain/sale-returns";
import { canSell, canViewAllSales } from "@/server/domain/sales";
import { saleVisible } from "@/server/domain/sales-list";

export const canViewSaleReturns = (ctx: StaffContext) =>
  canSell(ctx) || canViewAllSales(ctx) || canReturnSales(ctx);

export type SaleReturnRow = {
  id: string;
  refNo: string;
  businessDate: string;
  saleId: string;
  invoiceNo: string;
  branchName: string;
  customerName: string;
  customerMobile: string | null;
  units: number;
  total: number;
  creditAmount: number;
  refundAmount: number;
  refundMethod: string | null;
  createdByName: string;
  note: string | null;
};

/** Sell returns of the sales the caller may open, with totals over every match. */
export async function listSaleReturns(
  ctx: StaffContext,
  q: SaleReturnListQuery,
  opts: { all?: boolean } = {},
) {
  if (!canViewSaleReturns(ctx)) {
    throw new AuthError(403, "FORBIDDEN", "You do not have permission to do that.");
  }
  const where: SQL[] = [saleVisible(ctx)];
  if (q.branch) where.push(eq(saleReturn.branchId, q.branch));
  if (q.from) where.push(gte(saleReturn.businessDate, q.from));
  if (q.to) where.push(lte(saleReturn.businessDate, q.to));
  if (q.q) {
    const text = like(q.q);
    where.push(
      or(
        ilike(saleReturn.refNo, text),
        ilike(sale.invoiceNo, text),
        sql`${contactName} ilike ${text}`,
        ilike(contact.mobile, text),
        ilike(saleReturn.note, text),
      )!,
    );
  }
  const dir = q.dir === "desc" ? desc : asc;
  const by = {
    date: saleReturn.createdAt,
    reference: saleReturn.refNo,
    invoice: sale.invoiceNo,
    customer: sql`lower(${contactName})`,
    location: sql`lower(${branch.name})`,
    total: saleReturn.total,
    refund: saleReturn.refundAmount,
  }[q.sort];
  const db = getDb();
  const rows = db
    .select({
      id: saleReturn.id,
      refNo: saleReturn.refNo,
      businessDate: saleReturn.businessDate,
      saleId: sale.id,
      invoiceNo: sale.invoiceNo,
      branchName: branch.name,
      customerName: contactName,
      customerMobile: contact.mobile,
      units:
        sql<number>`(select coalesce(sum(l.quantity), 0) from sale_return_line l where l.sale_return_id = "sale_return"."id")`.mapWith(
          Number,
        ),
      total: saleReturn.total,
      creditAmount: saleReturn.creditAmount,
      refundAmount: saleReturn.refundAmount,
      refundMethod: saleReturn.refundMethod,
      createdByName: user.name,
      note: saleReturn.note,
    })
    .from(saleReturn)
    .innerJoin(sale, eq(sale.id, saleReturn.saleId))
    .innerJoin(contact, eq(contact.id, sale.customerId))
    .innerJoin(branch, eq(branch.id, saleReturn.branchId))
    .innerJoin(user, eq(user.id, saleReturn.createdBy))
    .where(and(...where))
    .orderBy(dir(by), desc(saleReturn.createdAt), asc(saleReturn.id));
  const [items, [sum]] = await Promise.all([
    opts.all ? rows.limit(20000) : rows.limit(q.pageSize).offset((q.page - 1) * q.pageSize),
    db
      .select({
        n: sql<string>`count(*)::text`,
        total: sql<string>`coalesce(sum(${saleReturn.total}), 0)::text`,
        refund: sql<string>`coalesce(sum(${saleReturn.refundAmount}), 0)::text`,
      })
      .from(saleReturn)
      .innerJoin(sale, eq(sale.id, saleReturn.saleId))
      .innerJoin(contact, eq(contact.id, sale.customerId))
      .where(and(...where)),
  ]);
  return {
    items: items as SaleReturnRow[],
    total: Number(sum?.n ?? 0),
    grandTotal: Number(sum?.total ?? 0),
    refundTotal: Number(sum?.refund ?? 0),
    page: q.page,
    pageSize: q.pageSize,
  };
}
