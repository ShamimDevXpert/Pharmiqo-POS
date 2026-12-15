import { ContactStatusInput } from "@/lib/validation/contacts";
import { setContactActive } from "@/server/domain/contacts";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** PUT /api/v1/contacts/:id/status — { active, expectedUpdatedAt } (V01 Status). */
export const PUT = apiRoute<{ id: string }>({}, async ({ request, ctx, params }) => {
  const id = idOr404(params.id, "Contact not found.");
  const input = ContactStatusInput.parse(await request.json());
  return Response.json(await setContactActive(ctx, id, input.active, input.expectedUpdatedAt));
});
