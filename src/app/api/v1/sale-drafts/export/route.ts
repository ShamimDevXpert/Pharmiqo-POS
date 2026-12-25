import { z } from "zod";
import { formatDisplayDateTime } from "@/lib/dates";
import { formatTaka } from "@/lib/money";
import { SALE_DRAFT_KINDS, SaleDraftListQuery } from "@/lib/validation/sales";
import { listDrafts } from "@/server/domain/sale-drafts";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

const Kind = z.enum(SALE_DRAFT_KINDS, "Choose draft, quotation or suspended");

/** GET /api/v1/sale-drafts/export?kind=…&format=csv|xlsx — same filters as the list, all pages. */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const kind = Kind.parse(params.kind);
  delete params.kind;
  delete params.format;
  const { items } = await listDrafts(ctx, kind, SaleDraftListQuery.parse(params), { all: true });
  const format = exportFormat(request.url);
  const money = (v: number) => (format === "xlsx" ? v / 100 : formatTaka(v, { symbol: false }));
  const name = kind === "quotation" ? "quotations" : kind === "draft" ? "drafts" : "suspended";
  return exportResponse(
    format,
    name,
    name[0]!.toUpperCase() + name.slice(1),
    [
      "Date",
      "Reference No",
      "Status",
      "Customer",
      "Contact Number",
      "Location",
      "Total Items",
      "Total Amount",
      "Added By",
      "Commission Agent",
      "Sell Note",
      "Staff Note",
      "Invoice No",
    ],
    items.map((d) => [
      formatDisplayDateTime(new Date(d.createdAt)),
      d.refNo,
      d.status === "sold" ? "Sold" : "Open",
      d.customerName,
      d.customerMobile,
      d.branchName,
      d.items,
      money(d.total),
      d.createdByName,
      d.agentName,
      d.note,
      d.staffNote,
      d.invoiceNo,
    ]),
  );
});
