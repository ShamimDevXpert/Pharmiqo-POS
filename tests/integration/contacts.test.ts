import { strFromU8, unzipSync } from "fflate";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as listContacts, POST as postContact } from "@/app/api/v1/contacts/route";
import {
  DELETE as deleteContact,
  GET as getContact,
  PATCH as patchContact,
} from "@/app/api/v1/contacts/[id]/route";
import { PUT as putStatus } from "@/app/api/v1/contacts/[id]/status/route";
import { GET as exportContacts } from "@/app/api/v1/contacts/export/route";
import { GET as listGroups, POST as postGroup } from "@/app/api/v1/customer-groups/route";
import {
  DELETE as deleteGroup,
  PATCH as patchGroup,
} from "@/app/api/v1/customer-groups/[id]/route";
import { createStaff } from "@/server/auth/staff";
import { auditEvent, contact, role, rolePermission } from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

const { sql, db } = openTestDb();
const PASSWORD = "Contacts-Pass-2026";
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};
let orgA: string;
let orgB: string;

type ErrBody = { error: { code: string; details?: { path: string; message: string }[] } };
type C = {
  id: string;
  type: string;
  code: string;
  name: string;
  displayName: string;
  mobile: string | null;
  creditLimit: number | null;
  customerGroupId: string | null;
  customerGroupName: string | null;
  isActive: boolean;
  isDefault: boolean;
  updatedAt: string;
};
type G = { id: string; name: string; discountBp: number; customerCount: number; updatedAt: string };
type List<T> = { items: T[]; total: number };

function req(method: string, path: string, opts: { cookie?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", origin: ORIGIN };
  if (opts.cookie) headers.cookie = opts.cookie;
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}
const person = (over: Record<string, unknown> = {}) => ({
  type: "customer",
  kind: "individual",
  firstName: "Rahim",
  lastName: "Uddin",
  mobile: "01712345678",
  ...over,
});
const firm = (over: Record<string, unknown> = {}) => ({
  type: "supplier",
  kind: "business",
  businessName: "Popular Pharmaceuticals",
  firstName: "Kamal",
  mobile: "01812345678",
  payTermValue: "30",
  payTermUnit: "days",
  ...over,
});
const create = (who: string, body: unknown) =>
  postContact(req("POST", "/api/v1/contacts", { cookie: cookies[who], body }), noParams);
const list = async (who: string, qs: string) => {
  const res = await listContacts(
    req("GET", `/api/v1/contacts?${qs}`, { cookie: cookies[who] }),
    noParams,
  );
  return { status: res.status, body: (await res.json()) as List<C> };
};
const read = (who: string, id: string) =>
  getContact(req("GET", `/api/v1/contacts/${id}`, { cookie: cookies[who] }), idParams(id));
const patch = (who: string, id: string, body: unknown) =>
  patchContact(
    req("PATCH", `/api/v1/contacts/${id}`, { cookie: cookies[who], body }),
    idParams(id),
  );
const del = (who: string, id: string) =>
  deleteContact(req("DELETE", `/api/v1/contacts/${id}`, { cookie: cookies[who] }), idParams(id));
const status = (who: string, id: string, body: unknown) =>
  putStatus(
    req("PUT", `/api/v1/contacts/${id}/status`, { cookie: cookies[who], body }),
    idParams(id),
  );
const newGroup = (who: string, body: unknown) =>
  postGroup(req("POST", "/api/v1/customer-groups", { cookie: cookies[who], body }), noParams);
const errOf = async (res: Response) => (await res.json()) as ErrBody;
/** Body for PATCH built from a contact as stored (strings, like the form sends). */
const editBody = (c: C & Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  type: c.type,
  kind: c.kind,
  code: c.code,
  prefix: c.prefix ?? "",
  firstName: c.firstName ?? "",
  middleName: c.middleName ?? "",
  lastName: c.lastName ?? "",
  businessName: c.businessName ?? "",
  mobile: c.mobile ?? "",
  alternateNumber: c.alternateNumber ?? "",
  email: c.email ?? "",
  taxNumber: c.taxNumber ?? "",
  address: c.address ?? "",
  payTermValue: c.payTermValue === null ? "" : String(c.payTermValue),
  payTermUnit: c.payTermUnit ?? "",
  creditLimit: c.creditLimit === null ? "" : (Number(c.creditLimit) / 100).toFixed(2),
  customerGroupId: c.customerGroupId ?? "",
  expectedUpdatedAt: c.updatedAt,
  ...over,
});

