import { z } from "zod";
import { ContactInput, ContactListQuery } from "@/lib/validation/contacts";
import { createContact, listContacts } from "@/server/domain/contacts";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

const Side = z.enum(["supplier", "customer"], "side must be supplier or customer");

/** GET /api/v1/contacts?side=supplier|customer — Suppliers (V01 0:15) or Customers (V01 0:18). */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const side = Side.parse(params.side);
  delete params.side;
  return Response.json(await listContacts(ctx, side, ContactListQuery.parse(params)));
});

/** POST /api/v1/contacts — add a supplier, customer or both (D01 §3.1). Permission by type. */
export const POST = apiRoute({}, async ({ request, ctx }) => {
  const input = ContactInput.parse(await request.json());
  return Response.json(await createContact(ctx, input), { status: 201 });
});
