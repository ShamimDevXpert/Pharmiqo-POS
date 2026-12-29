import { z } from "zod";
import { isValidIsoDate } from "@/lib/dates";
import { parseTaka } from "@/lib/money";
import { PAYMENT_METHODS } from "@/lib/payments";
import { MAX_PURCHASE_SUBTOTAL } from "@/lib/purchases";

/** Taka as typed → poisha; above zero. */
export const paymentAmount = z
  .string("Amount is required")
  .trim()
  .transform((v, ctx) => {
    try {
      const p = parseTaka(v);
      if (p <= 0 || p > MAX_PURCHASE_SUBTOTAL) throw new RangeError();
      return p;
    } catch {
      ctx.addIssue({ code: "custom", message: "Enter an amount above 0, at most 2 decimals" });
      return z.NEVER;
    }
  });

export const paymentMethod = z.enum(PAYMENT_METHODS, "Choose a payment method");

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters`)
    .optional()
    .transform((v) => (v ? v : null));

export const SupplierPaymentInput = z.object({
  amount: paymentAmount,
  method: paymentMethod,
  paidOn: z
    .string("Enter the payment date")
    .refine(
      (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && isValidIsoDate(v) && v >= "2000-01-01",
      "Enter the payment date",
    ),
  /** Cheque number, transaction id and the like. */
  reference: optionalText(60),
  note: optionalText(300),
  /** D112: the money is taken from the caller's open cash register. */
  fromRegister: z.boolean().optional().default(false),
});
export type SupplierPaymentInput = z.infer<typeof SupplierPaymentInput>;

export const ReversePaymentInput = z.object({
  reason: z
    .string("Say why the payment is reversed")
    .trim()
    .min(3, "Say why the payment is reversed")
    .max(300, "At most 300 characters"),
});
