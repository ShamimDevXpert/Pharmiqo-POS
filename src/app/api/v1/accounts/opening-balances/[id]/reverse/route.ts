import { ReasonInput } from "@/lib/validation/accounts";
import { reverseOpeningBalance } from "@/server/domain/opening-balances";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** POST /api/v1/accounts/opening-balances/{id}/reverse — undo one nothing is paid on (D110). */
export const POST = apiRoute<{ id: string }>(
  { permission: "accounts.manage" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, "Opening balance not found.");
    const { reason } = ReasonInput.parse(await request.json());
    return Response.json(await reverseOpeningBalance(ctx, id, reason), { status: 201 });
  },
);
