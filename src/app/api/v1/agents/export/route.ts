import { formatPercentBp } from "@/lib/percent";
import { AgentListQuery } from "@/lib/validation/agents";
import { listAgents } from "@/server/domain/agents";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

/** GET /api/v1/agents/export?format=csv|xlsx — same filter/sort as the list, all pages. */
export const GET = apiRoute({ permission: "agents.view" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const q = AgentListQuery.parse(params);
  const { items } = await listAgents(ctx, q, { all: true });
  const format = exportFormat(request.url);
  return exportResponse(
    format,
    "sales-commission-agents",
    "Agents",
    ["Name", "Email", "Contact Number", "Address", "Sales Commission Percentage (%)"],
    items.map((a) => [
      a.name,
      a.email,
      a.mobile, // text: keeps the leading 0
      a.address,
      format === "xlsx" ? a.commissionBp / 100 : formatPercentBp(a.commissionBp),
    ]),
  );
});
