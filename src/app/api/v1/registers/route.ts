import { OpenRegisterInput, RegisterListQuery } from "@/lib/validation/registers";
import { listRegisters, openRegister } from "@/server/domain/registers";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/registers — the caller's own registers (pos.sell), or every register of their
 * locations (registers.manage).
 */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await listRegisters(ctx, RegisterListQuery.parse(params)));
});

/** POST /api/v1/registers — D01 §6.5 open a register (pos.sell). One open register per user. */
export const POST = apiRoute({ permission: "pos.sell" }, async ({ request, ctx }) => {
  const input = OpenRegisterInput.parse(await request.json());
  return Response.json(await openRegister(ctx, input), { status: 201 });
});
