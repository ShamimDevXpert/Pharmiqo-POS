import { BranchStatusInput } from "@/lib/validation/settings";
import { setBranchActive } from "@/server/domain/branches";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

export const POST = apiRoute<{ id: string }>(
  { permission: "branches.manage" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, "Business location not found.");
    const input = BranchStatusInput.parse(await request.json());
    return Response.json(await setBranchActive(ctx, id, input.active, input.expectedUpdatedAt));
  },
);
