import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { GET as getMe } from "@/app/api/v1/me/route";
import { PUT as putBranch } from "@/app/api/v1/me/branch/route";
import {
  AuthError,
  hasPermission,
  requirePermission,
  type StaffContext,
} from "@/server/auth/context";
import { auditEvent, branch, membership } from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { createStaff } from "@/server/auth/staff";
import { openTestDb, resetTestDatabase } from "../support/db";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";

const { sql, db } = openTestDb();
const PASSWORD = "Branch-Pass-77";
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };

type Me = {
  user: { id: string };
  organization: { id: string };
  role: { name: string };
  permissions: string[];
  branches: { id: string; code: string }[];
  currentBranch: { id: string; code: string } | null;
};

let orgA: string;
let orgB: string;
const branchIds: Record<string, string> = {};
const cookies: Record<string, string> = {};
const userIds: Record<string, string> = {};

async function login(username: string) {
  const res = await authPost(
    "/sign-in/username",
    { username, password: PASSWORD },
    { ip: freshIp() },
  );
  if (res.status !== 200) throw new Error(`login ${username} failed: ${res.status}`);
  return cookieFrom(res);
}

function req(
  method: string,
  path: string,
  opts: { cookie?: string; body?: unknown; origin?: string | null } = {},
) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.origin !== null) headers.origin = opts.origin ?? ORIGIN;
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body:
      opts.body === undefined
        ? undefined
        : typeof opts.body === "string"
          ? opts.body
          : JSON.stringify(opts.body),
  });
}

beforeAll(async () => {
  await resetTestDatabase();
  orgA = (
    await ensureOrganization(db, {
      name: "Pharmacy A",
      branches: [
        { code: "A-MAIN", name: "A Main" },
        { code: "A-NORTH", name: "A North" },
        { code: "A-OLD", name: "A Old (closed)" },
      ],
    })
  ).id;
  orgB = (
    await ensureOrganization(db, {
      name: "Pharmacy B",
      branches: [{ code: "B-MAIN", name: "B Main" }],
    })
  ).id;
  for (const b of await db.select().from(branch)) branchIds[b.code] = b.id;
  await db.update(branch).set({ isActive: false }).where(eq(branch.code, "A-OLD"));

  const staff = [
    { username: "owner_a", org: orgA, role: "Owner", allBranches: true },
    {
      username: "manager_a",
      org: orgA,
      role: "Manager",
      allBranches: false,
      branches: ["A-MAIN", "A-NORTH"],
    },
    {
      username: "cashier_a",
      org: orgA,
      role: "Cashier",
      allBranches: false,
      branches: ["A-NORTH"],
    },
    { username: "nobranch_a", org: orgA, role: "Cashier", allBranches: false, branches: [] },
    { username: "owner_b", org: orgB, role: "Owner", allBranches: true },
  ];
  for (const s of staff) {
    const u = await createStaff({
      organizationId: s.org,
      name: s.username,
      email: `${s.username}@example.test`,
      username: s.username,
      password: PASSWORD,
      roleName: s.role,
      allBranches: s.allBranches,
      branchIds: (s.branches ?? []).map((c) => branchIds[c]!),
    });
    userIds[s.username] = u.id;
    cookies[s.username] = await login(s.username);
  }
});

afterAll(async () => {
  await sql.end();
});

async function me(cookie: string): Promise<{ status: number; body: Me }> {
  const res = await getMe(req("GET", "/api/v1/me", { cookie }), noParams);
  return { status: res.status, body: (await res.json()) as Me };
}

describe("GET /api/v1/me", () => {
  it("401 without a session, with a uniform error body", async () => {
    const res = await getMe(req("GET", "/api/v1/me"), noParams);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
    });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("owner sees every active branch of their org only, and all permissions", async () => {
    const { status, body } = await me(cookies["owner_a"]!);
    expect(status).toBe(200);
    expect(body.organization.id).toBe(orgA);
    expect(body.branches.map((b) => b.code)).toEqual(["A-MAIN", "A-NORTH"]); // closed branch hidden, no B
    expect(body.currentBranch?.code).toBe("A-MAIN");
    expect(body.permissions).toContain("roles.manage");
  });

  it("cashier sees only granted branches and cashier permissions", async () => {
    const { body } = await me(cookies["cashier_a"]!);
    expect(body.role.name).toBe("Cashier");
    expect(body.branches.map((b) => b.code)).toEqual(["A-NORTH"]);
    expect(body.permissions.sort()).toEqual([
      "customers.manage",
      "customers.view",
      "dashboard.view",
      "pos.sell",
    ]);
  });

  it("staff with no branch grant get an empty list and no current branch", async () => {
    const { body } = await me(cookies["nobranch_a"]!);
    expect(body.branches).toEqual([]);
    expect(body.currentBranch).toBeNull();
  });

  it("other organization's owner sees nothing of org A", async () => {
    const { body } = await me(cookies["owner_b"]!);
    expect(body.organization.id).toBe(orgB);
    expect(body.branches.map((b) => b.code)).toEqual(["B-MAIN"]);
  });

  it("a forged branch cookie for another org/branch is ignored", async () => {
    const cookie = `${cookies["cashier_a"]}; pharmiqo.branch=${branchIds["B-MAIN"]}`;
    const { body } = await me(cookie);
    expect(body.currentBranch?.code).toBe("A-NORTH");
  });

  it("disabling the membership revokes access on the very next request", async () => {
    const cookie = await login("manager_a");
    expect((await me(cookie)).status).toBe(200);
    await db
      .update(membership)
      .set({ status: "disabled" })
      .where(eq(membership.userId, userIds["manager_a"]!));
    try {
      expect((await me(cookie)).status).toBe(401);
    } finally {
      await db
        .update(membership)
        .set({ status: "active" })
        .where(eq(membership.userId, userIds["manager_a"]!));
    }
  });
});