beforeAll(async () => {
  await resetTestDatabase();
  orgA = (await ensureOrganization(db, { name: "A", branches: [{ code: "A1", name: "A1" }] })).id;
  orgB = (await ensureOrganization(db, { name: "B", branches: [{ code: "B1", name: "B1" }] })).id;
  const [clerk] = await db
    .insert(role)
    .values({ organizationId: orgA, name: "Supplier Clerk" })
    .returning();
  await db.insert(rolePermission).values([
    { roleId: clerk!.id, permission: "suppliers.view" },
    { roleId: clerk!.id, permission: "suppliers.manage" },
  ]);
  for (const [username, org, roleName] of [
    ["owner_a", orgA, "Owner"],
    ["clerk_a", orgA, "Supplier Clerk"],
    ["cashier_a", orgA, "Cashier"],
    ["owner_b", orgB, "Owner"],
  ] as const) {
    await createStaff({
      organizationId: org,
      name: username,
      email: `${username}@example.test`,
      username,
      password: PASSWORD,
      roleName,
      allBranches: true,
    });
    const res = await authPost(
      "/sign-in/username",
      { username, password: PASSWORD },
      { ip: freshIp() },
    );
    cookies[username] = cookieFrom(res);
  }
});

afterAll(async () => {
  await sql.end();
});

describe("walk-in customer", () => {
  it("exists once per organization, also after re-running the bootstrap", async () => {
    await ensureOrganization(db, { name: "A", branches: [] });
    const rows = await db
      .select()
      .from(contact)
      .where(and(eq(contact.organizationId, orgA), eq(contact.isDefault, true)));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: "customer", code: "WALK-IN", isActive: true });
  });

  it("cannot be edited, deactivated or deleted", async () => {
    const { body } = await list("owner_a", "side=customer&q=WALK-IN");
    const w = body.items[0]!;
    expect(w.isDefault).toBe(true);
    const full = (await (await read("owner_a", w.id)).json()) as C & Record<string, unknown>;
    const r1 = await patch(
      "owner_a",
      w.id,
      editBody(full, { firstName: "X", mobile: "01712345678" }),
    );
    expect(r1.status).toBe(409);
    expect((await errOf(r1)).error.code).toBe("SYSTEM_CONTACT");
    const r2 = await status("owner_a", w.id, { active: false, expectedUpdatedAt: w.updatedAt });
    expect((await errOf(r2)).error.code).toBe("SYSTEM_CONTACT");
    const r3 = await del("owner_a", w.id);
    expect((await errOf(r3)).error.code).toBe("SYSTEM_CONTACT");
    // The database refuses a second default or an inactive default too.
    await expect(
      db.insert(contact).values({
        organizationId: orgA,
        type: "customer",
        code: "WALK-IN-2",
        firstName: "Second",
        isDefault: true,
      }),
    ).rejects.toThrow();
    await expect(
      db.update(contact).set({ isActive: false }).where(eq(contact.id, w.id)),
    ).rejects.toThrow();
  });
});

describe("permissions by contact type", () => {
  it("supplier clerk: suppliers only; customers are invisible (404) and forbidden", async () => {
    expect((await list("clerk_a", "side=supplier")).status).toBe(200);
    expect((await list("clerk_a", "side=customer")).status).toBe(403);
    expect((await create("clerk_a", person())).status).toBe(403);
    expect((await create("clerk_a", firm({ type: "both" }))).status).toBe(403);
    const cust = (await (await create("owner_a", person({ firstName: "Hidden" }))).json()) as C;
    expect((await read("clerk_a", cust.id)).status).toBe(404);
    expect((await del("clerk_a", cust.id)).status).toBe(404);
  });

  it("cashier: adds customers, cannot see suppliers or make a customer a supplier", async () => {
    expect((await list("cashier_a", "side=supplier")).status).toBe(403);
    expect((await create("cashier_a", firm())).status).toBe(403);
    const res = await create("cashier_a", person({ firstName: "Karim" }));
    expect(res.status).toBe(201);
    const c = (await (await read("cashier_a", ((await res.json()) as C).id)).json()) as C &
      Record<string, unknown>;
    expect((await patch("cashier_a", c.id, editBody(c, { type: "both" }))).status).toBe(403);
    // A "both" contact needs both manage permissions.
    const both = (await (
      await create("owner_a", firm({ type: "both", businessName: "B1" }))
    ).json()) as C;
    expect((await del("cashier_a", both.id)).status).toBe(403);
    expect((await read("cashier_a", both.id)).status).toBe(200);
  });

  it("another organization's contact is 404 everywhere", async () => {
    const c = (await (await create("owner_b", person({ firstName: "Bee" }))).json()) as C;
    expect((await read("owner_a", c.id)).status).toBe(404);
    expect((await del("owner_a", c.id)).status).toBe(404);
    expect(
      (await status("owner_a", c.id, { active: false, expectedUpdatedAt: c.updatedAt })).status,
    ).toBe(404);
    expect((await read("owner_a", "not-a-uuid")).status).toBe(404);
  });
});

