import { formatDisplayDate } from "@/lib/dates";
import { QuarantineQuery } from "@/lib/validation/returns";
import { listHeld, listHoldEvents } from "@/server/domain/quarantine";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

const TYPE = {
  sale_return: "Returned",
  release: "Back in stock",
  write_off: "Written off",
} as const;
const STATE = { none: "No expiry", expired: "Expired", soon: "Expires soon", ok: "" } as const;

/** GET /api/v1/stock/quarantine/export?format=csv|xlsx — the view's filters and sort, all pages. */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const format = exportFormat(request.url);
  const q = QuarantineQuery.parse(params);
  const day = (iso: string | null) => (iso ? formatDisplayDate(iso) : null);
  if (q.view === "history") {
    const { items } = await listHoldEvents(ctx, q, { all: true });
    return exportResponse(
      format,
      "held-medicine-history",
      "Held Medicine History",
      [
        "Date",
        "What",
        "Product",
        "Lot Number",
        "EXP Date",
        "Location",
        "Quantity",
        "Unit",
        "Return No",
        "Reason",
        "By",
      ],
      items.map((r) => [
        day(r.date),
        TYPE[r.type],
        r.productName,
        r.lotNumber,
        day(r.expiryDate),
        r.branchName,
        r.quantity,
        r.unitName,
        r.refNo,
        r.reason,
        r.byName,
      ]),
    );
  }
  const { items } = await listHeld(ctx, q, { all: true });
  return exportResponse(
    format,
    "held-medicine",
    "Held Medicine",
    [
      "Product",
      "SKU",
      "Lot Number",
      "EXP Date",
      "Status",
      "Location",
      "Held",
      "Unit",
      "Last Return",
      "Return No",
    ],
    items.map((r) => [
      r.productName,
      r.sku,
      r.lotNumber,
      day(r.expiryDate),
      STATE[r.expiry],
      r.branchName,
      r.quantity,
      r.unitName,
      day(r.since),
      r.refs,
    ]),
  );
});
