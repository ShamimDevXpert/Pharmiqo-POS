import { addedOn } from "@/lib/contacts";
import { formatDisplayDate } from "@/lib/dates";
import { formatTaka } from "@/lib/money";
import { PurchaseReturnListQuery } from "@/lib/validation/purchase-returns";
import { listReturns } from "@/server/domain/purchase-returns";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

const STATUS = { paid: "Paid", partial: "Partial", due: "Due" } as const;

/** GET /api/v1/purchase-returns/export?format=csv|xlsx — the list's filters and sort, all pages. */
export const GET = apiRoute({ permission: "purchases.view" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const { items } = await listReturns(ctx, PurchaseReturnListQuery.parse(params), { all: true });
  const format = exportFormat(request.url);
  const money = (v: number) => (format === "xlsx" ? v / 100 : formatTaka(v, { symbol: false }));
  return exportResponse(
    format,
    "purchase-returns",
    "Purchase Returns",
    [
      "Date",
      "Reference No",
      "Parent Purchase",
      "Location",
      "Supplier",
      "Payment Status",
      "Grand Total",
      "Payment Due",
      "Added By",
      "Added On",
    ],
    items.map((r) => [
      formatDisplayDate(r.returnDate),
      r.referenceNo,
      r.purchaseReferenceNo,
      r.branchName,
      r.supplierName,
      STATUS[r.paymentStatus],
      money(r.total),
      money(r.due),
      r.addedBy,
      addedOn(r.createdAt),
    ]),
  );
});
