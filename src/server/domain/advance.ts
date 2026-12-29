import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { customerPayment } from "@/server/db/schema";
import type { Tx } from "@/server/domain/stock";

/** What one customer payment has already gone to: sales, opening balances, advance paid back. */
const spentSql = (id: string) =>
  sql.raw(
    `(coalesce((select sum(p.amount) from sale_payment p where p.customer_payment_id = ${id}), 0)` +
      ` + coalesce((select sum(p.amount) from customer_payment_opening p where p.customer_payment_id = ${id}), 0)` +
      ` + coalesce((select sum(p.amount) from advance_refund_source p where p.customer_payment_id = ${id}), 0))`,
  );

/**
 * D90: what is left of one customer payment: its amount less what it was spent on. The outer id is
 * written with its table, as a bare column would resolve inside the subquery.
 */
export const receiptLeftSql = sql<number>`("customer_payment"."amount" - ${spentSql('"customer_payment"."id"')})::bigint`;

/**
 * D90: a customer's advance balance as a scalar subquery, for the contact row of the surrounding
 * query.
 */
export const contactAdvanceSql = sql<number>`coalesce((select sum(c.amount - ${spentSql("c.id")}) from customer_payment c where c.customer_id = "contact"."id"), 0)::bigint`;

/** D110: what is still unpaid of a customer's opening balances (reversed ones count for nothing). */
const openingDueSql = sql`(coalesce((select sum(o.amount) from opening_balance o where o.contact_id = "contact"."id" and o.side = 'customer_due'), 0) - coalesce((select sum(p.amount) from customer_payment_opening p join opening_balance o on o.id = p.opening_balance_id where o.contact_id = "contact"."id"), 0))`;

/**
 * D90, D110: a customer's due over all their sales and opening balances, for the contact row of
 * the surrounding query.
 */
export const contactDueSql = sql<number>`(coalesce((select sum(s.total - coalesce((select sum(p.amount) from sale_payment p where p.sale_id = s.id), 0)) from sale s where s.customer_id = "contact"."id"), 0) + ${openingDueSql})::bigint`;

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
