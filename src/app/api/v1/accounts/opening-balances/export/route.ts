import { formatDisplayDate } from "@/lib/dates";
import { OpeningListQuery } from "@/lib/validation/accounts";
import { listOpeningBalances } from "@/server/domain/opening-balances";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportMoney, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

/** GET /api/v1/accounts/opening-balances/export?format=csv|xlsx — filters and sort, all pages. */
export const GET = apiRoute({ permission: "accounts.view" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const format = exportFormat(request.url);
  const money = exportMoney(format);
  const { items } = await listOpeningBalances(ctx, OpeningListQuery.parse(params), { all: true });
  return exportResponse(
    format,
    "opening-balances",
    "Opening Balances",
    [
      "Date",
      "Reference No",
      "Type",
      "Contact ID",
      "Name",
      "Location",
      "Amount",
      "Paid",
      "Due",
      "Status",
      "Note",
      "Added By",
    ],
    items.map((r) => [
      formatDisplayDate(r.balanceDate),
      r.refNo,
      r.side === "customer_due" ? "Customer due" : "Supplier due",
      r.contactCode,
      r.contactName,
      r.branchName,
      money(r.amount),
      money(r.paid),
      money(r.due),
      r.reversed ? "Reversed" : r.due === 0 ? "Paid" : "Unpaid",
      r.note,
      r.addedBy,
    ]),
  );
});