describe("PUT /api/v1/me/branch", () => {
  it("switches to a granted branch, sets the cookie and writes an audit event", async () => {
    const res = await putBranch(
      req("PUT", "/api/v1/me/branch", {
        cookie: cookies["manager_a"],
        body: { branchId: branchIds["A-NORTH"] },
      }),
      noParams,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain(`pharmiqo.branch=${branchIds["A-NORTH"]}`);
    expect(res.headers.get("set-cookie")).toContain("HttpOnly");
    const events = await db
      .select()
      .from(auditEvent)
      .where(
        and(
          eq(auditEvent.action, "session.branch_switched"),
          eq(auditEvent.actorUserId, userIds["manager_a"]!),
        ),
      );
    expect(events).toHaveLength(1);
    expect(events[0]?.data).toEqual({ from: "A-MAIN", to: "A-NORTH" });
  });

  it.each([
    ["a branch not granted", "A-MAIN"],
    ["another organization's branch", "B-MAIN"],
    ["a closed branch", "A-OLD"],
  ])("cashier is refused %s with the same 403", async (_label, code) => {
    const res = await putBranch(
      req("PUT", "/api/v1/me/branch", {
        cookie: cookies["cashier_a"],
        body: { branchId: branchIds[code] },
      }),
      noParams,
    );
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("BRANCH_FORBIDDEN");
  });

  it("a random unknown branch id gets the same 403 (no existence leak)", async () => {
    const res = await putBranch(
      req("PUT", "/api/v1/me/branch", {
        cookie: cookies["cashier_a"],
        body: { branchId: crypto.randomUUID() },
      }),
      noParams,
    );
    expect(res.status).toBe(403);
  });

  it("rejects invalid input with 422 and malformed JSON with 400", async () => {
    const bad = await putBranch(
      req("PUT", "/api/v1/me/branch", { cookie: cookies["owner_a"], body: { branchId: "nope" } }),
      noParams,
    );
    expect(bad.status).toBe(422);
    const malformed = await putBranch(
      req("PUT", "/api/v1/me/branch", { cookie: cookies["owner_a"], body: "{oops" }),
      noParams,
    );
    expect(malformed.status).toBe(400);
  });

  it("rejects cross-site and origin-less cookie requests (CSRF)", async () => {
    const body = { branchId: branchIds["A-NORTH"] };
    const evil = await putBranch(
      req("PUT", "/api/v1/me/branch", {
        cookie: cookies["owner_a"],
        body,
        origin: "https://evil.example",
      }),
      noParams,
    );
    expect(evil.status).toBe(403);
    expect(((await evil.json()) as { error: { code: string } }).error.code).toBe("CSRF");
    const none = await putBranch(
      req("PUT", "/api/v1/me/branch", { cookie: cookies["owner_a"], body, origin: null }),
      noParams,
    );
    expect(none.status).toBe(403);
  });

  it("401 when signed out", async () => {
    const res = await putBranch(
      req("PUT", "/api/v1/me/branch", { body: { branchId: branchIds["A-MAIN"] } }),
      noParams,
    );
    expect(res.status).toBe(401);
  });
});

describe("permission helpers", () => {
  const ctx = { permissions: new Set(["dashboard.view"]) } as unknown as StaffContext;
  it("hasPermission / requirePermission", () => {
    expect(hasPermission(ctx, "dashboard.view")).toBe(true);
    expect(hasPermission(ctx, "users.manage")).toBe(false);
    expect(() => requirePermission(ctx, "users.manage")).toThrow(AuthError);
  });
});
