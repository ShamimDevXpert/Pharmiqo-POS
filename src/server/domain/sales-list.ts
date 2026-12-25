import "server-only";
import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql, type SQL } from "drizzle-orm";
import type { SaleListQuery } from "@/lib/validation/sales";
import { AuthError, type StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { branch, commissionAgent, contact, sale, user } from "@/server/db/schema";
import { canSell, canViewAllSales } from "@/server/domain/sales";

/** D77: what the sales list says about a sale's payment. */
export type SalePaymentStatus = "paid" | "partial" | "due";

export type SaleListRow = {
  id: string;
  invoiceNo: string;
  businessDate: string;
  soldAt: string;
  branchName: string;
  customerId: string;
  customerName: string;
  customerMobile: string | null;
  paymentStatus: SalePaymentStatus;
  /** Methods used, in a fixed order, e.g. ["cash", "card"]; empty for an unpaid credit sale. */
  methods: string[];
  total: number;
  paid: number;
  due: number;
  items: number;
  soldByName: string;
  agentName: string | null;
  note: string | null;
  /** D84: never printed. */
  staffNote: string | null;
};

const customerName = sql<string>`case when ${contact.kind} = 'business' and coalesce(${contact.businessName}, '') <> '' then ${contact.businessName} else concat_ws(' ', ${contact.prefix}, ${contact.firstName}, ${contact.middleName}, ${contact.lastName}) end`;
const paidSql = sql<number>`coalesce((select sum(p.amount) from sale_payment p where p.sale_id = "sale"."id"), 0)`;
const dueSql = sql<number>`("sale"."total" - ${paidSql})`;
const itemsSql = sql<number>`coalesce((select sum(l.entered_quantity) from sale_line l where l.sale_id = "sale"."id"), 0)`;
const methodsSql = sql<
  string | null
>`(select string_agg(distinct p.method::text, ',') from sale_payment p where p.sale_id = "sale"."id")`;
const agentSql = sql<
  string | null
>`(select concat_ws(' ', a.prefix, a.first_name, a.last_name) from commission_agent a where a.id = "sale"."agent_id")`;

const METHOD_ORDER = ["cash", "card", "bkash", "nagad", "bank", "cheque", "other"];

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * D65 as a filter: those who see all sales see every sale at their locations, and everyone who
 * sells sees their own. Nobody else sees any.
 */
export function saleVisible(ctx: StaffContext): SQL {
  const parts: SQL[] = [];
  if (canViewAllSales(ctx) && ctx.branches.length) {
    parts.push(
      inArray(
        sale.branchId,
        ctx.branches.map((b) => b.id),
      ),
    );
  }
  if (canSell(ctx)) parts.push(eq(sale.soldBy, ctx.user.id));
  const scope = parts.length ? or(...parts)! : sql`false`;
  return and(eq(sale.organizationId, ctx.organization.id), scope)!;
}

const need = (ctx: StaffContext) => {
  if (!canSell(ctx) && !canViewAllSales(ctx)) {
    throw new AuthError(403, "FORBIDDEN", "You do not have permission to do that.");
  }
};

function paymentFilter(p: Exclude<SaleListQuery["payment"], "all">): SQL {
  switch (p) {
    case "paid":
      return sql`${paidSql} >= "sale"."total"`;
    case "due":
      return sql`${paidSql} = 0 and "sale"."total" > 0`;
    case "partial":
      return sql`${paidSql} > 0 and ${paidSql} < "sale"."total"`;
  }
}

/** D77: List POS / All sales, filtered, sorted and paged, with totals over every match. */
export async function listSales(ctx: StaffContext, q: SaleListQuery, opts: { all?: boolean } = {}) {
  need(ctx);
  const db = getDb();
  const where: SQL[] = [saleVisible(ctx)];
  if (q.branch) where.push(eq(sale.branchId, q.branch));
  if (q.customer) where.push(eq(sale.customerId, q.customer));
  if (q.seller) where.push(eq(sale.soldBy, q.seller));
  if (q.agent) where.push(eq(sale.agentId, q.agent));
  if (q.from) where.push(gte(sale.businessDate, q.from));
  if (q.to) where.push(lte(sale.businessDate, q.to));
  if (q.payment !== "all") where.push(paymentFilter(q.payment));
  if (q.q) {
    const like = `%${escapeLike(q.q)}%`;
    where.push(
      or(
        ilike(sale.invoiceNo, like),
        ilike(contact.businessName, like),
        ilike(contact.firstName, like),
        ilike(contact.lastName, like),
        ilike(contact.code, like),
        ilike(contact.mobile, like),
        ilike(sale.note, like),
        ilike(sale.staffNote, like),
      )!,
    );
  }
  const dir = q.dir === "desc" ? desc : asc;
  const sortCol = {
    date: sale.soldAt,
    invoice: sale.invoiceNo,
    customer: sql`lower(${customerName})`,
    location: sql`lower(${branch.name})`,
    total: sale.total,
    paid: paidSql,
    due: dueSql,
    items: itemsSql,
    seller: sql`lower(${user.name})`,
  }[q.sort];
  const base = db
    .select({
      id: sale.id,
      invoiceNo: sale.invoiceNo,
      businessDate: sale.businessDate,
      soldAt: sale.soldAt,
      branchName: branch.name,
      customerId: sale.customerId,
      customerName,
      customerMobile: contact.mobile,
      total: sale.total,
      paid: sql<string>`${paidSql}::text`,
      items: sql<string>`${itemsSql}::text`,
      methods: methodsSql,
      soldByName: user.name,
      agentName: agentSql,
      note: sale.note,
      staffNote: sale.staffNote,
    })
    .from(sale)
    .innerJoin(branch, eq(branch.id, sale.branchId))
    .innerJoin(contact, eq(contact.id, sale.customerId))
    .innerJoin(user, eq(user.id, sale.soldBy))
    .where(and(...where))
    .orderBy(dir(sortCol), dir(sale.soldAt), dir(sale.invoiceNo));
  const rows = opts.all
    ? await base.limit(20000)
    : await base.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const [sum] = await db
    .select({
      n: sql<string>`count(*)::text`,
      total: sql<string>`coalesce(sum("sale"."total"), 0)::text`,
      paid: sql<string>`coalesce(sum(${paidSql}), 0)::text`,
    })
    .from(sale)
    .innerJoin(contact, eq(contact.id, sale.customerId))
    .where(and(...where));
  const grandTotal = Number(sum?.total ?? 0);
  const paidTotal = Number(sum?.paid ?? 0);
  return {
    items: rows.map((r): SaleListRow => {
      const paid = Number(r.paid);
      const due = r.total - paid;
      return {
        ...r,
        soldAt: r.soldAt.toISOString(),
        paid,
        due,
        items: Number(r.items),
        methods: (r.methods ?? "")
          .split(",")
          .filter(Boolean)
          .sort((a, b) => METHOD_ORDER.indexOf(a) - METHOD_ORDER.indexOf(b)),
        paymentStatus: due <= 0 ? "paid" : paid > 0 ? "partial" : "due",
      };
    }),
    total: Number(sum?.n ?? 0),
    grandTotal,
    paidTotal,
    dueTotal: grandTotal - paidTotal,
    page: q.page,
    pageSize: q.pageSize,
  };
}

/** Filter choices: the caller's locations, and the customers, sellers and agents of the sales they see. */
export async function saleFilterOptions(ctx: StaffContext) {
  need(ctx);
  const db = getDb();
  const [customers, sellers, agents] = await Promise.all([
    db
      .selectDistinct({ id: contact.id, name: customerName })
      .from(sale)
      .innerJoin(contact, eq(contact.id, sale.customerId))
      .where(saleVisible(ctx))
      .orderBy(customerName)
      .limit(500),
    db
      .selectDistinct({ id: user.id, name: user.name })
      .from(sale)
      .innerJoin(user, eq(user.id, sale.soldBy))
      .where(saleVisible(ctx))
      .orderBy(user.name)
      .limit(500),
    db
      .select({
        id: commissionAgent.id,
        name: sql<string>`concat_ws(' ', ${commissionAgent.prefix}, ${commissionAgent.firstName}, ${commissionAgent.lastName})`,
      })
      .from(commissionAgent)
      .where(eq(commissionAgent.organizationId, ctx.organization.id))
      .orderBy(commissionAgent.firstName, commissionAgent.lastName)
      .limit(500),
  ]);
  return {
    branches: ctx.branches.map((b) => ({ id: b.id, name: b.name })),
    customers,
    sellers,
    agents,
  };
}
