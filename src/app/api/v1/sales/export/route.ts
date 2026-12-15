import { formatDisplayDateTime } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import type { PaymentMethod } from "@/lib/payments";
import { SaleListQuery } from "@/lib/validation/sales";
import { listSales, type SalePaymentStatus } from "@/server/domain/sales-list";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

const STATUS: Record<SalePaymentStatus, string> = { paid: "Paid", partial: "Partial", due: "Due" };

/** GET /api/v1/sales/export?format=csv|xlsx — same filters and sort as the list, all pages. */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const { items } = await listSales(ctx, SaleListQuery.parse(params), { all: true });
  const format = exportFormat(request.url);
  const money = (v: number) => (format === "xlsx" ? v / 100 : formatTaka(v, { symbol: false }));
  return exportResponse(
    format,
    "sales",
    "Sales",
    [
      "Date",
      "Invoice No",
      "Customer",
      "Contact Number",
      "Location",
      "Payment Status",
      "Payment Method",
      "Total Amount",
      "Total Paid",
      "Sell Due",
      "Total Items",
      "Added By",
      "Commission Agent",
      "Sell Note",
      "Staff Note",
    ],
    items.map((s) => [
      formatDisplayDateTime(new Date(s.soldAt)),
      s.invoiceNo,
      s.customerName,
      s.customerMobile,
      s.branchName,
      STATUS[s.paymentStatus],
      s.methods.map((m) => t(`payments.method.${m as PaymentMethod}`)).join(", ") || null,
      money(s.total),
      money(s.paid),
      money(s.due),
      s.items,
      s.soldByName,
      s.agentName,
      s.note,
      s.staffNote,
    ]),
  );
});
