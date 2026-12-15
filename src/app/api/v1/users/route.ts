import { CreateUserInput, UserListQuery } from "@/lib/validation/users";
import { createUser, listStaff } from "@/server/domain/users";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/users — staff of the caller's organization (search, sort, paginate). */
export const GET = apiRoute({ permission: "users.view" }, async ({ request, ctx }) => {
  const q = UserListQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  return Response.json(await listStaff(ctx, q));
});

/** POST /api/v1/users — add a staff member (S23). */
export const POST = apiRoute({ permission: "users.manage" }, async ({ request, ctx }) => {
  const input = CreateUserInput.parse(await request.json());
  return Response.json(await createUser(ctx, input), { status: 201 });
});
