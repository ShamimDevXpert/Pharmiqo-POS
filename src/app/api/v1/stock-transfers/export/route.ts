import { formatDisplayDate } from "@/lib/dates";
import { TransferListQuery } from "@/lib/validation/stock-documents";
import { listTransfers } from "@/server/domain/stock-transfers";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportMoney, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

const STATUS = {
  pending: "Pending",
  in_transit: "In Transit",
  received: "Received",
  cancelled: "Cancelled",
} as const;

/** GET /api/v1/stock-transfers/export?format=csv|xlsx — the list's filters and sort, all pages. */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const format = exportFormat(request.url);
  const money = exportMoney(format);
  const data = await listTransfers(ctx, TransferListQuery.parse(params), { all: true });
  const cost = data.costVisible;
  return exportResponse(
    format,
    "stock-transfers",
    "Stock Transfers",
    [
      "Date",
      "Reference No",
      "From",
      "To",
      "Status",
      "Medicines",
      "Units",
      "Missing",
      ...(cost ? ["Value at Cost"] : []),
      "Added By",
    ],
    data.items.map((r) => [
      formatDisplayDate(r.businessDate),
      r.refNo,
      r.fromName,
      r.toName,
      STATUS[r.status],
      r.items,
      r.units,
      r.missing,
      ...(cost ? [money(r.value!)] : []),
      r.createdByName,
    ]),
  );
});
