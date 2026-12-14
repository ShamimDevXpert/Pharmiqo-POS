import { toCsv } from "@/lib/csv";
import { businessDate } from "@/lib/dates";
import { UserListQuery } from "@/lib/validation/users";
import { listStaff } from "@/server/domain/users";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/users/export?format=csv — same filter/sort as the list, all pages. */
export const GET = apiRoute({ permission: "users.view" }, async ({ request, ctx }) => {
  const q = UserListQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  const { items } = await listStaff(ctx, q, { all: true });
  const csv = toCsv(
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
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="users-${businessDate(new Date())}.csv"`,
    },
  });
});
