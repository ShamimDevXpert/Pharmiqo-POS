import { addedOn } from "@/lib/contacts";
import { formatDisplayDate } from "@/lib/dates";
import { formatTaka } from "@/lib/money";
import type { PaymentStatus } from "@/lib/payments";
import { PurchaseListQuery } from "@/lib/validation/purchases";
import { listPurchases } from "@/server/domain/purchases";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

const STATUS: Record<PaymentStatus, string | null> = {
  none: null,
  paid: "Paid",
  due: "Due",
  partial: "Partial",
  overdue: "Overdue",
  partial_overdue: "Partially paid, overdue",
};

/** GET /api/v1/purchases/export?format=csv|xlsx — same filters and sort as the list, all pages. */
export const GET = apiRoute({ permission: "purchases.view" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const { items } = await listPurchases(ctx, PurchaseListQuery.parse(params), { all: true });
  const format = exportFormat(request.url);
  const money = (v: number) => (format === "xlsx" ? v / 100 : formatTaka(v, { symbol: false }));
  return exportResponse(
    format,
    "purchases",
    "Purchases",
    [
      "Date",
      "Reference No",
      "Location",
      "Supplier",
      "Purchase Status",
      "Subtotal",
      "Discount",
      "Grand Total",
      "Paid",
      "Payment Due",
      "Payment Status",
      "Due Date",
      "Added By",
      "Added On",
    ],
    items.map((p) => [
      formatDisplayDate(p.purchaseDate),
      p.referenceNo,
      p.branchName,
      p.supplierName,
      p.status === "received" ? "Received" : "Ordered",
      money(p.subtotal),
      money(p.discountAmount),
      money(p.total),
      money(p.paid),
      money(p.due),
      STATUS[p.paymentStatus],
      p.dueDate ? formatDisplayDate(p.dueDate) : null,
      p.addedBy,
      addedOn(p.createdAt),
    ]),
  );
});
