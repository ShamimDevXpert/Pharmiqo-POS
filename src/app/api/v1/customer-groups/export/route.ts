import { formatPercentBp } from "@/lib/percent";
import { CustomerGroupListQuery } from "@/lib/validation/contacts";
import { listCustomerGroups } from "@/server/domain/customer-groups";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

export const GET = apiRoute({ permission: "customer_groups.manage" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const q = CustomerGroupListQuery.parse(params);
  const { items } = await listCustomerGroups(ctx, q, { all: true });
  const format = exportFormat(request.url);
  return exportResponse(
    format,
    "customer-groups",
    "Customer Groups",
    ["Customer Group Name", "Discount (%)", "Customers"],
    items.map((g) => [
      g.name,
      format === "xlsx" ? g.discountBp / 100 : formatPercentBp(g.discountBp),
      g.customerCount,
    ]),
  );
});
