import { formatDisplayDate } from "@/lib/dates";
import { AdjustmentListQuery } from "@/lib/validation/stock-documents";
import { listAdjustments } from "@/server/domain/stock-adjustments";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportMoney, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

const STATUS = {
  pending: "Waiting for Approval",
  applied: "Applied",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
} as const;
const REASON = {
  expired: "Expired",
  damaged: "Damaged",
  lost: "Lost or stolen",
  found: "Found",
  count: "Stock count",
  other: "Other",
} as const;

/** GET /api/v1/stock-adjustments/export?format=csv|xlsx — the list's filters and sort, all pages. */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const format = exportFormat(request.url);
  const money = exportMoney(format);
  const data = await listAdjustments(ctx, AdjustmentListQuery.parse(params), { all: true });
  const cost = data.costVisible;
  return exportResponse(
    format,
    "stock-adjustments",
    "Stock Adjustments",
    [
      "Date",
      "Reference No",
      "Location",
      "Type",
      "Reason",
      "Status",
      "Medicines",
      "Units",
      ...(cost ? ["Value at Cost"] : []),
      "Note",
      "Added By",
      "Decided By",
    ],
    data.items.map((r) => [
      formatDisplayDate(r.businessDate),
      r.refNo,
      r.branchName,
      r.direction === "increase" ? "Increase" : "Decrease",
      REASON[r.reason],
      STATUS[r.status],
      r.items,
      r.units,
      ...(cost ? [money(r.value!)] : []),
      r.note,
      r.createdByName,
      r.decidedByName,
    ]),
  );
});
