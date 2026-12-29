import { formatDisplayDate } from "@/lib/dates";
import { en } from "@/lib/i18n/en";
import type { PaymentMethod } from "@/lib/payments";
import { SaleReturnListQuery } from "@/lib/validation/returns";
import { listSaleReturns } from "@/server/domain/sale-returns-list";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportMoney, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

/** GET /api/v1/sale-returns/export?format=csv|xlsx — the list's filters and sort, all pages. */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const format = exportFormat(request.url);
  const money = exportMoney(format);
  const { items } = await listSaleReturns(ctx, SaleReturnListQuery.parse(params), { all: true });
  return exportResponse(
    format,
    "sell-returns",
    "Sell Returns",
    [
      "Date",
      "Return No",
      "Invoice No",
      "Location",
      "Customer",
      "Mobile",
      "Units",
      "Total Returned",
      "Set Against Due",
      "Paid Back",
      "Method",
      "Added By",
      "Note",
    ],
    items.map((r) => [
      formatDisplayDate(r.businessDate),
      r.refNo,
      r.invoiceNo,
      r.branchName,
      r.customerName,
      r.customerMobile,
      r.units,
      money(r.total),
      money(r.creditAmount),
      money(r.refundAmount),
      r.refundMethod ? en[`payments.method.${r.refundMethod as PaymentMethod}`] : null,
      r.createdByName,
      r.note,
    ]),
  );
});
