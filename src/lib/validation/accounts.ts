import { z } from "zod";
import {
  filterDate,
  idOrAll,
  optionalText,
  pageFields,
  searchField,
  typedDate,
} from "@/lib/validation/lists";
import { paymentAmount, paymentMethod } from "@/lib/validation/payments";

const side = z.enum(["customer_due", "supplier_due"], "Choose who owes the money");

/** D110: what was owed before Pharmiqo. */
export const OpeningBalanceInput = z.object({
  side,
  contactId: z.uuid("Choose a customer or supplier"),
  branchId: z.uuid("Choose a business location"),
  amount: paymentAmount,
  balanceDate: typedDate("Enter the date of the balance"),
  note: optionalText(300),
});
export type OpeningBalanceInput = z.infer<typeof OpeningBalanceInput>;

export const ReasonInput = z.object({
  reason: z
    .string("Say why")
    .trim()
    .min(3, "Say why, in a few words")
    .max(300, "At most 300 characters"),
});

/** D111: advance balance paid back. */
export const AdvanceRefundInput = z.object({
  amount: paymentAmount,
  method: paymentMethod,
  reference: optionalText(60),
  note: optionalText(300),
});
export type AdvanceRefundInput = z.infer<typeof AdvanceRefundInput>;

export const OpeningListQuery = z.object({
  q: searchField,
  side: z.enum(["all", "customer_due", "supplier_due"]).optional().default("all"),
  branch: idOrAll("Invalid business location"),
  status: z.enum(["all", "unpaid", "paid", "reversed"]).optional().default("all"),
  ...pageFields,
  sort: z
    .enum(["date", "reference", "contact", "location", "amount", "due"])
    .optional()
    .default("date"),
  dir: z.enum(["asc", "desc"]).optional().default("desc"),
});
export type OpeningListQuery = z.infer<typeof OpeningListQuery>;

/** Customers or suppliers with what they owe or are owed. */
export const BalanceListQuery = z.object({
  q: searchField,
  /** open = anything not settled; credit = advance (customer) or return refund due (supplier). */
  show: z.enum(["open", "due", "credit", "all"]).optional().default("open"),
  ...pageFields,
  sort: z.enum(["name", "code", "due", "credit", "net"]).optional().default("due"),
  dir: z.enum(["asc", "desc"]).optional().default("desc"),
});
export type BalanceListQuery = z.infer<typeof BalanceListQuery>;

export const LedgerQuery = z.object({ from: filterDate, to: filterDate, ...pageFields });
export type LedgerQuery = z.infer<typeof LedgerQuery>;
