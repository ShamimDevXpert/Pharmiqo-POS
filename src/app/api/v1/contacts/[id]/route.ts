import { UpdateContactInput } from "@/lib/validation/contacts";
import { deleteContact, getContact, updateContact } from "@/server/domain/contacts";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

const contactId = (id: string) => idOr404(id, "Contact not found.");

/** Permission is decided per contact type in the domain (supplier / customer / both). */
export const GET = apiRoute<{ id: string }>({}, async ({ ctx, params }) =>
  Response.json(await getContact(ctx, contactId(params.id))),
);

export const PATCH = apiRoute<{ id: string }>({}, async ({ request, ctx, params }) => {
  const id = contactId(params.id);
  const input = UpdateContactInput.parse(await request.json());
  return Response.json(await updateContact(ctx, id, input));
});

export const DELETE = apiRoute<{ id: string }>({}, async ({ ctx, params }) => {
  await deleteContact(ctx, contactId(params.id));
  return new Response(null, { status: 204 });
});
