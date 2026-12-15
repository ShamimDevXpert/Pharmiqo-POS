import { CloseRegisterInput } from "@/lib/validation/registers";
import { closeRegister } from "@/server/domain/registers";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/registers/{id}/close — S22 Close Register. One's own register (pos.sell) or
 * another user's (registers.manage). A closed register is never changed.
 */
export const POST = apiRoute<{ id: string }>({}, async ({ request, ctx, params }) => {
  const id = idOr404(params.id, "Cash register not found.");
  const input = CloseRegisterInput.parse(await request.json());
  return Response.json(await closeRegister(ctx, id, input));
});