describe("validation", () => {
  it("names by kind, mobile, pay term pairs and customer-only fields", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [person({ firstName: "" }), "firstName"],
      [firm({ businessName: "" }), "businessName"],
      [person({ mobile: "" }), "mobile"],
      [person({ mobile: "12345" }), "mobile"],
      [person({ email: "nope" }), "email"],
      [person({ payTermValue: "30" }), "payTermUnit"],
      [person({ payTermValue: "0", payTermUnit: "days" }), "payTermValue"],
      [person({ payTermValue: "3651", payTermUnit: "days" }), "payTermValue"],
      [person({ creditLimit: "-5" }), "creditLimit"],
      [person({ creditLimit: "10.555" }), "creditLimit"],
      [firm({ creditLimit: "1000" }), "creditLimit"],
      [firm({ customerGroupId: "6f1b0a52-6f3a-4d55-9d38-5c6f0b1f2a11" }), "customerGroupId"],
      [person({ code: "has space" }), "code"],
      [person({ type: "vendor" }), "type"],
    ];
    for (const [body, path] of cases) {
      const res = await create("owner_a", body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect((await errOf(res)).error.details!.map((d) => d.path)).toContain(path);
    }
  });

  it("reports every invalid field at once, even when a transform fails", async () => {
    const res = await create(
      "owner_a",
      person({ firstName: "", mobile: "123", creditLimit: "-1" }),
    );
    expect(res.status).toBe(422);
    expect((await errOf(res)).error.details!.map((d) => d.path).sort()).toEqual([
      "creditLimit",
      "firstName",
      "mobile",
    ]);
  });

  it("credit limit is stored as poisha; mobile keeps its leading zero", async () => {
    const res = await create(
      "owner_a",
      person({ firstName: "Credit", creditLimit: "1,250.50", mobile: "017-1234 5679" }),
    );
    expect(res.status).toBe(201);
    const c = (await res.json()) as C;
    expect(c.creditLimit).toBe(125050);
    expect(c.mobile).toBe("01712345679");
  });

  it("the database enforces the same rules", async () => {
    await expect(
      db.insert(contact).values({
        organizationId: orgA,
        type: "supplier",
        kind: "individual",
        code: "DB1",
        firstName: "S",
        mobile: "01712345678",
        creditLimit: 100,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(contact).values({
        organizationId: orgA,
        type: "customer",
        kind: "business",
        code: "DB2",
        firstName: "No business name",
        mobile: "01712345678",
      }),
    ).rejects.toThrow();
  });
});

describe("contact ID", () => {
  it("auto-generates CO#### without duplicates under concurrent creates", async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => create("owner_a", person({ firstName: `Con${i}` }))),
    );
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(201));
    const codes = await Promise.all(results.map(async (r) => ((await r.json()) as C).code));
    expect(new Set(codes).size).toBe(6);
    for (const code of codes) expect(code).toMatch(/^CO\d{4}$/);
  });

  it("a typed ID is unique per organization, ignoring case", async () => {
    expect((await create("owner_a", person({ code: "VIP-1" }))).status).toBe(201);
    const dup = await create("owner_a", person({ code: "vip-1" }));
    expect(dup.status).toBe(409);
    expect((await errOf(dup)).error.code).toBe("CONTACT_ID_TAKEN");
    expect((await create("owner_b", person({ code: "VIP-1" }))).status).toBe(201);
  });
});

