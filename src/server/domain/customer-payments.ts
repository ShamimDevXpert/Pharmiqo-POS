import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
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
  cashRegister,
  contact,
  customerPayment,
  documentSequence,
  sale,
  salePayment,
} from "@/server/db/schema";
import { contactAdvanceSql, contactDueSql } from "@/server/domain/advance";
import { DomainError } from "@/server/domain/errors";
import { saleVisible } from "@/server/domain/sales-list";
import { idempotent, type Tx } from "@/server/domain/stock";

/** D89: money is received at one's own open register, like a sale. */
export const canReceivePayments = (ctx: StaffContext) => ctx.permissions.has("pos.sell");

const forbidden = (code = "FORBIDDEN", message = "You do not have permission to do that.") =>
  new AuthError(403, code, message);
const invalid = (path: string, message: string) =>
  new DomainError(422, "VALIDATION", "Some fields are invalid.", [{ path, message }]);

/** Sale total less all its payments; the outer id is written with its table. */
const saleDueSql = sql<number>`(${sale.total} - coalesce((select sum(p.amount) from sale_payment p where p.sale_id = "sale"."id"), 0))::bigint`;

async function nextRef(tx: Tx, org: string, today: string): Promise<string> {
  const year = Number(today.slice(0, 4));
  const [r] = await tx
    .insert(documentSequence)
    .values({ organizationId: org, kind: "customer_payment", year, lastNumber: 1 })
    .onConflictDoUpdate({
      target: [documentSequence.organizationId, documentSequence.kind, documentSequence.year],
      set: { lastNumber: sql`${documentSequence.lastNumber} + 1` },
    })
    .returning({ n: documentSequence.lastNumber });
  return customerPaymentReference(year, r!.n);
}

export type CustomerPaymentResult = {
  id: string;
  refNo: string;
  amount: number;
  method: PaymentMethod;
  /** The sales it paid, oldest first (D86). */
  paid: { saleId: string; invoiceNo: string; amount: number }[];
  /** What it did not pay on sales: added to the advance balance. */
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
          "Open your cash register before receiving a payment.",
        );
      }
      if (!ctx.branches.some((b) => b.id === register.branchId)) {
        throw forbidden(
          "BRANCH_ACCESS",
          "You no longer work at the business location of your open register. Ask a manager to close it.",
        );
      }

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
      const { parts, rest } = allocateOldestFirst(open, input.amount);

      const today = businessDate(new Date());
      const refNo = await nextRef(tx, org, today);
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
        toAdvance: rest,
        due: after!.due,
        advance: after!.advance,
      };
    }),
  );
}
