import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { businessDate } from "@/lib/dates";
import { allocate } from "@/lib/money";
import type { PaymentMethod } from "@/lib/payments";
import { lineNets, saleReturnReference, saleReturnValue, settleReturn } from "@/lib/sale-returns";
import type { SaleReturnInput } from "@/lib/validation/sales";
import { AuthError, type StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import {
  auditEvent,
  batch,
  cashRegister,
  documentSequence,
  sale,
  saleAllocation,
  saleLine,
  salePayment,
  saleReturn,
  saleReturnLine,
  stockHold,
} from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";
import { saleVisible } from "@/server/domain/sales-list";
import { idempotent, type Tx } from "@/server/domain/stock";

/** D94: taking goods back needs the permission and one's own open register (for any refund). */
export const canReturnSales = (ctx: StaffContext) =>
  ctx.permissions.has("sales.return") && ctx.permissions.has("pos.sell");

const forbidden = (code = "FORBIDDEN", message = "You do not have permission to do that.") =>
  new AuthError(403, code, message);
const notFound = () => new DomainError(404, "NOT_FOUND", "Sale not found.");

async function nextRef(tx: Tx, org: string, today: string): Promise<string> {
  const year = Number(today.slice(0, 4));
  const [r] = await tx
    .insert(documentSequence)
    .values({ organizationId: org, kind: "sale_return", year, lastNumber: 1 })
    .onConflictDoUpdate({
      target: [documentSequence.organizationId, documentSequence.kind, documentSequence.year],
      set: { lastNumber: sql`${documentSequence.lastNumber} + 1` },
    })
    .returning({ n: documentSequence.lastNumber });
  return saleReturnReference(year, r!.n);
}

/** One sold lot of one sale line, with what has come back already. */
export type ReturnableLot = {
  saleLineId: string;
  lineNo: number;
  productName: string;
  unitName: string;
  batchId: string;
  lotNumber: string | null;
  expiryDate: string | null;
  /** Stock units this lot sold on the line, and how many came back before. */
  sold: number;
  returned: number;
};

export type ReturnForm = {
  sale: {
    id: string;
    invoiceNo: string;
    businessDate: string;
    branchId: string;
    customerName: string;
    total: number;
    paid: number;
    due: number;
    returnedTotal: number;
  };
  /** Per line: what it cost the customer in all (D95) and the units it sold, for the estimate. */
  lines: {
    saleLineId: string;
    productId: string;
    net: number;
    quantity: number;
    returned: number;
  }[];
  lots: ReturnableLot[];
};

type Loaded = ReturnForm & { organizationId: string };

async function load(
  tx: Tx | ReturnType<typeof getDb>,
  ctx: StaffContext,
  saleId: string,
  lock: boolean,
) {
  const org = ctx.organization.id;
  const q = tx
    .select({
      id: sale.id,
      invoiceNo: sale.invoiceNo,
      businessDate: sale.businessDate,
      branchId: sale.branchId,
      total: sale.total,
      discountAmount: sale.discountAmount,
      taxAmount: sale.taxAmount,
      roundOff: sale.roundOff,
      customerName: sql<string>`(select case when c.kind = 'business' and coalesce(c.business_name, '') <> '' then c.business_name else concat_ws(' ', c.prefix, c.first_name, c.middle_name, c.last_name) end from contact c where c.id = "sale"."customer_id")`,
    })
    .from(sale)
    .where(and(eq(sale.organizationId, org), eq(sale.id, saleId), saleVisible(ctx)));
  const [s] = lock ? await q.for("update", { of: sale }) : await q;
  if (!s) throw notFound();
  const [lines, allocations, returnedRows, [money]] = await Promise.all([
    tx
      .select({
        id: saleLine.id,
        lineNo: saleLine.lineNo,
        productName: saleLine.productName,
        lineTotal: saleLine.lineTotal,
        quantity: saleLine.quantity,
        productId: saleLine.productId,
        unitName: sql<string>`(select u.name from unit u join product p on p.unit_id = u.id where p.id = ${saleLine.productId})`,
      })
      .from(saleLine)
      .where(eq(saleLine.saleId, saleId))
      .orderBy(asc(saleLine.lineNo)),
    tx
      .select({
        saleLineId: saleAllocation.saleLineId,
        batchId: saleAllocation.batchId,
        lotNumber: batch.lotNumber,
        expiryDate: batch.expiryDate,
        quantity: sql<number>`sum(${saleAllocation.quantity})::int`.mapWith(Number),
      })
      .from(saleAllocation)
      .innerJoin(batch, eq(batch.id, saleAllocation.batchId))
      .where(eq(saleAllocation.saleId, saleId))
      .groupBy(
        saleAllocation.saleLineId,
        saleAllocation.batchId,
        batch.lotNumber,
        batch.expiryDate,
      ),
    tx
      .select({
        saleLineId: saleReturnLine.saleLineId,
        batchId: saleReturnLine.batchId,
        quantity: sql<number>`sum(${saleReturnLine.quantity})::int`.mapWith(Number),
        amount: sql<number>`sum(${saleReturnLine.amount})::bigint`.mapWith(Number),
      })
      .from(saleReturnLine)
      .where(eq(saleReturnLine.saleId, saleId))
      .groupBy(saleReturnLine.saleLineId, saleReturnLine.batchId),
    tx
      .select({
        paid: sql<number>`coalesce(sum(${salePayment.amount}), 0)::bigint`.mapWith(Number),
      })
      .from(salePayment)
      .where(eq(salePayment.saleId, saleId)),
  ]);
  const nets = lineNets(
    lines.map((l) => l.lineTotal),
    s.discountAmount,
    s.taxAmount + s.roundOff,
  );
  const back = (lineId: string, batchId?: string) =>
    returnedRows
      .filter((r) => r.saleLineId === lineId && (batchId === undefined || r.batchId === batchId))
      .reduce((a, r) => a + r.quantity, 0);
  const lineNo = new Map(lines.map((l) => [l.id, l]));
  const paid = money?.paid ?? 0;
  const form: Loaded = {
    organizationId: org,
    sale: {
      id: s.id,
      invoiceNo: s.invoiceNo,
      businessDate: s.businessDate,
      branchId: s.branchId,
      customerName: s.customerName,
      total: s.total,
      paid,
      due: s.total - paid,
      returnedTotal: returnedRows.reduce((a, r) => a + r.amount, 0),
    },
    lines: lines.map((l, i) => ({
      saleLineId: l.id,
      productId: l.productId,
      net: nets[i]!,
      quantity: l.quantity,
      returned: back(l.id),
    })),
    lots: allocations
      .map((a) => ({
        saleLineId: a.saleLineId,
        lineNo: lineNo.get(a.saleLineId)!.lineNo,
        productName: lineNo.get(a.saleLineId)!.productName,
        unitName: lineNo.get(a.saleLineId)!.unitName,
        batchId: a.batchId,
        lotNumber: a.lotNumber,
        expiryDate: a.expiryDate,
        sold: a.quantity,
        returned: back(a.saleLineId, a.batchId),
      }))
      .sort(
        (a, b) => a.lineNo - b.lineNo || (a.expiryDate ?? "9").localeCompare(b.expiryDate ?? "9"),
      ),
  };
  return form;
}

/** What may be returned from a sale the caller may open (D94). */
export async function saleReturnForm(ctx: StaffContext, saleId: string): Promise<ReturnForm> {
  if (!canReturnSales(ctx)) throw forbidden();
  const { organizationId: _org, ...form } = await load(getDb(), ctx, saleId, false);
  void _org;
  return form;
}

export type SaleReturnResult = {
  id: string;
  refNo: string;
  saleId: string;
  invoiceNo: string;
  total: number;
  creditAmount: number;
  refundAmount: number;
  refundMethod: PaymentMethod | null;
};

/**
 * D94-D97: take goods back from one sale in the caller's open register at the sale's location.
 * One transaction: the sale row is locked so two returns of the same units are taken one after
 * the other; the database checks again at commit that no lot comes back beyond what it sold.
 */
export async function postSaleReturn(
  ctx: StaffContext,
  saleId: string,
  input: SaleReturnInput,
  key: string,
): Promise<{ result: SaleReturnResult; replayed: boolean }> {
  if (!canReturnSales(ctx)) throw forbidden();
  const org = ctx.organization.id;
  return getDb().transaction((tx) =>
    idempotent(tx, ctx, "sale_return", key, { saleId, ...input }, async () => {
      const [register] = await tx
        .select({ id: cashRegister.id, branchId: cashRegister.branchId })
        .from(cashRegister)
        .where(
          and(
            eq(cashRegister.organizationId, org),
            eq(cashRegister.openedBy, ctx.user.id),
            eq(cashRegister.status, "open"),
          ),
        )
        .for("share");
      if (!register) {
        throw new DomainError(
          409,
          "REGISTER_REQUIRED",
          "Open your cash register before taking goods back.",
        );
      }
      if (!ctx.branches.some((b) => b.id === register.branchId)) {
        throw forbidden(
          "BRANCH_ACCESS",
          "You no longer work at the business location of your open register. Ask a manager to close it.",
        );
      }
      const form = await load(tx, ctx, saleId, true);
      if (form.sale.branchId !== register.branchId) {
        throw new DomainError(
          409,
          "RETURN_OTHER_BRANCH",
          `${form.sale.invoiceNo} was sold at another business location. Take it back there.`,
        );
      }

      // Each entered lot must be one the line sold, and not beyond what is left of it.
      const issues: { path: string; message: string }[] = [];
      input.lines.forEach((l, i) => {
        const lot = form.lots.find((x) => x.saleLineId === l.saleLineId && x.batchId === l.batchId);
        if (!lot) {
          issues.push({
            path: `lines.${i}.batchId`,
            message: "This lot was not sold on this sale",
          });
          return;
        }
        const left = lot.sold - lot.returned;
        if (l.quantity > left) {
          issues.push({
            path: `lines.${i}.quantity`,
            message:
              left === 0
                ? `${lot.productName} (${lot.lotNumber ?? "no lot number"}) has already been returned`
                : `Only ${left} ${lot.unitName} of ${lot.productName} (${lot.lotNumber ?? "no lot number"}) can still be returned`,
          });
        }
      });
      if (issues.some((x) => x.path.endsWith("batchId"))) {
        throw new DomainError(422, "VALIDATION", "Some fields are invalid.", issues);
      }
      if (issues.length) {
        throw new DomainError(409, "RETURN_TOO_MANY", "More is returned than was sold.", issues);
      }

      // D95: value per sale line over all its lots, then shared out over the lots by units.
      const amounts = new Map<number, number>();
      for (const line of form.lines) {
        const idx = input.lines
          .map((l, i) => ({ l, i }))
          .filter((x) => x.l.saleLineId === line.saleLineId);
        if (!idx.length) continue;
        const units = idx.reduce((a, x) => a + x.l.quantity, 0);
        const value = saleReturnValue(line.net, line.quantity, line.returned, units);
        const parts = allocate(
          value,
          idx.map((x) => x.l.quantity),
        );
        idx.forEach((x, k) => amounts.set(x.i, parts[k]!));
      }
      const total = [...amounts.values()].reduce((a, b) => a + b, 0);
      if (total <= 0) {
        throw new DomainError(422, "VALIDATION", "Some fields are invalid.", [
          {
            path: "lines",
            message: "These units were sold for nothing; there is nothing to give back",
          },
        ]);
      }
      const { credit, refund } = settleReturn(total, form.sale.due);

      const today = businessDate(new Date());
      const refNo = await nextRef(tx, org, today);
      const [header] = await tx
        .insert(saleReturn)
        .values({
          organizationId: org,
          saleId,
          branchId: form.sale.branchId,
          registerId: register.id,
          refNo,
          businessDate: today,
          total,
          creditAmount: credit,
          refundAmount: refund,
          refundMethod: refund > 0 ? input.refundMethod : null,
          refundReference: refund > 0 ? input.refundReference : null,
          note: input.note,
          createdBy: ctx.user.id,
        })
        .returning({ id: saleReturn.id });
      if (!header) throw new Error("Sale return insert failed");
      const productOf = new Map(form.lines.map((l) => [l.saleLineId, l.productId]));
      await tx.insert(saleReturnLine).values(
        input.lines.map((l, i) => ({
          organizationId: org,
          saleReturnId: header.id,
          saleId,
          saleLineId: l.saleLineId,
          productId: productOf.get(l.saleLineId)!,
          batchId: l.batchId,
          quantity: l.quantity,
          amount: amounts.get(i)!,
        })),
      );
      // D97: the goods are held in quarantine at the sale's location, one row per lot.
      const held = new Map<string, { productId: string; quantity: number }>();
      for (const l of input.lines) {
        const h = held.get(l.batchId);
        if (h) h.quantity += l.quantity;
        else held.set(l.batchId, { productId: productOf.get(l.saleLineId)!, quantity: l.quantity });
      }
      await tx.insert(stockHold).values(
        [...held].map(([batchId, h]) => ({
          organizationId: org,
          branchId: form.sale.branchId,
          productId: h.productId,
          batchId,
          type: "sale_return" as const,
          quantity: h.quantity,
          saleReturnId: header.id,
          businessDate: today,
          note: refNo,
          actorUserId: ctx.user.id,
        })),
      );
      if (credit > 0) {
        await tx.insert(salePayment).values({
          organizationId: org,
          saleId,
          registerId: register.id,
          method: "return_credit",
          amount: credit,
          paidOn: today,
          saleReturnId: header.id,
          createdBy: ctx.user.id,
        });
      }
      await tx.insert(auditEvent).values({
        organizationId: org,
        branchId: form.sale.branchId,
        actorUserId: ctx.user.id,
        action: "sale.returned",
        entityType: "sale_return",
        entityId: header.id,
        data: {
          refNo,
          saleId,
          invoiceNo: form.sale.invoiceNo,
          registerId: register.id,
          total,
          credit,
          refund,
          refundMethod: refund > 0 ? input.refundMethod : null,
          lines: input.lines.map((l, i) => ({ ...l, amount: amounts.get(i)! })),
        },
      });
      return {
        id: header.id,
        refNo,
        saleId,
        invoiceNo: form.sale.invoiceNo,
        total,
        creditAmount: credit,
        refundAmount: refund,
        refundMethod: refund > 0 ? input.refundMethod : null,
      };
    }),
  );
}

export type SaleReturnView = SaleReturnResult & {
  businessDate: string;
  createdAt: string;
  createdByName: string;
  branchName: string;
  customerName: string;
  refundReference: string | null;
  note: string | null;
  lines: {
    productName: string;
    lotNumber: string | null;
    expiryDate: string | null;
    quantity: number;
    unitName: string;
    amount: number;
  }[];
};

/** A sale return, for whoever may open its sale (D81 rules of the sale). */
export async function getSaleReturn(ctx: StaffContext, id: string): Promise<SaleReturnView> {
  const db = getDb();
  const org = ctx.organization.id;
  const [r] = await db
    .select({
      id: saleReturn.id,
      refNo: saleReturn.refNo,
      saleId: saleReturn.saleId,
      invoiceNo: sale.invoiceNo,
      total: saleReturn.total,
      creditAmount: saleReturn.creditAmount,
      refundAmount: saleReturn.refundAmount,
      refundMethod: saleReturn.refundMethod,
      refundReference: saleReturn.refundReference,
      note: saleReturn.note,
      businessDate: saleReturn.businessDate,
      createdAt: saleReturn.createdAt,
      createdByName: sql<string>`(select u.name from "user" u where u.id = ${saleReturn.createdBy})`,
      branchName: sql<string>`(select b.name from branch b where b.id = ${saleReturn.branchId})`,
      customerName: sql<string>`(select case when c.kind = 'business' and coalesce(c.business_name, '') <> '' then c.business_name else concat_ws(' ', c.prefix, c.first_name, c.middle_name, c.last_name) end from contact c where c.id = "sale"."customer_id")`,
    })
    .from(saleReturn)
    .innerJoin(sale, eq(sale.id, saleReturn.saleId))
    .where(and(eq(saleReturn.organizationId, org), eq(saleReturn.id, id), saleVisible(ctx)));
  if (!r) throw new DomainError(404, "NOT_FOUND", "Sale return not found.");
  const lines = await db
    .select({
      productName: saleLine.productName,
      lotNumber: batch.lotNumber,
      expiryDate: batch.expiryDate,
      quantity: saleReturnLine.quantity,
      unitName: sql<string>`(select u.name from unit u join product p on p.unit_id = u.id where p.id = ${saleReturnLine.productId})`,
      amount: saleReturnLine.amount,
    })
    .from(saleReturnLine)
    .innerJoin(saleLine, eq(saleLine.id, saleReturnLine.saleLineId))
    .innerJoin(batch, eq(batch.id, saleReturnLine.batchId))
    .where(eq(saleReturnLine.saleReturnId, id))
    .orderBy(asc(saleLine.lineNo), asc(saleReturnLine.id));
  return {
    ...r,
    refundMethod: r.refundMethod as PaymentMethod | null,
    createdAt: r.createdAt.toISOString(),
    lines,
  };
}
