import "server-only";
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { openingBalanceReference, type OpeningSide } from "@/lib/accounts";
import { businessDate } from "@/lib/dates";
import type { OpeningBalanceInput, OpeningListQuery } from "@/lib/validation/accounts";
import { AuthError, type StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { branch, contact, openingBalance, user } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";
import { audit, invalid, like, nextNumber } from "@/server/domain/records";
import { idempotent } from "@/server/domain/stock";

export const canViewAccounts = (ctx: StaffContext) => ctx.permissions.has("accounts.view");
export const canManageAccounts = (ctx: StaffContext) => ctx.permissions.has("accounts.manage");

export function needAccounts(ctx: StaffContext, manage = false) {
  if (!(manage ? canManageAccounts(ctx) : canViewAccounts(ctx))) {
    throw new AuthError(403, "FORBIDDEN", "You do not have permission to do that.");
  }
}

/** The name a contact goes by, for a query that has the contact table under its own name. */
export const contactName = sql<string>`case when ${contact.kind} = 'business' and coalesce(${contact.businessName}, '') <> '' then ${contact.businessName} else concat_ws(' ', ${contact.prefix}, ${contact.firstName}, ${contact.middleName}, ${contact.lastName}) end`;

const reversedSql = sql<boolean>`exists(select 1 from opening_balance r where r.reverses_id = "opening_balance"."id")`;
const paidSql =
  sql<number>`(coalesce((select sum(p.amount) from customer_payment_opening p where p.opening_balance_id = "opening_balance"."id"), 0) + coalesce((select sum(p.amount) from supplier_payment p where p.opening_balance_id = "opening_balance"."id"), 0))::bigint`.mapWith(
    Number,
  );
const dueSql =
  sql<number>`(case when ${reversedSql} then 0 else "opening_balance"."amount" - ${paidSql} end)::bigint`.mapWith(
    Number,
  );

export type OpeningBalanceResult = { id: string; refNo: string; amount: number };

/**
 * D110: enter what a customer owed (or was owed to a supplier) before Pharmiqo was used. The
 * contact row is locked, so there is never more than one standing balance per side and location;
 * the database checks the same at commit.
 */
export async function createOpeningBalance(
  ctx: StaffContext,
  input: OpeningBalanceInput,
  key: string,
): Promise<{ result: OpeningBalanceResult; replayed: boolean }> {
  needAccounts(ctx, true);
  const org = ctx.organization.id;
  if (!ctx.branches.some((b) => b.id === input.branchId)) {
    throw invalid("branchId", "Choose a business location you work in");
  }
  const today = businessDate(new Date());
  if (input.balanceDate > today) {
    throw invalid("balanceDate", "The date cannot be in the future");
  }
  return getDb().transaction((tx) =>
    idempotent(tx, ctx, "opening-balance", key, input, async () => {
      const [c] = await tx
        .select({ id: contact.id, type: contact.type, isDefault: contact.isDefault })
        .from(contact)
        .where(and(eq(contact.id, input.contactId), eq(contact.organizationId, org)))
        .for("update");
      const customer = input.side === "customer_due";
      if (!c || c.type === (customer ? "supplier" : "customer")) {
        throw invalid("contactId", customer ? "Choose a customer" : "Choose a supplier");
      }
      if (c.isDefault) {
        throw invalid("contactId", "The Walk-in Customer has no account. Choose a named customer.");
      }
      const [standing] = await tx
        .select({ refNo: openingBalance.refNo })
        .from(openingBalance)
        .where(
          and(
            eq(openingBalance.contactId, c.id),
            eq(openingBalance.side, input.side),
            eq(openingBalance.branchId, input.branchId),
            isNull(openingBalance.reversesId),
            sql`not ${reversedSql}`,
          ),
        );
      if (standing) {
        throw new DomainError(
          409,
          "OPENING_EXISTS",
          `This contact already has an opening balance at this location (${standing.refNo}). Reverse it to enter another.`,
        );
      }
      const year = Number(today.slice(0, 4));
      const refNo = openingBalanceReference(
        year,
        await nextNumber(tx, org, "opening_balance", year),
      );
      const [row] = await tx
        .insert(openingBalance)
        .values({
          organizationId: org,
          branchId: input.branchId,
          contactId: c.id,
          side: input.side,
          refNo,
          amount: input.amount,
          balanceDate: input.balanceDate,
          note: input.note,
          createdBy: ctx.user.id,
        })
        .returning({ id: openingBalance.id });
      await audit(
        tx,
        ctx,
        "opening_balance.added",
        "opening_balance",
        row!.id,
        {
          refNo,
          contactId: c.id,
          side: input.side,
          amount: input.amount,
          balanceDate: input.balanceDate,
        },
        input.branchId,
      );
      return { id: row!.id, refNo, amount: input.amount };
    }),
  );
}

/** D110: undo an opening balance with its opposite, while nothing is paid on it. */
export async function reverseOpeningBalance(
  ctx: StaffContext,
  id: string,
  reason: string,
): Promise<OpeningBalanceResult> {
  needAccounts(ctx, true);
  const org = ctx.organization.id;
  return getDb().transaction(async (tx) => {
    const mine = and(eq(openingBalance.id, id), eq(openingBalance.organizationId, org));
    const [seen] = await tx
      .select({ contactId: openingBalance.contactId })
      .from(openingBalance)
      .where(mine);
    // The contact row takes customer payments in turn, the balance row supplier payments.
    if (seen) {
      await tx
        .select({ id: contact.id })
        .from(contact)
        .where(eq(contact.id, seen.contactId))
        .for("update");
    }
    const [o] = await tx.select().from(openingBalance).where(mine).for("update");
    if (!o || !ctx.branches.some((b) => b.id === o.branchId)) {
      throw new DomainError(404, "NOT_FOUND", "Opening balance not found.");
    }
    const [now] = await tx
      .select({ reversed: reversedSql, paid: paidSql })
      .from(openingBalance)
      .where(eq(openingBalance.id, id));
    if (o.reversesId || now!.reversed) {
      throw new DomainError(
        409,
        "ALREADY_REVERSED",
        "This opening balance has already been reversed.",
      );
    }
    if (now!.paid > 0) {
      throw new DomainError(
        409,
        "OPENING_PAID",
        "Something has been paid on this opening balance, so it cannot be reversed.",
      );
    }
    const today = businessDate(new Date());
    const year = Number(today.slice(0, 4));
    const refNo = openingBalanceReference(year, await nextNumber(tx, org, "opening_balance", year));
    const [row] = await tx
      .insert(openingBalance)
      .values({
        organizationId: org,
        branchId: o.branchId,
        contactId: o.contactId,
        side: o.side,
        refNo,
        amount: -o.amount,
        balanceDate: today,
        note: reason,
        reversesId: o.id,
        createdBy: ctx.user.id,
      })
      .returning({ id: openingBalance.id });
    await audit(
      tx,
      ctx,
      "opening_balance.reversed",
      "opening_balance",
      o.id,
      { refNo: o.refNo, reversalRefNo: refNo, amount: o.amount, reason },
      o.branchId,
    );
    return { id: row!.id, refNo, amount: -o.amount };
  });
}

export type OpeningBalanceRow = {
  id: string;
  refNo: string;
  side: OpeningSide;
  contactId: string;
  contactName: string;
  contactCode: string;
  branchName: string;
  balanceDate: string;
  amount: number;
  paid: number;
  due: number;
  reversed: boolean;
  note: string | null;
  addedBy: string;
};

/** Opening balances at the caller's branches; a reversal shows as the state of its original. */
export async function listOpeningBalances(
  ctx: StaffContext,
  q: OpeningListQuery,
  opts: { all?: boolean } = {},
) {
  needAccounts(ctx);
  const ids = ctx.branches.map((b) => b.id).filter((id) => !q.branch || id === q.branch);
  const where: SQL[] = [
    eq(openingBalance.organizationId, ctx.organization.id),
    isNull(openingBalance.reversesId),
    ids.length ? inArray(openingBalance.branchId, ids) : sql`false`,
  ];
  if (q.side !== "all") where.push(eq(openingBalance.side, q.side));
  if (q.status === "reversed") where.push(sql`${reversedSql}`);
  if (q.status === "unpaid") where.push(sql`${dueSql} > 0`);
  if (q.status === "paid") where.push(sql`${dueSql} = 0 and not ${reversedSql}`);
  if (q.q) {
    const text = like(q.q);
    where.push(
      or(
        ilike(openingBalance.refNo, text),
        sql`${contactName} ilike ${text}`,
        ilike(contact.code, text),
        ilike(contact.mobile, text),
        ilike(openingBalance.note, text),
      )!,
    );
  }
  const dir = q.dir === "desc" ? desc : asc;
  const by = {
    date: openingBalance.balanceDate,
    reference: openingBalance.refNo,
    contact: sql`lower(${contactName})`,
    location: sql`lower(${branch.name})`,
    amount: openingBalance.amount,
    due: dueSql,
  }[q.sort];
  const db = getDb();
  const rows = db
    .select({
      id: openingBalance.id,
      refNo: openingBalance.refNo,
      side: openingBalance.side,
      contactId: contact.id,
      contactName,
      contactCode: contact.code,
      branchName: branch.name,
      balanceDate: openingBalance.balanceDate,
      amount: openingBalance.amount,
      paid: paidSql,
      due: dueSql,
      reversed: reversedSql,
      note: openingBalance.note,
      addedBy: user.name,
    })
    .from(openingBalance)
    .innerJoin(contact, eq(contact.id, openingBalance.contactId))
    .innerJoin(branch, eq(branch.id, openingBalance.branchId))
    .innerJoin(user, eq(user.id, openingBalance.createdBy))
    .where(and(...where))
    .orderBy(dir(by), desc(openingBalance.createdAt), asc(openingBalance.id));
  const [items, [sum]] = await Promise.all([
    opts.all ? rows.limit(20000) : rows.limit(q.pageSize).offset((q.page - 1) * q.pageSize),
    db
      .select({ n: sql<string>`count(*)::text` })
      .from(openingBalance)
      .innerJoin(contact, eq(contact.id, openingBalance.contactId))
      .where(and(...where)),
  ]);
  return {
    items: items as OpeningBalanceRow[],
    total: Number(sum?.n ?? 0),
    page: q.page,
    pageSize: q.pageSize,
  };
}

/** Customers and suppliers that can have an opening balance, for the form's picker. */
export async function openingContacts(ctx: StaffContext) {
  needAccounts(ctx, true);
  return getDb()
    .select({ id: contact.id, type: contact.type, name: contactName, code: contact.code })
    .from(contact)
    .where(
      and(
        eq(contact.organizationId, ctx.organization.id),
        eq(contact.isActive, true),
        eq(contact.isDefault, false),
      ),
    )
    .orderBy(sql`lower(${contactName})`)
    .limit(5000);
}
