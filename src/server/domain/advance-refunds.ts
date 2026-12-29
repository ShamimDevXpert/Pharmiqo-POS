import "server-only";
import { and, eq } from "drizzle-orm";
import { advanceRefundReference } from "@/lib/accounts";
import { allocateOldestFirst } from "@/lib/customer-payments";
import { businessDate } from "@/lib/dates";
import { formatTaka } from "@/lib/money";
import type { PaymentMethod } from "@/lib/payments";
import type { AdvanceRefundInput } from "@/lib/validation/accounts";
import type { StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { advanceRefund, advanceRefundSource, contact } from "@/server/db/schema";
import { advanceSources } from "@/server/domain/advance";
import { DomainError } from "@/server/domain/errors";
import { needAccounts } from "@/server/domain/opening-balances";
import { audit, invalid, nextNumber } from "@/server/domain/records";
import { holdOwnRegister } from "@/server/domain/registers";
import { idempotent } from "@/server/domain/stock";

export type AdvanceRefundResult = {
  id: string;
  refNo: string;
  amount: number;
  method: PaymentMethod;
  /** What is left of the customer's advance balance. */
  advance: number;
};

/**
 * D111: pay a customer's advance balance back, wholly or in part, out of the caller's open cash
 * register. The customer row is locked as for a payment or a sale, so the same advance cannot be
 * spent and paid back at once.
 */
export async function refundAdvance(
  ctx: StaffContext,
  customerId: string,
  input: AdvanceRefundInput,
  key: string,
): Promise<{ result: AdvanceRefundResult; replayed: boolean }> {
  needAccounts(ctx, true);
  const org = ctx.organization.id;
  return getDb().transaction((tx) =>
    idempotent(tx, ctx, "advance-refund", key, { customerId, input }, async () => {
      const register = await holdOwnRegister(tx, ctx, {
        before: "paying an advance back",
        payOut: { method: input.method, amount: input.amount },
      });
      const [customer] = await tx
        .select({ id: contact.id })
        .from(contact)
        .where(and(eq(contact.id, customerId), eq(contact.organizationId, org)))
        .for("update");
      if (!customer) throw new DomainError(404, "NOT_FOUND", "Customer not found.");
      const sources = await advanceSources(tx, org, customer.id);
      const advance = sources.reduce((a, s) => a + s.open, 0);
      if (input.amount > advance) {
        throw invalid(
          "amount",
          advance > 0
            ? `The advance balance is only ${formatTaka(advance)}`
            : "This customer has no advance balance",
        );
      }
      const { parts } = allocateOldestFirst(sources, input.amount);
      const today = businessDate(new Date());
      const year = Number(today.slice(0, 4));
      const refNo = advanceRefundReference(year, await nextNumber(tx, org, "advance_refund", year));
      const [row] = await tx
        .insert(advanceRefund)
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
        .returning({ id: advanceRefund.id });
      await tx.insert(advanceRefundSource).values(
        parts.map((p) => ({
          organizationId: org,
          advanceRefundId: row!.id,
          customerPaymentId: p.id,
          amount: p.amount,
        })),
      );
      await audit(
        tx,
        ctx,
        "advance.refunded",
        "advance_refund",
        row!.id,
        {
          refNo,
          customerId: customer.id,
          amount: input.amount,
          method: input.method,
          registerId: register.id,
        },
        register.branchId,
      );
      return {
        id: row!.id,
        refNo,
        amount: input.amount,
        method: input.method,
        advance: advance - input.amount,
      };
    }),
  );
}
