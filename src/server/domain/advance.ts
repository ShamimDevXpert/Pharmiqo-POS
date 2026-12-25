import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { customerPayment } from "@/server/db/schema";
import type { Tx } from "@/server/domain/stock";

/**
 * D90: what is left of one customer payment: its amount less what it has paid on sales. The outer
 * id is written with its table, as a bare column would resolve inside the subquery.
 */
export const receiptLeftSql = sql<number>`("customer_payment"."amount" - coalesce((select sum(p.amount) from sale_payment p where p.customer_payment_id = "customer_payment"."id"), 0))::bigint`;

/**
 * D90: a customer's advance balance as a scalar subquery, for the contact row of the surrounding
 * query.
 */
export const contactAdvanceSql = sql<number>`coalesce((select sum(c.amount - coalesce((select sum(p.amount) from sale_payment p where p.customer_payment_id = c.id), 0)) from customer_payment c where c.customer_id = "contact"."id"), 0)::bigint`;

/** D90: a customer's due over all their sales, for the contact row of the surrounding query. */
export const contactDueSql = sql<number>`coalesce((select sum(s.total - coalesce((select sum(p.amount) from sale_payment p where p.sale_id = s.id), 0)) from sale s where s.customer_id = "contact"."id"), 0)::bigint`;

/**
 * The customer payments that still have something left, oldest first (D87). The caller holds
 * the customer row locked, so nothing else spends them meanwhile.
 */
export async function advanceSources(
  tx: Tx,
  org: string,
  customerId: string,
): Promise<{ id: string; open: number }[]> {
  const rows = await tx
    .select({ id: customerPayment.id, open: receiptLeftSql.mapWith(Number) })
    .from(customerPayment)
    .where(and(eq(customerPayment.organizationId, org), eq(customerPayment.customerId, customerId)))
    .orderBy(asc(customerPayment.createdAt), asc(customerPayment.refNo));
  return rows.filter((r) => r.open > 0);
}
