import "server-only";
import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import { shiftIsoDate } from "@/lib/dates";
import type { StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { contact, sale } from "@/server/db/schema";
import { canSeeSales } from "@/server/domain/sales";
import { saleVisible, type SalePaymentStatus } from "@/server/domain/sales-list";

export type DashboardDay = { date: string; total: number; invoices: number };

export type DashboardRecentSale = {
  id: string;
  invoiceNo: string;
  soldAt: string;
  customerName: string;
  total: number;
  status: SalePaymentStatus;
};

export type DashboardSales = {
  today: { total: number; invoices: number; paid: number; due: number };
  yesterday: { total: number; invoices: number };
  /** The last seven business days, oldest first, today last; days with no sale are 0. */
  week: DashboardDay[];
  recent: DashboardRecentSale[];
};

const paidSql = sql<number>`coalesce((select sum(p.amount) from sale_payment p where p.sale_id = "sale"."id"), 0)`;
const customerName = sql<string>`case when ${contact.kind} = 'business' and coalesce(${contact.businessName}, '') <> '' then ${contact.businessName} else concat_ws(' ', ${contact.prefix}, ${contact.firstName}, ${contact.middleName}, ${contact.lastName}) end`;

/**
 * Dashboard sales figures for one business location: the sales the caller may see there (D65,
 * same scope as the sales list), by business date. Null when the caller sees no sales.
 */
export async function dashboardSales(
  ctx: StaffContext,
  branchId: string,
  today: string,
): Promise<DashboardSales | null> {
  if (!canSeeSales(ctx)) return null;
  const db = getDb();
  const from = shiftIsoDate(today, -6);
  const scope = and(saleVisible(ctx), eq(sale.branchId, branchId))!;

  const [days, todayPaid, recent] = await Promise.all([
    db
      .select({
        date: sale.businessDate,
        total: sql<string>`coalesce(sum(${sale.total}), 0)::text`,
        invoices: sql<string>`count(*)::text`,
      })
      .from(sale)
      .where(and(scope, gte(sale.businessDate, from), lte(sale.businessDate, today)))
      .groupBy(sale.businessDate),
    db
      .select({ paid: sql<string>`coalesce(sum(${paidSql}), 0)::text` })
      .from(sale)
      .where(and(scope, eq(sale.businessDate, today))),
    db
      .select({
        id: sale.id,
        invoiceNo: sale.invoiceNo,
        soldAt: sale.soldAt,
        customerName,
        total: sale.total,
        paid: sql<string>`${paidSql}::text`,
      })
      .from(sale)
      .innerJoin(contact, eq(contact.id, sale.customerId))
      .where(scope)
      .orderBy(desc(sale.soldAt), desc(sale.invoiceNo))
      .limit(6),
  ]);

  const byDate = new Map(
    days.map((d) => [d.date, { total: Number(d.total), invoices: Number(d.invoices) }]),
  );
  const week = Array.from({ length: 7 }, (_, i) => {
    const date = shiftIsoDate(from, i);
    return { date, ...(byDate.get(date) ?? { total: 0, invoices: 0 }) };
  });
  const t = week[6]!;
  const y = week[5]!;
  const paid = Number(todayPaid[0]?.paid ?? 0);
  return {
    today: { total: t.total, invoices: t.invoices, paid, due: Math.max(0, t.total - paid) },
    yesterday: { total: y.total, invoices: y.invoices },
    week,
    recent: recent.map((r) => {
      const p = Number(r.paid);
      return {
        id: r.id,
        invoiceNo: r.invoiceNo,
        soldAt: r.soldAt.toISOString(),
        customerName: r.customerName,
        total: r.total,
        status: r.total - p <= 0 ? "paid" : p > 0 ? "partial" : "due",
      };
    }),
  };
}
