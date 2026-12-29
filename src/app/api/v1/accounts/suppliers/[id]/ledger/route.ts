import { ledgerResponse } from "@/server/http/accounts-export";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/accounts/suppliers/{id}/ledger?from=&to= — every entry of the supplier's account with
 * the balance after it (accounts.view). With format=csv|xlsx it is a file.
 */
export const GET = apiRoute<{ id: string }>(
  { permission: "accounts.view" },
  ({ request, ctx, params }) =>
    ledgerResponse(request, ctx, "supplier", idOr404(params.id, "Supplier not found.")),
);
