import { z } from "zod";
import { addedOn, payTermText } from "@/lib/contacts";
import { formatTaka } from "@/lib/money";
import { ContactListQuery } from "@/lib/validation/contacts";
import { listContacts } from "@/server/domain/contacts";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

const Side = z.enum(["supplier", "customer"], "side must be supplier or customer");

/** GET /api/v1/contacts/export?side=…&format=csv|xlsx — same filters and sort as the list, all pages. */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const side = Side.parse(params.side);
  delete params.side;
  delete params.format;
  const q = ContactListQuery.parse(params);
  const { items } = await listContacts(ctx, side, q, { all: true });
  const format = exportFormat(request.url);
  const header = [
    "Contact ID",
    "Business Name",
    "Name",
    "Email",
    "Tax number",
    ...(side === "customer" ? ["Credit Limit", "Customer Group"] : []),
    "Pay term",
    "Added On",
    "Address",
    "Mobile",
    "Status",
  ];
  return exportResponse(
    format,
    side === "supplier" ? "suppliers" : "customers",
    side === "supplier" ? "Suppliers" : "Customers",
    header,
    items.map((c) => [
      c.code,
      c.businessName,
      c.name,
      c.email,
      c.taxNumber,
      ...(side === "customer"
        ? [
            c.creditLimit === null
              ? "No limit"
              : format === "xlsx"
                ? c.creditLimit / 100
                : formatTaka(c.creditLimit, { symbol: false }),
            c.customerGroupName,
          ]
        : []),
      payTermText(c.payTermValue, c.payTermUnit),
      addedOn(c.createdAt),
      c.address,
      c.mobile, // text: keeps the leading 0
      c.isActive ? "Active" : "Inactive",
    ]),
  );
});
