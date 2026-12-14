import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { account, branch, membership, organization, session, user } from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { createStaff } from "@/server/auth/staff";
import { openTestDb, resetTestDatabase } from "../support/db";
import { authGet, authPost, cookieFrom, freshIp } from "../support/auth-http";

const { sql, db } = openTestDb();
const PASSWORD = "Correct-Horse-9";
let orgId: string;
let cashierId: string;

beforeAll(async () => {
  await resetTestDatabase();
  const org = await ensureOrganization(db, {
    name: "Auth Test Pharmacy",
    branches: [{ code: "MAIN", name: "Main" }],
  });
  orgId = org.id;
  const u = await createStaff({
    organizationId: orgId,
    name: "Rina Cashier",
    email: "Rina.Cashier@example.test",
    username: "Rina",
    password: PASSWORD,
    roleName: "Cashier",
    allBranches: true,
  });
  cashierId = u.id;
});

afterAll(async () => {
  await sql.end();
});

async function signIn(username: string, password: string, ip = freshIp()) {
  return authPost("/sign-in/username", { username, password }, { ip });
}

describe("sign-in", () => {
  it("accepts username (case-insensitive) and issues a session cookie", async () => {
    const ip = freshIp();
    const res = await signIn("rina", PASSWORD, ip);
    expect(res.status).toBe(200);
    const cookie = cookieFrom(res);
    expect(cookie).toContain("pharmiqo.session_token=");
    const me = await authGet("/get-session", { ip, cookie });
    const body = (await me.json()) as { user: { id: string; email: string } } | null;
    expect(body?.user.id).toBe(cashierId);
    expect(body?.user.email).toBe("rina.cashier@example.test");
  });

  it("accepts e-mail", async () => {
    const res = await authPost(
      "/sign-in/email",
      { email: "rina.cashier@example.test", password: PASSWORD },
      { ip: freshIp() },
    );
    expect(res.status).toBe(200);
  });

  it("rejects a wrong password and an unknown user with the same status, and creates no session", async () => {
    const before = await db.select().from(session).where(eq(session.userId, cashierId));
    const wrong = await signIn("rina", "not-the-password");
    const unknown = await signIn("nobody", "not-the-password");
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    const after = await db.select().from(session).where(eq(session.userId, cashierId));
    expect(after.length).toBe(before.length);
  });

  it("stores only a password hash", async () => {
    const [acc] = await db.select().from(account).where(eq(account.userId, cashierId));
    expect(acc?.password).toBeTruthy();
    expect(acc?.password).not.toContain(PASSWORD);
  });

  it("rate-limits repeated attempts from one client (11th within a minute → 429)", async () => {
    const ip = freshIp();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await signIn("rina", "wrong-password", ip)).status);
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(statuses[10]).toBe(429);
    // even the correct password is refused while limited
    expect((await signIn("rina", PASSWORD, ip)).status).toBe(429);
  });
});

describe("no public sign-up", () => {
  it("rejects sign-up and creates no user", async () => {
    const res = await authPost(
      "/sign-up/email",
      { name: "Intruder", email: "intruder@example.test", password: "Intruder-123" },
      { ip: freshIp() },
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
    const rows = await db.select().from(user).where(eq(user.email, "intruder@example.test"));
    expect(rows).toHaveLength(0);
  });
});

describe("session lifecycle", () => {
  it("sign-out deletes the session and the cookie no longer works", async () => {
    const ip = freshIp();
    const cookie = cookieFrom(await signIn("rina", PASSWORD, ip));
    const out = await authPost("/sign-out", {}, { ip, cookie });
    expect(out.status).toBe(200);
    const me = await authGet("/get-session", { ip, cookie });
    expect(await me.json()).toBeNull();
  });

  it("a revoked session (row deleted by a manager) is denied immediately", async () => {
    const ip = freshIp();
    const cookie = cookieFrom(await signIn("rina", PASSWORD, ip));
    await db.delete(session).where(eq(session.userId, cashierId));
    expect(await (await authGet("/get-session", { ip, cookie })).json()).toBeNull();
  });

  it("an expired session is denied", async () => {
    const ip = freshIp();
    const cookie = cookieFrom(await signIn("rina", PASSWORD, ip));
    await db
      .update(session)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(session.userId, cashierId));
    expect(await (await authGet("/get-session", { ip, cookie })).json()).toBeNull();
  });

  it("a disabled staff member cannot sign in", async () => {
    await db.update(membership).set({ status: "disabled" }).where(eq(membership.userId, cashierId));
    try {
      await db.delete(session).where(eq(session.userId, cashierId));
      const res = await signIn("rina", PASSWORD);
      expect(res.status).toBe(403);
      expect(((await res.json()) as { code?: string }).code).toBe("ACCOUNT_DISABLED");
      expect(
        res.headers
          .getSetCookie()
          .some((c) => c.startsWith("pharmiqo.session_token=") && !c.includes("Max-Age=0")),
      ).toBe(false);
      const rows = await db.select().from(session).where(eq(session.userId, cashierId));
      expect(rows).toHaveLength(0);
    } finally {
      await db.update(membership).set({ status: "active" }).where(eq(membership.userId, cashierId));
    }
  });
});

describe("createStaff", () => {
  it("rolls back the login when the role does not exist", async () => {
    await expect(
      createStaff({
        organizationId: orgId,
        name: "Ghost",
        email: "ghost@example.test",
        username: "ghost",
        password: "Ghost-12345",
        roleName: "No Such Role",
      }),
    ).rejects.toThrow(/not found/);
    expect(await db.select().from(user).where(eq(user.email, "ghost@example.test"))).toHaveLength(
      0,
    );
  });

  it("rolls back the login when granted another organization's branch", async () => {
    const other = await ensureOrganization(db, {
      name: "Other Org",
      branches: [{ code: "X1", name: "X" }],
    });
    const [foreign] = await db.select().from(branch).where(eq(branch.organizationId, other.id));
    await expect(
      createStaff({
        organizationId: orgId,
        name: "Cross",
        email: "cross@example.test",
        username: "cross",
        password: "Cross-12345",
        roleName: "Cashier",
        branchIds: [foreign!.id],
      }),
    ).rejects.toThrow();
    expect(await db.select().from(user).where(eq(user.email, "cross@example.test"))).toHaveLength(
      0,
    );
    const orgs = await db.select().from(organization);
    expect(orgs.length).toBeGreaterThanOrEqual(2);
  });

  it.each(["ab", "has-dash", "has space", "x".repeat(33)])(
    "rejects invalid username %j before creating anything",
    async (uname) => {
      await expect(
        createStaff({
          organizationId: orgId,
          name: "Bad",
          email: `bad${uname.length}@example.test`,
          username: uname,
          password: "Bad-123456",
          roleName: "Cashier",
        }),
      ).rejects.toThrow(/Username must be/);
    },
  );

  it("rejects a duplicate username", async () => {
    await expect(
      createStaff({
        organizationId: orgId,
        name: "Dup",
        email: "dup@example.test",
        username: "RINA",
        password: "Dup-123456",
        roleName: "Cashier",
      }),
    ).rejects.toThrow();
  });
});