describe("lists, edit, status, delete", () => {
  it("a 'both' contact is in both lists; filters and search work", async () => {
    const both = (await (
      await create("owner_a", firm({ type: "both", businessName: "Both Traders" }))
    ).json()) as C;
    const s = await list("owner_a", "side=supplier&q=Both%20Traders");
    const c = await list("owner_a", "side=customer&q=Both%20Traders");
    expect(s.body.items.map((i) => i.id)).toEqual([both.id]);
    expect(c.body.items.map((i) => i.id)).toEqual([both.id]);
    expect((await list("owner_a", "side=supplier&q=Rahim")).body.total).toBe(0);
    // LIKE wildcards are literal.
    expect((await list("owner_a", "side=customer&q=%25")).body.total).toBe(0);
    expect((await list("owner_a", "side=bogus")).status).toBe(422);
  });

  it("edits with optimistic concurrency and audits field names only", async () => {
    const created = (await (
      await create("owner_a", person({ firstName: "Edit", email: "edit@example.test" }))
    ).json()) as C;
    const c = (await (await read("owner_a", created.id)).json()) as C & Record<string, unknown>;
    const ok = await patch(
      "owner_a",
      c.id,
      editBody(c, { lastName: "Changed", creditLimit: "500" }),
    );
    expect(ok.status).toBe(200);
    const after = (await ok.json()) as C;
    expect(after.creditLimit).toBe(50000);
    const stale = await patch("owner_a", c.id, editBody(c, { lastName: "Again" }));
    expect(stale.status).toBe(409);
    expect((await errOf(stale)).error.code).toBe("STALE");
    const [audit] = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.entityId, c.id), eq(auditEvent.action, "contact.updated")));
    expect(audit!.data).toEqual({ fields: ["lastName", "creditLimit"] });
  });

  it("changing to supplier drops customer-only fields", async () => {
    const g = (await (
      await newGroup("owner_a", { name: "Drop", discountPercent: "1" })
    ).json()) as G;
    const created = (await (
      await create(
        "owner_a",
        firm({ type: "both", businessName: "Shift", customerGroupId: g.id, creditLimit: "10" }),
      )
    ).json()) as C;
    expect(created.customerGroupId).toBe(g.id);
    const c = (await (await read("owner_a", created.id)).json()) as C & Record<string, unknown>;
    // The form sends empty customer fields for a supplier.
    const res = await patch(
      "owner_a",
      c.id,
      editBody(c, { type: "supplier", creditLimit: "", customerGroupId: "" }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ creditLimit: null, customerGroupId: null });
  });

  it("deactivates and activates with audit; status filter", async () => {
    const c = (await (await create("owner_a", person({ firstName: "Sleepy" }))).json()) as C;
    const off = await status("owner_a", c.id, { active: false, expectedUpdatedAt: c.updatedAt });
    expect(off.status).toBe(200);
    const offBody = (await off.json()) as C;
    expect(offBody.isActive).toBe(false);
    const inactive = await list("owner_a", "side=customer&status=inactive");
    expect(inactive.body.items.map((i) => i.id)).toEqual([c.id]);
    expect(
      (await status("owner_a", c.id, { active: true, expectedUpdatedAt: c.updatedAt })).status,
    ).toBe(409);
    const on = await status("owner_a", c.id, {
      active: true,
      expectedUpdatedAt: offBody.updatedAt,
    });
    expect(on.status).toBe(200);
    const actions = (await db.select().from(auditEvent).where(eq(auditEvent.entityId, c.id))).map(
      (a) => a.action,
    );
    expect(actions).toEqual(["contact.created", "contact.deactivated", "contact.activated"]);
  });

  it("deletes with audit", async () => {
    const c = (await (await create("owner_a", person({ firstName: "Gone" }))).json()) as C;
    expect((await del("owner_a", c.id)).status).toBe(204);
    expect((await read("owner_a", c.id)).status).toBe(404);
    const [a] = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.entityId, c.id), eq(auditEvent.action, "contact.deleted")));
    expect(a).toBeDefined();
  });
});

