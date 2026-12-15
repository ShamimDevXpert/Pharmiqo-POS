import { UpdatePurchaseInput } from "@/lib/validation/purchases";
import { deletePurchase, getPurchase, updatePurchase } from "@/server/domain/purchases";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

const purchaseId = (id: string) => idOr404(id, "Purchase not found.");

export const GET = apiRoute<{ id: string }>(
  { permission: "purchases.view" },
  async ({ ctx, params }) => Response.json(await getPurchase(ctx, purchaseId(params.id))),
);

/** Only while Ordered. Sending status "received" saves and receives in one step. */
export const PATCH = apiRoute<{ id: string }>(
  { permission: "purchases.manage" },
  async ({ request, ctx, params }) => {
    const id = purchaseId(params.id);
    const input = UpdatePurchaseInput.parse(await request.json());
    return Response.json(await updatePurchase(ctx, id, input));
  },
);

/** Only while Ordered. */
export const DELETE = apiRoute<{ id: string }>(
  { permission: "purchases.manage" },
  async ({ ctx, params }) => {
    await deletePurchase(ctx, purchaseId(params.id));
    return new Response(null, { status: 204 });
  },
);
