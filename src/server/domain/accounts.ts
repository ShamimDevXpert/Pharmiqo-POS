import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { statement, type LedgerKind } from "@/lib/accounts";
import type { BalanceListQuery, LedgerQuery } from "@/lib/validation/accounts";
import type { StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { DomainError } from "@/server/domain/errors";
import { needAccounts } from "@/server/domain/opening-balances";
import { like } from "@/server/domain/records";

export type AccountSide = "customer" | "supplier";

/** The caller's branches as a SQL list; matches nothing when there are none. */
const branchList = (ctx: StaffContext): SQL =>
  ctx.branches.length
    ? sql`(${sql.join(
        ctx.branches.map((b) => sql`${b.id}::uuid`),
        sql`, `,
      )})`
    : sql`(null::uuid)`;

const NAME = sql.raw(
  `case when c.kind = 'business' and coalesce(c.business_name, '') <> '' then c.business_name else concat_ws(' ', c.prefix, c.first_name, c.middle_name, c.last_name) end`,
);

/**
 * Per contact: `due` (a customer owes us; we owe a supplier) and `credit` (a customer's advance;
 * what a supplier still has to give back for returns). A customer's account belongs to the whole
 * business, as at the POS; a supplier's is that of the caller's branches, as in the supplier list.
 */
function balances(ctx: StaffContext, side: AccountSide): SQL {
  const org = ctx.organization.id;
  if (side === "customer") {
    return sql`
      with moves as (
        select s.customer_id contact_id, s.total due, 0::bigint credit from sale s where s.organization_id = ${org}
        union all
        select s.customer_id, -p.amount, 0 from sale_payment p join sale s on s.id = p.sale_id where s.organization_id = ${org}
        union all
        select o.contact_id, o.amount, 0 from opening_balance o where o.organization_id = ${org} and o.side = 'customer_due'
        union all
        select o.contact_id, -p.amount, -p.amount from customer_payment_opening p join opening_balance o on o.id = p.opening_balance_id where o.organization_id = ${org}
        union all
        select cp.customer_id, 0, cp.amount from customer_payment cp where cp.organization_id = ${org}
        union all
        select cp.customer_id, 0, -p.amount from sale_payment p join customer_payment cp on cp.id = p.customer_payment_id where cp.organization_id = ${org}
        union all
        select r.customer_id, 0, -r.amount from advance_refund r where r.organization_id = ${org}
      )`;
  }
  const mine = branchList(ctx);
  return sql`
    with moves as (
      select p.supplier_id contact_id, p.total due, 0::bigint credit from purchase p
        where p.organization_id = ${org} and p.status = 'received' and p.branch_id in ${mine}
      union all
      select o.contact_id, o.amount, 0 from opening_balance o
        where o.organization_id = ${org} and o.side = 'supplier_due' and o.branch_id in ${mine}
      union all
      select sp.supplier_id, -sp.amount, 0 from supplier_payment sp
        where sp.organization_id = ${org} and sp.branch_id in ${mine}
      union all
      select r.supplier_id, 0, r.total from purchase_return r
        where r.organization_id = ${org} and r.branch_id in ${mine}
      union all
      select r.supplier_id, 0, -s.amount from purchase_return_settlement s join purchase_return r on r.id = s.return_id
        where r.organization_id = ${org} and r.branch_id in ${mine}
    )`;
}

export type BalanceRow = {
  id: string;
  code: string;
  name: string;
  mobile: string | null;
  isActive: boolean;
  due: number;
  credit: number;
  /** due − credit. */
  net: number;
};

/** Customers or suppliers with what is owed, filtered, sorted and paged; totals over every match. */
export async function listBalances(
  ctx: StaffContext,
  side: AccountSide,
  q: BalanceListQuery,
  opts: { all?: boolean; id?: string } = {},
) {
  needAccounts(ctx);
  const where: SQL[] = [
    sql`c.organization_id = ${ctx.organization.id}`,
    sql`c.type::text in (${side}, 'both')`,
    sql`not c.is_default`,
  ];
  if (opts.id) where.push(sql`c.id = ${opts.id}`);
  if (q.show === "open") where.push(sql`(coalesce(b.due, 0) <> 0 or coalesce(b.credit, 0) <> 0)`);
  if (q.show === "due") where.push(sql`coalesce(b.due, 0) > 0`);
  if (q.show === "credit") where.push(sql`coalesce(b.credit, 0) > 0`);
  if (q.q) {
    const text = like(q.q);
    where.push(sql`(${NAME} ilike ${text} or c.code ilike ${text} or c.mobile ilike ${text})`);
  }
  const by = {
    name: sql`lower(${NAME})`,
    code: sql`lower(c.code)`,
    due: sql`coalesce(b.due, 0)`,
    credit: sql`coalesce(b.credit, 0)`,
    net: sql`coalesce(b.due, 0) - coalesce(b.credit, 0)`,
  }[q.sort];
  const from = sql`
    from contact c
    left join (select contact_id, sum(due) due, sum(credit) credit from moves group by contact_id) b
      on b.contact_id = c.id
    where ${sql.join(where, sql` and `)}`;
  const page = opts.all
    ? sql`limit 20000`
    : sql`limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`;
  const db = getDb();
  const [rows, [sum]] = await Promise.all([
    db.execute<{
      id: string;
      code: string;
      name: string;
      mobile: string | null;
      is_active: boolean;
      due: string;
      credit: string;
    }>(sql`${balances(ctx, side)}
      select c.id, c.code, ${NAME} as name, c.mobile, c.is_active,
        coalesce(b.due, 0)::text due, coalesce(b.credit, 0)::text credit
      ${from} order by ${by} ${sql.raw(q.dir)}, lower(${NAME}), c.id ${page}`),
    db.execute<{ n: string; due: string; credit: string }>(sql`${balances(ctx, side)}
      select count(*)::text n, coalesce(sum(b.due), 0)::text due, coalesce(sum(b.credit), 0)::text credit ${from}`),
  ]);
  return {
    items: rows.map((r): BalanceRow => {
      const due = Number(r.due);
      const credit = Number(r.credit);
      return {
        id: r.id,
        code: r.code,
        name: r.name,
        mobile: r.mobile,
        isActive: r.is_active,
        due,
        credit,
        net: due - credit,
      };
    }),
    total: Number(sum?.n ?? 0),
    dueTotal: Number(sum?.due ?? 0),
    creditTotal: Number(sum?.credit ?? 0),
    page: q.page,
    pageSize: q.pageSize,
  };
}

/** What one contact owes or is owed, by the same rules as the lists. */
export async function contactBalance(ctx: StaffContext, side: AccountSide, id: string) {
  const q = { q: "", show: "all", page: 1, pageSize: 10, sort: "name", dir: "asc" } as const;
  const { items } = await listBalances(ctx, side, q, { id });
  return { due: items[0]?.due ?? 0, credit: items[0]?.credit ?? 0 };
}

export type AccountsOverview = Record<
  AccountSide,
  { due: number; dueCount: number; credit: number; creditCount: number; top: BalanceRow[] }
>;

/** The figures on the accounts page: totals, how many contacts, and the largest dues. */
export async function accountsOverview(ctx: StaffContext): Promise<AccountsOverview> {
  needAccounts(ctx);
  const one = async (side: AccountSide) => {
    const base = { q: "", page: 1, pageSize: 5, sort: "due", dir: "desc" } as const;
    const [due, credit] = await Promise.all([
      listBalances(ctx, side, { ...base, show: "due" }),
      listBalances(ctx, side, { ...base, show: "credit" }),
    ]);
    return {
      due: due.dueTotal,
      dueCount: due.total,
      credit: credit.creditTotal,
      creditCount: credit.total,
      top: due.items,
    };
  };
  const [customer, supplier] = await Promise.all([one("customer"), one("supplier")]);
  return { customer, supplier };
}

export type LedgerEntry = {
  date: string;
  kind: LedgerKind;
  refNo: string | null;
  /** The document the entry comes from, when it has a page of its own. */
  link: { to: "sale" | "sale_return" | "purchase" | "purchase_return"; id: string } | null;
  branchName: string | null;
  method: string | null;
  note: string | null;
  /** Poisha; positive adds to what is owed, negative takes from it. */
  amount: number;
  /** A supplier payment that has not been reversed (and is money, not a return credit). */
  paymentId: string | null;
};

type Raw = {
  date: string;
  kind: LedgerKind;
  ref_no: string | null;
  link_to: "sale" | "sale_return" | "purchase" | "purchase_return" | null;
  link_id: string | null;
  branch_id: string;
  branch_name: string;
  method: string | null;
  note: string | null;
  amount: string;
  payment_id: string | null;
};

function customerEntries(org: string, id: string): SQL {
  return sql`
    select o.balance_date::date d, o.created_at at, case when o.reverses_id is null then 'opening' else 'opening_reversal' end kind,
      o.ref_no, null link_to, null::uuid link_id, o.branch_id, null method, o.note, o.amount, null::uuid payment_id
      from opening_balance o where o.organization_id = ${org} and o.contact_id = ${id} and o.side = 'customer_due'
    union all
    select s.business_date, s.sold_at, 'sale', s.invoice_no, 'sale', s.id, s.branch_id, null, null, s.total, null
      from sale s where s.organization_id = ${org} and s.customer_id = ${id}
    union all
    select p.paid_on, p.created_at, 'sale_payment', s.invoice_no, 'sale', s.id, s.branch_id, p.method::text, p.reference, -p.amount, null
      from sale_payment p join sale s on s.id = p.sale_id
      where s.organization_id = ${org} and s.customer_id = ${id} and p.customer_payment_id is null and p.sale_return_id is null
    union all
    select cp.paid_on, cp.created_at, 'customer_payment', cp.ref_no, null, null, cp.branch_id, cp.method::text, coalesce(cp.note, cp.reference), -cp.amount, null
      from customer_payment cp where cp.organization_id = ${org} and cp.customer_id = ${id}
    union all
    select r.business_date, r.created_at, 'sale_return', r.ref_no, 'sale_return', r.id, r.branch_id, null, r.note, -r.total, null
      from sale_return r join sale s on s.id = r.sale_id where r.organization_id = ${org} and s.customer_id = ${id}
    union all
    select r.business_date, r.created_at, 'sale_refund', r.ref_no, 'sale_return', r.id, r.branch_id, r.refund_method::text, r.refund_reference, r.refund_amount, null
      from sale_return r join sale s on s.id = r.sale_id
      where r.organization_id = ${org} and s.customer_id = ${id} and r.refund_amount > 0
    union all
    select a.paid_on, a.created_at, 'advance_refund', a.ref_no, null, null, a.branch_id, a.method::text, coalesce(a.note, a.reference), a.amount, null
      from advance_refund a where a.organization_id = ${org} and a.customer_id = ${id}`;
}

function supplierEntries(org: string, id: string): SQL {
  return sql`
    select o.balance_date::date d, o.created_at at, case when o.reverses_id is null then 'opening' else 'opening_reversal' end kind,
      o.ref_no, null link_to, null::uuid link_id, o.branch_id, null method, o.note, o.amount, null::uuid payment_id
      from opening_balance o where o.organization_id = ${org} and o.contact_id = ${id} and o.side = 'supplier_due'
    union all
    select p.purchase_date, p.created_at, 'purchase', p.reference_no, 'purchase', p.id, p.branch_id, null, null, p.total, null
      from purchase p where p.organization_id = ${org} and p.supplier_id = ${id} and p.status = 'received'
    union all
    select sp.paid_on, sp.created_at, case when sp.reverses_id is null then 'supplier_payment' else 'supplier_reversal' end,
      coalesce(p.reference_no, o.ref_no), case when p.id is null then null else 'purchase' end, p.id, sp.branch_id, sp.method::text,
      coalesce(sp.note, sp.reference), -sp.amount,
      case when sp.reverses_id is null and not exists (select 1 from supplier_payment r where r.reverses_id = sp.id) then sp.id end
      from supplier_payment sp
      left join purchase p on p.id = sp.purchase_id
      left join opening_balance o on o.id = sp.opening_balance_id
      where sp.organization_id = ${org} and sp.supplier_id = ${id} and sp.method::text <> 'return_credit'
    union all
    select r.return_date, r.created_at, 'purchase_return', r.reference_no, 'purchase_return', r.id, r.branch_id, null, r.note, -r.total, null
      from purchase_return r where r.organization_id = ${org} and r.supplier_id = ${id}
    union all
    select s.paid_on, s.created_at, case when s.reverses_id is null then 'return_refund' else 'return_refund_reversal' end,
      r.reference_no, 'purchase_return', r.id, r.branch_id, s.method::text, coalesce(s.note, s.reference), s.amount, null
      from purchase_return_settlement s join purchase_return r on r.id = s.return_id
      where r.organization_id = ${org} and r.supplier_id = ${id} and s.method::text <> 'return_credit'`;
}

export type Ledger = {
  contact: {
    id: string;
    code: string;
    name: string;
    mobile: string | null;
    address: string | null;
  };
  /** The entries of the period, oldest first, each with the balance after it. */
  rows: (LedgerEntry & { balance: number })[];
  broughtForward: number;
  added: number;
  taken: number;
  closing: number;
  /** Only the caller's branches are counted (supplier accounts, when the business has others). */
  partial: boolean;
};

/**
 * D113: everything that changed what a customer owes us, or what we owe a supplier. The closing
 * balance of an open-ended ledger is the contact's due less the advance (or the refund a supplier
 * still owes). A customer's entries at locations the caller does not work in are one line, so the
 * balance is right and no other location's documents show.
 */
export async function contactLedger(
  ctx: StaffContext,
  side: AccountSide,
  id: string,
  q: Pick<LedgerQuery, "from" | "to">,
): Promise<Ledger> {
  needAccounts(ctx);
  const org = ctx.organization.id;
  const db = getDb();
  const [c] = await db.execute<{
    id: string;
    code: string;
    name: string;
    mobile: string | null;
    address: string | null;
  }>(sql`select c.id, c.code, ${NAME} as name, c.mobile, c.address from contact c
    where c.organization_id = ${org} and c.id = ${id} and c.type::text in (${side}, 'both') and not c.is_default`);
  if (!c) {
    throw new DomainError(
      404,
      "NOT_FOUND",
      side === "customer" ? "Customer not found." : "Supplier not found.",
    );
  }
  const raw = await db.execute<Raw>(sql`
    select e.d::text as date, e.kind, e.ref_no, e.link_to, e.link_id, e.branch_id, b.name branch_name,
      e.method, e.note, e.amount::text amount, e.payment_id
    from (${side === "customer" ? customerEntries(org, id) : supplierEntries(org, id)}) e
    join branch b on b.id = e.branch_id
    order by e.d, e.at, e.kind = 'sale_refund', e.amount desc, e.ref_no`);
  const mine = new Set(ctx.branches.map((b) => b.id));
  const entries: LedgerEntry[] = [];
  const elsewhere: { date: string; amount: number }[] = [];
  for (const r of raw) {
    const amount = Number(r.amount);
    if (!mine.has(r.branch_id)) {
      elsewhere.push({ date: r.date, amount });
      continue;
    }
    entries.push({
      date: r.date,
      kind: r.kind,
      refNo: r.ref_no,
      link: r.link_to && r.link_id ? { to: r.link_to, id: r.link_id } : null,
      branchName: r.branch_name,
      method: r.method,
      note: r.note,
      amount,
      paymentId: r.payment_id,
    });
  }
  const { broughtForward, rows, added, taken, closing } = statement(entries, q.from, q.to);
  const ledger: Ledger = {
    contact: { id: c.id, code: c.code, name: c.name, mobile: c.mobile, address: c.address },
    rows,
    broughtForward,
    added,
    taken,
    closing,
    partial: side === "supplier" && elsewhere.length > 0,
  };
  if (side === "customer" && elsewhere.length) {
    const other = statement(elsewhere, q.from, q.to);
    const before = other.broughtForward;
    const change = other.closing - before;
    ledger.broughtForward += before;
    ledger.rows = rows.map((r) => ({ ...r, balance: r.balance + before }));
    ledger.closing += other.closing;
    if (change !== 0) {
      if (change > 0) ledger.added += change;
      else ledger.taken -= change;
      ledger.rows.push({
        date: other.rows.at(-1)!.date,
        kind: "other_locations",
        refNo: null,
        link: null,
        branchName: null,
        method: null,
        note: null,
        amount: change,
        paymentId: null,
        balance: ledger.closing,
      });
    }
  }
  return ledger;
}
