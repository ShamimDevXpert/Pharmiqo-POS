import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { businessDate } from "@/lib/dates";
import { allocateOldestFirst } from "@/lib/customer-payments";
import { formatTaka } from "@/lib/money";
import type { PaymentMethod } from "@/lib/payments";
import { customerPaymentReference } from "@/lib/sales";
import type { CustomerPaymentInput } from "@/lib/validation/sales";
import { AuthError, type StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import {
  auditEvent,
  contact,
  customerPayment,
  customerPaymentOpening,
  openingBalance,
  sale,
  salePayment,
} from "@/server/db/schema";
import { contactAdvanceSql, contactDueSql } from "@/server/domain/advance";
import { DomainError } from "@/server/domain/errors";
import { saleVisible } from "@/server/domain/sales-list";
import { nextNumber } from "@/server/domain/records";
import { holdOwnRegister } from "@/server/domain/registers";
import { idempotent, type Tx } from "@/server/domain/stock";

/** D89: money is received at one's own open register, like a sale. */
export const canReceivePayments = (ctx: StaffContext) => ctx.permissions.has("pos.sell");

const forbidden = (code = "FORBIDDEN", message = "You do not have permission to do that.") =>
  new AuthError(403, code, message);
const invalid = (path: string, message: string) =>
  new DomainError(422, "VALIDATION", "Some fields are invalid.", [{ path, message }]);

/** Sale total less all its payments; the outer id is written with its table. */
const saleDueSql = sql<number>`(${sale.total} - coalesce((select sum(p.amount) from sale_payment p where p.sale_id = "sale"."id"), 0))::bigint`;

/** Unpaid opening balances of a customer, oldest first. The caller holds the customer row locked. */
async function openCustomerOpenings(tx: Tx, customerId: string) {
  const open = sql<number>`(${openingBalance.amount} + coalesce((select sum(r.amount) from opening_balance r where r.reverses_id = "opening_balance"."id"), 0) - coalesce((select sum(p.amount) from customer_payment_opening p where p.opening_balance_id = "opening_balance"."id"), 0))::bigint`;
  return tx
    .select({
      id: openingBalance.id,
      refNo: openingBalance.refNo,
      open: open.mapWith(Number),
    })
    .from(openingBalance)
    .where(
      and(
        eq(openingBalance.contactId, customerId),
        eq(openingBalance.side, "customer_due"),
        isNull(openingBalance.reversesId),
        sql`${open} > 0`,
      ),
    )
    .orderBy(asc(openingBalance.balanceDate), asc(openingBalance.createdAt));
}

export type CustomerPaymentResult = {
  id: string;
  refNo: string;
  amount: number;
  method: PaymentMethod;
  /** The sales it paid, oldest first (D86). */
  paid: { saleId: string; invoiceNo: string; amount: number }[];
  /** The opening balances it paid (D110); they come before the sales. */
  paidOpening: { id: string; refNo: string; amount: number }[];
  /** What it did not pay on dues: added to the advance balance. */
  toAdvance: number;
  /** The customer's figures after it. */
  due: number;
  advance: number;
};

/**
 * D85/D86: receive money from a named customer in the caller's open register. With `saleId` it pays
 * that sale only (up to its due); otherwise it pays the customer's due sales oldest first and the
 * rest becomes advance balance. One transaction; the customer row is locked so that two payments
 * (or a payment and a sale spending the advance) are taken one after the other.
 */
export async function receiveCustomerPayment(
  ctx: StaffContext,
  input: CustomerPaymentInput,
  key: string,
): Promise<{ result: CustomerPaymentResult; replayed: boolean }> {
  if (!canReceivePayments(ctx)) throw forbidden();
  const org = ctx.organization.id;
  return getDb().transaction((tx) =>
    idempotent(tx, ctx, "customer_payment", key, input, async () => {
      // The register is held against closing until this payment is committed (D64).
      const register = await holdOwnRegister(tx, ctx, { before: "receiving a payment" });

      const [customer] = await tx
        .select({ id: contact.id, type: contact.type, isDefault: contact.isDefault })
        .from(contact)
        .where(and(eq(contact.organizationId, org), eq(contact.id, input.customerId)))
        .for("update");
      if (!customer || customer.type === "supplier") {
        throw invalid("customerId", "Choose a customer of this business");
      }
      if (customer.isDefault) {
        throw invalid(
          "customerId",
          "The Walk-in Customer has no account. Choose a named customer.",
        );
      }

      // What to pay: one sale, or every due sale oldest first.
      let open: { id: string; invoiceNo: string; open: number }[];
      let openings: { id: string; refNo: string; open: number }[] = [];
      if (input.saleId) {
        const [one] = await tx
          .select({
            id: sale.id,
            invoiceNo: sale.invoiceNo,
            customerId: sale.customerId,
            open: saleDueSql.mapWith(Number),
          })
          .from(sale)
          .where(and(eq(sale.id, input.saleId), saleVisible(ctx)));
        if (!one) throw new DomainError(404, "NOT_FOUND", "Sale not found.");
        if (one.customerId !== customer.id) {
          throw invalid("saleId", "This sale belongs to another customer");
        }
        if (one.open <= 0) {
          throw new DomainError(409, "SALE_PAID", `${one.invoiceNo} is already paid.`);
        }
        if (input.amount > one.open) {
          throw invalid("amount", `Only ${formatTaka(one.open)} is due on ${one.invoiceNo}`);
        }
        open = [one];
      } else {
        openings = await openCustomerOpenings(tx, customer.id);
        open = await tx
          .select({ id: sale.id, invoiceNo: sale.invoiceNo, open: saleDueSql.mapWith(Number) })
          .from(sale)
          .where(
            and(
              eq(sale.organizationId, org),
              eq(sale.customerId, customer.id),
              sql`${saleDueSql} > 0`,
            ),
          )
          .orderBy(asc(sale.businessDate), asc(sale.soldAt), asc(sale.invoiceNo));
      }
      // D110: what was owed before Pharmiqo comes first, then the sales.
      const first = allocateOldestFirst(openings, input.amount);
      const { parts, rest } = allocateOldestFirst(open, first.rest);

      const today = businessDate(new Date());
      const refNo = customerPaymentReference(
        Number(today.slice(0, 4)),
        await nextNumber(tx, org, "customer_payment", Number(today.slice(0, 4))),
      );
      const [receipt] = await tx
        .insert(customerPayment)
        .values({
          organizationId: org,
          branchId: register.branchId,
          registerId: register.id,
          customerId: customer.id,
          refNo,
          method: input.method,
          amount: input.amount,
          paidOn: today,
          reference: input.reference,
          note: input.note,
          createdBy: ctx.user.id,
        })
        .returning({ id: customerPayment.id });
      if (first.parts.length) {
        await tx.insert(customerPaymentOpening).values(
          first.parts.map((p) => ({
            organizationId: org,
            customerPaymentId: receipt!.id,
            openingBalanceId: p.id,
            amount: p.amount,
          })),
        );
      }
      if (parts.length) {
        await tx.insert(salePayment).values(
          parts.map((p) => ({
            organizationId: org,
            saleId: p.id,
            registerId: register.id,
            method: input.method,
            amount: p.amount,
            paidOn: today,
            reference: input.reference,
            customerPaymentId: receipt!.id,
            createdBy: ctx.user.id,
          })),
        );
      }
      const openingRefs = new Map(openings.map((o) => [o.id, o.refNo]));
      const paidOpening = first.parts.map((p) => ({ ...p, refNo: openingRefs.get(p.id)! }));
      const invoices = new Map(open.map((o) => [o.id, o.invoiceNo]));
      const paid = parts.map((p) => ({
        saleId: p.id,
        invoiceNo: invoices.get(p.id)!,
        amount: p.amount,
      }));
      await tx.insert(auditEvent).values({
        organizationId: org,
        branchId: register.branchId,
        actorUserId: ctx.user.id,
        action: "customer_payment.received",
        entityType: "customer_payment",
        entityId: receipt!.id,
        data: {
          refNo,
          customerId: customer.id,
          amount: input.amount,
          method: input.method,
          registerId: register.id,
          paid: paid.map((p) => ({ invoiceNo: p.invoiceNo, amount: p.amount })),
          paidOpening: paidOpening.map((p) => ({ refNo: p.refNo, amount: p.amount })),
          toAdvance: rest,
        },
      });
      const [after] = await tx
        .select({ due: contactDueSql.mapWith(Number), advance: contactAdvanceSql.mapWith(Number) })
        .from(contact)
        .where(eq(contact.id, customer.id));
      return {
        id: receipt!.id,
        refNo,
        amount: input.amount,
        method: input.method,
        paid,
        paidOpening,
        toAdvance: rest,
        due: after!.due,
        advance: after!.advance,
      };
    }),
  );
}
