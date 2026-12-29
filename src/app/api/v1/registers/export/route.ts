import { formatDisplayDateTime } from "@/lib/dates";
import { RegisterListQuery } from "@/lib/validation/registers";
import { listRegisters } from "@/server/domain/registers";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportMoney, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

/** GET /api/v1/registers/export?format=csv|xlsx — the list's filters and sort, all pages. */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const format = exportFormat(request.url);
  const money = exportMoney(format);
  const { items } = await listRegisters(ctx, RegisterListQuery.parse(params), { all: true });
  return exportResponse(
    format,
    "cash-registers",
    "Cash Registers",
    [
      "Opened",
      "Closed",
      "Location",
      "User",
      "Status",
      "Opening Cash",
      "Cash Sales",
      "Received From Customers",
      "Paid Back For Returns",
      "Paid To Suppliers",
      "Advance Paid Back",
      "Expected Cash",
      "Counted Cash",
      "Difference",
      "Card Slips",
      "Cheques",
      "Closed By",
      "Closing Note",
    ],
    items.map((r) => [
      formatDisplayDateTime(new Date(r.openedAt)),
      r.closedAt ? formatDisplayDateTime(new Date(r.closedAt)) : null,
      r.branchName,
      r.openedByName,
      r.status === "open" ? "Open" : "Closed",
      money(r.openingCash),
      money(r.cashSales),
      money(r.cashReceipts),
      money(r.cashRefunds),
      money(r.cashSuppliers),
      money(r.cashAdvances),
      money(r.expectedCash),
      r.countedCash === null ? null : money(r.countedCash),
      r.difference === null ? null : money(r.difference),
      r.cardSlips,
      r.cheques,
      r.closedByName,
      r.closingNote,
    ]),
  );
});
