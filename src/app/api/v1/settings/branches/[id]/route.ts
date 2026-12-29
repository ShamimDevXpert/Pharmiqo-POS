import { UpdateBranchInput } from "@/lib/validation/settings";
import { getBranch, updateBranch } from "@/server/domain/branches";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

const recordId = (id: string) => idOr404(id, "Business location not found.");

export const GET = apiRoute<{ id: string }>(
  { permission: "branches.manage" },
  async ({ ctx, params }) => Response.json(await getBranch(ctx, recordId(params.id))),
);

export const PATCH = apiRoute<{ id: string }>(
  { permission: "branches.manage" },
  async ({ request, ctx, params }) => {
    const id = recordId(params.id);
    const input = UpdateBranchInput.parse(await request.json());
    return Response.json(await updateBranch(ctx, id, input));
  },
);
