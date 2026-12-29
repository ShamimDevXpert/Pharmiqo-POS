import { BranchInput, SettingsListQuery } from "@/lib/validation/settings";
import { createBranch, listBranches } from "@/server/domain/branches";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

export const GET = apiRoute({ permission: "branches.manage" }, async ({ request, ctx }) => {
  const q = SettingsListQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  return Response.json(await listBranches(ctx, q));
});

export const POST = apiRoute({ permission: "branches.manage" }, async ({ request, ctx }) => {
  const input = BranchInput.parse(await request.json());
  return Response.json(await createBranch(ctx, input), { status: 201 });
});
