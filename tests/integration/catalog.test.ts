import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as listBrands, POST as postBrand } from "@/app/api/v1/brands/route";
import { DELETE as deleteBrand, PATCH as patchBrand } from "@/app/api/v1/brands/[id]/route";
import { GET as exportBrands } from "@/app/api/v1/brands/export/route";
import { GET as listCategories, POST as postCategory } from "@/app/api/v1/categories/route";
import {
  DELETE as deleteCategory,
  GET as getCategory,
  PATCH as patchCategory,
} from "@/app/api/v1/categories/[id]/route";
import { GET as exportCategories } from "@/app/api/v1/categories/export/route";
import { createStaff } from "@/server/auth/staff";
import { auditEvent, category } from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

const { sql, db } = openTestDb();
const PASSWORD = "Catalog-Pass-2026";
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};

type ErrBody = { error: { code: string; details?: { path: string; message: string }[] } };
type Row = {
  id: string;
  name: string;
  code?: string | null;
  description: string | null;
  updatedAt: string;
};
type List = { items: Row[]; total: number };

function req(method: string, path: string, opts: { who?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", origin: ORIGIN };
  if (opts.who) headers.cookie = cookies[opts.who]!;
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}
const errOf = async (res: Response) => (await res.json()) as ErrBody;
const newCategory = (who: string, body: unknown) =>
  postCategory(req("POST", "/api/v1/categories", { who, body }), noParams);
const newBrand = (who: string, body: unknown) =>
  postBrand(req("POST", "/api/v1/brands", { who, body }), noParams);

beforeAll(async () => {
  await resetTestDatabase();
  const orgA = (await ensureOrganization(db, { name: "A", branches: [{ code: "A1", name: "A1" }] }))
    .id;
  const orgB = (await ensureOrganization(db, { name: "B", branches: [{ code: "B1", name: "B1" }] }))
    .id;
  for (const [username, org, roleName] of [
    ["owner_a", orgA, "Owner"],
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

describe("categories", () => {
  let tablet: Row;

  it("needs catalog.manage", async () => {
    expect((await newCategory("cashier_a", { name: "X" })).status).toBe(403);
    expect(
      (await listCategories(req("GET", "/api/v1/categories", { who: "cashier_a" }), noParams))
        .status,
    ).toBe(403);
  });

  it("creates; validates name, code and description", async () => {
    const res = await newCategory("owner_a", {
      name: " Tablet ",
      code: "TAB",
      description: "Solid oral",
    });
    expect(res.status).toBe(201);
    tablet = (await res.json()) as Row;
    expect(tablet).toMatchObject({ name: "Tablet", code: "TAB", description: "Solid oral" });
    const bad = await newCategory("owner_a", {
      name: "",
      code: "has space",
      description: "x".repeat(256),
    });
    expect(bad.status).toBe(422);
    expect((await errOf(bad)).error.details!.map((d) => d.path).sort()).toEqual([
      "code",
      "description",
      "name",
    ]);
    // Optional fields may be omitted.
    expect((await newCategory("owner_a", { name: "Syrup" })).status).toBe(201);
    expect((await newCategory("owner_a", { name: "Drops", code: "" })).status).toBe(201);
  });

  it("name and code are unique per organization, ignoring case; blank codes do not clash", async () => {
    const n = await newCategory("owner_a", { name: "tablet" });
    expect((await errOf(n)).error.code).toBe("CATEGORY_NAME_TAKEN");
    const c = await newCategory("owner_a", { name: "Tabs", code: "tab" });
    expect(c.status).toBe(409);
    expect((await errOf(c)).error.code).toBe("CATEGORY_CODE_TAKEN");
    expect((await newCategory("owner_b", { name: "Tablet", code: "TAB" })).status).toBe(201);
  });

  it("is organization scoped", async () => {
    expect(
      (await getCategory(req("GET", "/", { who: "owner_b" }), idParams(tablet.id))).status,
    ).toBe(404);
    expect(
      (
        await deleteCategory(
          req("DELETE", `/api/v1/categories/${tablet.id}`, { who: "owner_b" }),
          idParams(tablet.id),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await patchCategory(
          req("PATCH", `/api/v1/categories/${tablet.id}`, {
            who: "owner_b",
            body: { name: "Taken over", expectedUpdatedAt: tablet.updatedAt },
          }),
          idParams(tablet.id),
        )
      ).status,
    ).toBe(404);
    const list = (await (
      await listCategories(req("GET", "/api/v1/categories", { who: "owner_b" }), noParams)
    ).json()) as List;
    expect(list.items.map((i) => i.name)).toEqual(["Tablet"]);
  });

  it("edits with concurrency check and audit; search and sort", async () => {
    const send = (body: unknown) =>
      patchCategory(
        req("PATCH", `/api/v1/categories/${tablet.id}`, { who: "owner_a", body }),
        idParams(tablet.id),
      );
    const ok = await send({
      name: "Tablet",
      code: "TB",
      description: "Solid oral",
      expectedUpdatedAt: tablet.updatedAt,
    });
    expect(ok.status).toBe(200);
    expect((await send({ name: "Again", expectedUpdatedAt: tablet.updatedAt })).status).toBe(409);
    const [a] = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.entityId, tablet.id), eq(auditEvent.action, "category.updated")));
    expect(a!.data).toEqual({ fields: ["code"] });
    const found = (await (
      await listCategories(
        req("GET", "/api/v1/categories?q=solid&sort=code&dir=desc", { who: "owner_a" }),
        noParams,
      )
    ).json()) as List;
    expect(found.items.map((i) => i.name)).toEqual(["Tablet"]);
    const wild = (await (
      await listCategories(req("GET", "/api/v1/categories?q=%25", { who: "owner_a" }), noParams)
    ).json()) as List;
    expect(wild.total).toBe(0);
  });

  it("delete: refused with CATEGORY_IN_USE when a row references it, else 204 with audit", async () => {
    // No product table exists yet, so simulate the M03.03 reference with a temporary FK.
    await sql.unsafe(
      `create table tmp_ref (category_id uuid references category(id) on delete restrict)`,
    );
    await sql.unsafe(`insert into tmp_ref values ('${tablet.id}')`);
    const del = () =>
      deleteCategory(
        req("DELETE", `/api/v1/categories/${tablet.id}`, { who: "owner_a" }),
        idParams(tablet.id),
      );
    const refused = await del();
    expect(refused.status).toBe(409);
    expect((await errOf(refused)).error.code).toBe("CATEGORY_IN_USE");
    await sql.unsafe(`drop table tmp_ref`);
    expect((await del()).status).toBe(204);
    expect(await db.select().from(category).where(eq(category.id, tablet.id))).toHaveLength(0);
  });

  it("exports formula-safe CSV", async () => {
    await newCategory("owner_a", { name: "+cmd", description: "@x" });
    const res = await exportCategories(
      req("GET", "/api/v1/categories/export?format=csv", { who: "owner_a" }),
      noParams,
    );
    const text = new TextDecoder().decode(new Uint8Array(await res.arrayBuffer()).slice(3));
    expect(text.split("\r\n")[0]).toBe("Category,Category Code,Description");
    expect(text).toContain("'+cmd");
    expect(text).toContain("'@x");
  });
});

describe("brands", () => {
  it("permission, validation, uniqueness, scope, edit, export and delete", async () => {
    expect((await newBrand("cashier_a", { name: "X" })).status).toBe(403);
    expect((await newBrand("owner_a", { name: "" })).status).toBe(422);
    const res = await newBrand("owner_a", { name: "Square", description: "Manufacturer" });
    expect(res.status).toBe(201);
    const b = (await res.json()) as Row;
    const dup = await newBrand("owner_a", { name: "SQUARE" });
    expect((await errOf(dup)).error.code).toBe("BRAND_NAME_TAKEN");
    expect((await newBrand("owner_b", { name: "Square" })).status).toBe(201);

    const send = (who: string, body: unknown) =>
      patchBrand(req("PATCH", `/api/v1/brands/${b.id}`, { who, body }), idParams(b.id));
    expect((await send("owner_b", { name: "Z", expectedUpdatedAt: b.updatedAt })).status).toBe(404);
    const ok = await send("owner_a", {
      name: "Square Pharma",
      description: "Manufacturer",
      expectedUpdatedAt: b.updatedAt,
    });
    expect(ok.status).toBe(200);
    expect((await send("owner_a", { name: "Q", expectedUpdatedAt: b.updatedAt })).status).toBe(409);

    const list = (await (
      await listBrands(req("GET", "/api/v1/brands?q=pharma", { who: "owner_a" }), noParams)
    ).json()) as List;
    expect(list.items.map((i) => i.name)).toEqual(["Square Pharma"]);
    const csv = await exportBrands(
      req("GET", "/api/v1/brands/export?format=csv", { who: "owner_a" }),
      noParams,
    );
    expect(new TextDecoder().decode(new Uint8Array(await csv.arrayBuffer()).slice(3))).toContain(
      "Brand,Note\r\nSquare Pharma,Manufacturer",
    );

    const del = (who: string) =>
      deleteBrand(req("DELETE", `/api/v1/brands/${b.id}`, { who }), idParams(b.id));
    expect((await del("owner_b")).status).toBe(404);
    expect((await del("owner_a")).status).toBe(204);
    const actions = (await db.select().from(auditEvent).where(eq(auditEvent.entityId, b.id))).map(
      (a) => a.action,
    );
    expect(actions).toEqual(["brand.created", "brand.updated", "brand.deleted"]);
  });
});