describe("customer groups", () => {
  it("only customer_groups.manage may use them", async () => {
    expect(
      (
        await listGroups(
          req("GET", "/api/v1/customer-groups", { cookie: cookies["cashier_a"] }),
          noParams,
        )
      ).status,
    ).toBe(403);
    expect((await newGroup("clerk_a", { name: "X", discountPercent: "1" })).status).toBe(403);
  });

  it("validates discount and unique names (case-insensitive, per organization)", async () => {
    const ok = await newGroup("owner_a", { name: "Regular", discountPercent: "5.5" });
    expect(ok.status).toBe(201);
    expect(((await ok.json()) as G).discountBp).toBe(550);
    const dup = await newGroup("owner_a", { name: "regular", discountPercent: "1" });
    expect((await errOf(dup)).error.code).toBe("GROUP_NAME_TAKEN");
    expect((await newGroup("owner_b", { name: "Regular", discountPercent: "1" })).status).toBe(201);
    for (const bad of ["100.01", "12.345", "-1", "abc"]) {
      expect((await newGroup("owner_a", { name: `G${bad}`, discountPercent: bad })).status).toBe(
        422,
      );
    }
    expect((await newGroup("owner_a", { name: "", discountPercent: "1" })).status).toBe(422);
  });

  it("assigns customers, filters by group, refuses another organization's group", async () => {
    const g = (await (
      await newGroup("owner_a", { name: "VIP", discountPercent: "10" })
    ).json()) as G;
    const gB = (await (
      await newGroup("owner_b", { name: "VIP", discountPercent: "10" })
    ).json()) as G;
    const c = (await (
      await create("owner_a", person({ firstName: "Grouped", customerGroupId: g.id }))
    ).json()) as C;
    expect(c.customerGroupName).toBe("VIP");
    const foreign = await create("owner_a", person({ customerGroupId: gB.id }));
    expect(foreign.status).toBe(422);
    expect((await errOf(foreign)).error.details![0]!.path).toBe("customerGroupId");
    // Composite FK: even a direct write cannot link across organizations.
    await expect(
      db.update(contact).set({ customerGroupId: gB.id }).where(eq(contact.id, c.id)),
    ).rejects.toThrow();
    const filtered = await list("owner_a", `side=customer&group=${g.id}`);
    expect(filtered.body.items.map((i) => i.id)).toEqual([c.id]);
    const none = await list("owner_a", "side=customer&group=none");
    expect(none.body.items.some((i) => i.id === c.id)).toBe(false);

    // In use → refused; after moving the customer out → deleted with audit.
    const inUse = await deleteGroup(
      req("DELETE", `/api/v1/customer-groups/${g.id}`, { cookie: cookies["owner_a"] }),
      idParams(g.id),
    );
    expect((await errOf(inUse)).error.code).toBe("GROUP_IN_USE");
    const full = (await (await read("owner_a", c.id)).json()) as C & Record<string, unknown>;
    expect((await patch("owner_a", c.id, editBody(full, { customerGroupId: "" }))).status).toBe(
      200,
    );
    const gone = await deleteGroup(
      req("DELETE", `/api/v1/customer-groups/${g.id}`, { cookie: cookies["owner_a"] }),
      idParams(g.id),
    );
    expect(gone.status).toBe(204);
  });

  it("edits with concurrency check and audits discount changes", async () => {
    const g = (await (
      await newGroup("owner_a", { name: "Edit Me", discountPercent: "2" })
    ).json()) as G;
    const send = (body: unknown) =>
      patchGroup(
        req("PATCH", `/api/v1/customer-groups/${g.id}`, { cookie: cookies["owner_a"], body }),
        idParams(g.id),
      );
    const ok = await send({ name: "Edited", discountPercent: "3", expectedUpdatedAt: g.updatedAt });
    expect(ok.status).toBe(200);
    expect(
      (await send({ name: "Again", discountPercent: "4", expectedUpdatedAt: g.updatedAt })).status,
    ).toBe(409);
    const [a] = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.entityId, g.id), eq(auditEvent.action, "customer_group.updated")));
    expect(a!.data).toEqual({ fields: ["name", "discountBp"], discountBp: { from: 200, to: 300 } });
  });
});

describe("exports", () => {
  it("CSV is formula-safe, keeps mobile text and covers customer columns", async () => {
    await create(
      "owner_a",
      firm({ type: "both", businessName: "=HYPERLINK(1)", mobile: "01900000001" }),
    );
    const res = await exportContacts(
      req("GET", "/api/v1/contacts/export?side=customer&format=csv&q=HYPERLINK", {
        cookie: cookies["owner_a"],
      }),
      noParams,
    );
    expect(res.status).toBe(200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes.slice(3));
    const [header, row] = text.split("\r\n");
    expect(header).toContain("Credit Limit,Customer Group");
    expect(row).toContain("'=HYPERLINK(1)");
    expect(row).toContain("01900000001");
    expect(row).toContain("30 Days");
  });

  it("XLSX opens and supplier export omits customer columns; clerk cannot export customers", async () => {
    const res = await exportContacts(
      req("GET", "/api/v1/contacts/export?side=supplier&format=xlsx", {
        cookie: cookies["owner_a"],
      }),
      noParams,
    );
    expect(res.status).toBe(200);
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain("Both Traders");
    expect(sheet).not.toContain("Credit Limit");
    expect(sheet).not.toContain("<f>");
    const denied = await exportContacts(
      req("GET", "/api/v1/contacts/export?side=customer&format=csv", {
        cookie: cookies["clerk_a"],
      }),
      noParams,
    );
    expect(denied.status).toBe(403);
  });
});
