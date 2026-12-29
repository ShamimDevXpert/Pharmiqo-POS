import { balancesExport } from "@/server/http/accounts-export";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/accounts/suppliers/export?format=csv|xlsx — the list's filters and sort, all pages. */
export const GET = apiRoute({ permission: "accounts.view" }, ({ request, ctx }) =>
  balancesExport(request, ctx, "supplier"),
);
