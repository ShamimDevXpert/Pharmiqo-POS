import { UserListQuery } from "@/lib/validation/users";
import { listStaff } from "@/server/domain/users";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

/** GET /api/v1/users/export?format=csv|xlsx — same filter/sort as the list, all pages. */
export const GET = apiRoute({ permission: "users.view" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const q = UserListQuery.parse(params);
  const { items } = await listStaff(ctx, q, { all: true });
  return exportResponse(
    exportFormat(request.url),
    "users",
    "Users",
    ["Username", "Name", "Role", "Email", "Mobile", "Status", "Login", "Locations"],
    items.map((u) => [
      u.username,
      u.name,
      u.role.name,
      u.email,
      u.mobile,
      u.status === "active" ? "Active" : "Disabled",
      u.loginEnabled ? "Allowed" : "No login",
      u.allBranches ? "All locations" : u.branches.map((b) => b.code).join(" "),
    ]),
  );
});
