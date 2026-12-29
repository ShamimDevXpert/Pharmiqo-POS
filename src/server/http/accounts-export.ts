import "server-only";
import type { LedgerKind } from "@/lib/accounts";
import { formatDisplayDate } from "@/lib/dates";
import { en } from "@/lib/i18n/en";
import type { PaymentMethod } from "@/lib/payments";
import { BalanceListQuery, LedgerQuery } from "@/lib/validation/accounts";
import type { StaffContext } from "@/server/auth/context";
import { contactLedger, listBalances, type AccountSide } from "@/server/domain/accounts";
import { exportFormat, exportMoney, exportResponse } from "@/server/http/export";

const query = (request: Request) => Object.fromEntries(new URL(request.url).searchParams);

export async function balancesExport(request: Request, ctx: StaffContext, side: AccountSide) {
  const q = BalanceListQuery.parse(query(request));
  const format = exportFormat(request.url);
  const money = exportMoney(format);
  const { items } = await listBalances(ctx, side, q, { all: true });
  const customer = side === "customer";
  return exportResponse(
    format,
    customer ? "customer-dues" : "supplier-dues",
    customer ? "Customer Dues" : "Supplier Dues",
    [
      "Contact ID",
      customer ? "Customer" : "Supplier",
      "Mobile",
      "Due",
      customer ? "Advance" : "Refund Due",
      "Balance",
    ],
    items.map((r) => [r.code, r.name, r.mobile, money(r.due), money(r.credit), money(r.net)]),
  );
}

/** A ledger as JSON, or as a file when a format is asked for. */
export async function ledgerResponse(
  request: Request,
  ctx: StaffContext,
  side: AccountSide,
  id: string,
) {
  const params = query(request);
  const q = LedgerQuery.parse(params);
  const ledger = await contactLedger(ctx, side, id, q);
  if (!params.format) return Response.json(ledger);
  const format = exportFormat(request.url);
  const money = exportMoney(format);
  const kind = (k: LedgerKind) => en[`ledger.kind.${k}`];
  return exportResponse(
    format,
    `ledger-${ledger.contact.code}`,
    "Ledger",
    ["Date", "Entry", "Reference No", "Location", "Method", "Note", "Added", "Paid", "Balance"],
    [
      [
        q.from ? formatDisplayDate(q.from) : null,
        en["ledger.broughtForward"],
        null,
        null,
        null,
        null,
        null,
        null,
        money(ledger.broughtForward),
      ],
      ...ledger.rows.map((r) => [
        formatDisplayDate(r.date),
        kind(r.kind),
        r.refNo,
        r.branchName,
        r.method ? en[`payments.method.${r.method as PaymentMethod}`] : null,
        r.note,
        r.amount > 0 ? money(r.amount) : null,
        r.amount < 0 ? money(-r.amount) : null,
        money(r.balance),
      ]),
    ],
  );
}
