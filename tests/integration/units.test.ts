import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as listUnits, POST as postUnit } from "@/app/api/v1/units/route";
import {
  DELETE as deleteUnit,
  GET as getUnit,
  PATCH as patchUnit,
} from "@/app/api/v1/units/[id]/route";
import { GET as exportUnits } from "@/app/api/v1/units/export/route";
import { createStaff } from "@/server/auth/staff";
import { auditEvent, unit } from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

const { sql, db } = openTestDb();
const PASSWORD = "Units-Pass-2026";
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};
let orgA: string;

type ErrBody = { error: { code: string; details?: { path: string; message: string }[] } };
type U = {
  id: string;
  name: string;
  shortName: string;
  allowDecimal: boolean;
  baseUnitId: string | null;
  baseUnitShortName: string | null;
  baseMultiplier: number | null;
  derivedCount: number;
  updatedAt: string;
};

function req(method: string, path: string, opts: { cookie?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", origin: ORIGIN };
  if (opts.cookie) headers.cookie = opts.cookie;
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}
const body = (over: Record<string, unknown> = {}) => ({
  name: "Piece",
  shortName: "Pc",
  allowDecimal: false,
  baseUnitId: "",
  baseMultiplier: "",
  ...over,
});
const create = (who: string, b: unknown) =>
  postUnit(req("POST", "/api/v1/units", { cookie: cookies[who], body: b }), noParams);
const made = async (who: string, b: unknown) => {
  const res = await create(who, b);
  expect(res.status).toBe(201);
  return (await res.json()) as U;
};
const patch = (who: string, id: string, b: unknown) =>
  patchUnit(req("PATCH", `/api/v1/units/${id}`, { cookie: cookies[who], body: b }), idParams(id));
const del = (who: string, id: string) =>
  deleteUnit(req("DELETE", `/api/v1/units/${id}`, { cookie: cookies[who] }), idParams(id));
const errOf = async (res: Response) => (await res.json()) as ErrBody;

let piece: U;
let strip: U;

beforeAll(async () => {
  await resetTestDatabase();
  orgA = (await ensureOrganization(db, { name: "A", branches: [{ code: "A1", name: "A1" }] })).id;
  const orgB = (await ensureOrganization(db, { name: "B", branches: [{ code: "B1", name: "B1" }] }))
    .id;
  for (const [username, org, roleName] of [
    ["owner_a", orgA, "Owner"],
    ["manager_a", orgA, "Manager"],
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

describe("units", () => {
  it("catalog.manage only: manager yes, cashier no", async () => {
    expect((await create("cashier_a", body())).status).toBe(403);
    expect(
      (await listUnits(req("GET", "/api/v1/units", { cookie: cookies["cashier_a"] }), noParams))
        .status,
    ).toBe(403);
    piece = await made("manager_a", body());
    expect(piece).toMatchObject({ name: "Piece", baseUnitId: null, derivedCount: 0 });
  });

  it("validates fields and reports them together", async () => {
    const res = await create("owner_a", body({ name: "", shortName: "", baseMultiplier: "1.5" }));
    expect(res.status).toBe(422);
    expect((await errOf(res)).error.details!.map((d) => d.path).sort()).toEqual([
      "baseMultiplier",
      "name",
      "shortName",
    ]);
    const cases: [Record<string, unknown>, string][] = [
      [body({ name: "X1", baseMultiplier: "10" }), "baseUnitId"],
      [body({ name: "X2", baseUnitId: piece.id }), "baseMultiplier"],
      [body({ name: "X3", baseUnitId: piece.id, baseMultiplier: "1" }), "baseMultiplier"],
      [body({ name: "X4", baseUnitId: piece.id, baseMultiplier: "100001" }), "baseMultiplier"],
      [body({ name: "X5", baseUnitId: "nope", baseMultiplier: "10" }), "baseUnitId"],
      [body({ name: "X6", allowDecimal: "yes" }), "allowDecimal"],
    ];
    for (const [b, path] of cases) {
      const r = await create("owner_a", b);
      expect(r.status, JSON.stringify(b)).toBe(422);
      expect((await errOf(r)).error.details!.map((d) => d.path)).toContain(path);
    }
  });

  it("names are unique per organization, ignoring case", async () => {
    const dup = await create("owner_a", body({ name: "piece" }));
    expect(dup.status).toBe(409);
    expect((await errOf(dup)).error.code).toBe("UNIT_NAME_TAKEN");
    expect((await create("owner_b", body())).status).toBe(201);
  });

  it("multiple of a base unit: no chains, no other organization's unit", async () => {
    strip = await made(
      "owner_a",
      body({ name: "Strip", shortName: "Strp", baseUnitId: piece.id, baseMultiplier: "10" }),
    );
    expect(strip).toMatchObject({ baseMultiplier: 10, baseUnitShortName: "Pc" });
    const chain = await create(
      "owner_a",
      body({ name: "Box", shortName: "Bx", baseUnitId: strip.id, baseMultiplier: "10" }),
    );
    expect(chain.status).toBe(422);
    expect((await errOf(chain)).error.details![0]!.path).toBe("baseUnitId");
    const foreign = await create(
      "owner_b",
      body({ name: "Foreign", baseUnitId: piece.id, baseMultiplier: "5" }),
    );
    expect(foreign.status).toBe(422);
    // Database: composite FK and checks hold for direct writes too.
    const [bUnit] = await db.select().from(unit).where(eq(unit.name, "Piece")).limit(2);
    const other = (await db.select().from(unit).where(eq(unit.name, "Piece"))).find(
      (u) => u.organizationId !== orgA,
    )!;
    expect(bUnit).toBeDefined();
    await expect(
      db.update(unit).set({ baseUnitId: other.id, baseMultiplier: 5 }).where(eq(unit.id, strip.id)),
    ).rejects.toThrow();
    await expect(
      db.update(unit).set({ baseUnitId: strip.id, baseMultiplier: 2 }).where(eq(unit.id, strip.id)),
    ).rejects.toThrow();
    await expect(
      db.update(unit).set({ baseMultiplier: null }).where(eq(unit.id, strip.id)),
    ).rejects.toThrow();
  });

  it("a base unit cannot become a multiple or be deleted while units depend on it", async () => {
    const fresh = (await (
      await getUnit(req("GET", "/", { cookie: cookies["owner_a"] }), idParams(piece.id))
    ).json()) as U;
    expect(fresh.derivedCount).toBe(1);
    const gram = await made("owner_a", body({ name: "Gram", shortName: "g", allowDecimal: true }));
    const res = await patch(
      "owner_a",
      piece.id,
      body({ baseUnitId: gram.id, baseMultiplier: "2", expectedUpdatedAt: fresh.updatedAt }),
    );
    expect(res.status).toBe(422);
    const self = await patch(
      "owner_a",
      gram.id,
      body({
        name: "Gram",
        shortName: "g",
        baseUnitId: gram.id,
        baseMultiplier: "2",
        expectedUpdatedAt: gram.updatedAt,
      }),
    );
    expect(self.status).toBe(422);
    const inUse = await del("owner_a", piece.id);
    expect(inUse.status).toBe(409);
    expect((await errOf(inUse)).error.code).toBe("UNIT_IN_USE");
  });

  it("edits with concurrency check and audit; then delete", async () => {
    const ok = await patch(
      "owner_a",
      strip.id,
      body({
        name: "Strip",
        shortName: "Strp",
        baseUnitId: piece.id,
        baseMultiplier: "15",
        expectedUpdatedAt: strip.updatedAt,
      }),
    );
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as U).baseMultiplier).toBe(15);
    const stale = await patch(
      "owner_a",
      strip.id,
      body({ name: "Strip2", expectedUpdatedAt: strip.updatedAt }),
    );
    expect((await errOf(stale)).error.code).toBe("STALE");
    const [a] = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.entityId, strip.id), eq(auditEvent.action, "unit.updated")));
    expect(a!.data).toEqual({ fields: ["baseMultiplier"], baseMultiplier: { from: 10, to: 15 } });
    expect((await del("owner_b", strip.id)).status).toBe(404);
    expect((await del("owner_a", strip.id)).status).toBe(204);
    expect((await del("owner_a", piece.id)).status).toBe(204);
  });

  it("exports CSV with formula-safe names", async () => {
    await made("owner_a", body({ name: "=SUM(1)", shortName: "x" }));
    const res = await exportUnits(
      req("GET", "/api/v1/units/export?format=csv", { cookie: cookies["owner_a"] }),
      noParams,
    );
    const text = new TextDecoder().decode(new Uint8Array(await res.arrayBuffer()).slice(3));
    expect(text.split("\r\n")[0]).toBe("Name,Short name,Allow decimal,Multiple of,Base unit");
    expect(text).toContain("'=SUM(1)");
  });
});
