import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DELETE as deleteBrand } from "@/app/api/v1/brands/[id]/route";
import { POST as postBrand } from "@/app/api/v1/brands/route";
import { DELETE as deleteCategory } from "@/app/api/v1/categories/[id]/route";
import { POST as postCategory } from "@/app/api/v1/categories/route";
import { GET as exportProducts } from "@/app/api/v1/products/export/route";
import {
  DELETE as deleteProduct,
  GET as getProduct,
  PATCH as patchProduct,
} from "@/app/api/v1/products/[id]/route";
import { PUT as putStatus } from "@/app/api/v1/products/[id]/status/route";
import { GET as listProducts, POST as postProduct } from "@/app/api/v1/products/route";
import { DELETE as deleteUnit, PATCH as patchUnit } from "@/app/api/v1/units/[id]/route";
import { POST as postUnit } from "@/app/api/v1/units/route";
import { gtinCheckDigit } from "@/lib/barcode";
import { createStaff } from "@/server/auth/staff";
import {
  auditEvent,
  product,
  productBarcode,
  productPack,
  role,
  rolePermission,
} from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

const { sql, db } = openTestDb();
const PASSWORD = "Product-Pass-2026";
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};

type ErrBody = { error: { code: string; details?: { path: string; message: string }[] } };
type P = {
  id: string;
  name: string;
  sku: string;
  strength: string | null;
  unitId: string;
  unitShortName: string;
  categoryName: string | null;
  brandName: string | null;
  alertQuantity: number | null;
  costVisible: boolean;
  purchasePrice: number | null;
  sellingPrice: number;
  isActive: boolean;
  packs: { unitId: string; unitName: string; quantity: number }[];
  barcodes: string[];
  updatedAt: string;
};
type List = { items: P[]; total: number };
type Named = { id: string; updatedAt: string };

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
const paths = async (res: Response) => (await errOf(res)).error.details!.map((d) => d.path).sort();
const create = (who: string, body: unknown) =>
  postProduct(req("POST", "/api/v1/products", { who, body }), noParams);
const patch = (who: string, id: string, body: unknown) =>
  patchProduct(req("PATCH", `/api/v1/products/${id}`, { who, body }), idParams(id));
const fetchOne = (who: string, id: string) =>
  getProduct(req("GET", `/api/v1/products/${id}`, { who }), idParams(id));
const list = async (who: string, query = "") =>
  (await (
    await listProducts(req("GET", `/api/v1/products${query}`, { who }), noParams)
  ).json()) as List;
const make = async <T>(
  post: (r: Request, p: typeof noParams) => Promise<Response>,
  path: string,
  who: string,
  body: unknown,
) => {
  const res = await post(req("POST", path, { who, body }), noParams);
  expect(res.status).toBe(201);
  return (await res.json()) as T;
};
const ean13 = (body12: string) => body12 + gtinCheckDigit(body12);

const ids = {} as {
  tablet: Named;
  strip: Named;
  box: Named;
  bottle: Named;
  catA: Named;
  brandA: Named;
  unitB: Named;
  catB: Named;
  brandB: Named;
};
/** A valid add-product body; override per test. */
const body = (over: Record<string, unknown> = {}) => ({
  name: "Napa",
  genericName: "Paracetamol",
  strength: "500 mg",
  sku: "",
  barcodeType: "c128",
  unitId: ids.tablet.id,
  categoryId: ids.catA.id,
  brandId: ids.brandA.id,
  alertQuantity: "50",
  purchasePrice: "0.80",
  sellingPrice: "1.20",
  rackLocation: "A-3",
  description: "",
  packs: [{ unitId: ids.strip.id, quantity: "10" }],
  barcodes: [],
  ...over,
});

beforeAll(async () => {
  await resetTestDatabase();
  const orgA = (await ensureOrganization(db, { name: "A", branches: [{ code: "A1", name: "A1" }] }))
    .id;
  const orgB = (await ensureOrganization(db, { name: "B", branches: [{ code: "B1", name: "B1" }] }))
    .id;
  // A role that can look at products but not manage the catalog (no cost visibility).
  const [viewer] = await db
    .insert(role)
    .values({ organizationId: orgA, name: "Shelf Viewer" })
    .returning();
  await db.insert(rolePermission).values(
    ["dashboard.view", "products.view"].map((permission) => ({
      roleId: viewer!.id,
      permission,
    })),
  );
  for (const [username, org, roleName] of [
    ["owner_a", orgA, "Owner"],
    ["manager_a", orgA, "Manager"],
    ["viewer_a", orgA, "Shelf Viewer"],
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
  const unitOf = (who: string, b: unknown) => make<Named>(postUnit, "/api/v1/units", who, b);
  ids.tablet = await unitOf("owner_a", { name: "Tablet", shortName: "Tab", allowDecimal: false });
  ids.bottle = await unitOf("owner_a", { name: "Bottle", shortName: "Btl", allowDecimal: false });
  ids.strip = await unitOf("owner_a", {
    name: "Strip",
    shortName: "Strp",
    allowDecimal: false,
    baseUnitId: ids.tablet.id,
    baseMultiplier: "10",
  });
  ids.box = await unitOf("owner_a", { name: "Box", shortName: "Box", allowDecimal: false });
  ids.catA = await make<Named>(postCategory, "/api/v1/categories", "owner_a", { name: "Tablet" });
  ids.brandA = await make<Named>(postBrand, "/api/v1/brands", "owner_a", { name: "Demo Pharma" });
  ids.unitB = await unitOf("owner_b", { name: "Tablet", shortName: "Tab", allowDecimal: false });
  ids.catB = await make<Named>(postCategory, "/api/v1/categories", "owner_b", { name: "Tablet" });
  ids.brandB = await make<Named>(postBrand, "/api/v1/brands", "owner_b", { name: "Other" });
});

afterAll(async () => {
  await sql.end();
});

describe("products", () => {
  let napa: P;

  it("permissions: cashier none; viewer reads without cost; manager manages", async () => {
    expect((await create("cashier_a", body())).status).toBe(403);
    expect(
      (await listProducts(req("GET", "/api/v1/products", { who: "cashier_a" }), noParams)).status,
    ).toBe(403);
    expect((await create("viewer_a", body())).status).toBe(403);
    const res = await create("manager_a", body());
    expect(res.status).toBe(201);
    napa = (await res.json()) as P;
    expect(napa).toMatchObject({
      name: "Napa",
      sku: "1001",
      strength: "500 mg",
      unitShortName: "Tab",
      categoryName: "Tablet",
      brandName: "Demo Pharma",
      alertQuantity: 50,
      costVisible: true,
      purchasePrice: 80,
      sellingPrice: 120,
      isActive: true,
      barcodes: [],
    });
    expect(napa.packs).toEqual([
      { unitId: ids.strip.id, unitName: "Strip", unitShortName: "Strp", quantity: 10 },
    ]);

    const seen = (await (await fetchOne("viewer_a", napa.id)).json()) as P;
    expect(seen).toMatchObject({ costVisible: false, purchasePrice: null, sellingPrice: 120 });
    const listed = await list("viewer_a");
    expect(listed.items.map((p) => p.purchasePrice)).toEqual([null]);
    expect(JSON.stringify(listed)).not.toContain('"purchasePrice":80');
    expect((await patch("viewer_a", napa.id, body())).status).toBe(403);
    expect(
      (
        await deleteProduct(
          req("DELETE", `/api/v1/products/${napa.id}`, { who: "viewer_a" }),
          idParams(napa.id),
        )
      ).status,
    ).toBe(403);
    const csv = await exportProducts(
      req("GET", "/api/v1/products/export?format=csv", { who: "viewer_a" }),
      noParams,
    );
    const text = new TextDecoder().decode(new Uint8Array(await csv.arrayBuffer()).slice(3));
    expect(text.split("\r\n")[0]).not.toContain("Purchase");
    expect(text).not.toContain("0.80");
  });

  it("reports every invalid field at once", async () => {
    const res = await create(
      "owner_a",
      body({
        name: " ",
        sku: "has space",
        unitId: "",
        categoryId: "nope",
        alertQuantity: "1.5",
        purchasePrice: "-1",
        sellingPrice: "1.234",
        rackLocation: "x".repeat(61),
        packs: [
          { unitId: ids.strip.id, quantity: "1" },
          { unitId: ids.strip.id, quantity: "10" },
        ],
        barcodes: ["OK-1", "ok-1", "bad code"],
      }),
    );
    expect(res.status).toBe(422);
    expect(await paths(res)).toEqual([
      "alertQuantity",
      "barcodes.1",
      "barcodes.2",
      "categoryId",
      "name",
      "packs.0.quantity",
      "packs.1.unitId",
      "purchasePrice",
      "rackLocation",
      "sellingPrice",
      "sku",
      "unitId",
    ]);
  });

  it("prices: selling required and above zero; purchase optional; never floats", async () => {
    for (const sellingPrice of ["", "0", "0.00", "abc", "1e3"]) {
      const res = await create("owner_a", body({ sellingPrice }));
      expect(await paths(res)).toEqual(["sellingPrice"]);
    }
    const res = await create(
      "owner_a",
      body({ name: "Ace", sellingPrice: "1,250.5", purchasePrice: "", packs: [] }),
    );
    expect(res.status).toBe(201);
    const p = (await res.json()) as P;
    expect(p).toMatchObject({ sellingPrice: 125050, purchasePrice: null, sku: "1002" });
    const [row] = await db.select().from(product).where(eq(product.id, p.id));
    expect(row!.sellingPrice).toBe(125050);
    await expect(sql`update product set selling_price = 0 where id = ${p.id}`).rejects.toThrow(
      /product_selling_price_positive/,
    );
    await expect(sql`update product set purchase_price = -1 where id = ${p.id}`).rejects.toThrow(
      /product_purchase_price_nonneg/,
    );
  });

  it("stock unit must be a plain unit of this organization; packs use other units", async () => {
    expect(await paths(await create("owner_a", body({ unitId: ids.strip.id, packs: [] })))).toEqual(
      ["unitId"],
    );
    expect(await paths(await create("owner_a", body({ unitId: ids.unitB.id, packs: [] })))).toEqual(
      ["unitId"],
    );
    expect(
      await paths(
        await create("owner_a", body({ packs: [{ unitId: ids.tablet.id, quantity: "10" }] })),
      ),
    ).toEqual(["packs.0.unitId"]);
    expect(
      await paths(
        await create("owner_a", body({ packs: [{ unitId: ids.unitB.id, quantity: "10" }] })),
      ),
    ).toEqual(["packs.0.unitId"]);
    expect(
      await paths(
        await create(
          "owner_a",
          body({ packs: Array.from({ length: 6 }, () => ({ unitId: ids.box.id, quantity: "2" })) }),
        ),
      ),
    ).toContain("packs");
    expect(await paths(await create("owner_a", body({ categoryId: ids.catB.id })))).toEqual([
      "categoryId",
    ]);
    expect(await paths(await create("owner_a", body({ brandId: ids.brandB.id })))).toEqual([
      "brandId",
    ]);
    // The database refuses another organization's unit even if the domain check were bypassed.
    await expect(
      sql`update product set unit_id = ${ids.unitB.id} where id = ${napa.id}`,
    ).rejects.toThrow(/product_unit_fk/);
    // A pack size that differs from the unit's own multiple is allowed (strips of 14).
    const res = await create(
      "owner_a",
      body({
        name: "Seclo",
        strength: "20 mg",
        packs: [
          { unitId: ids.box.id, quantity: "140" },
          { unitId: ids.strip.id, quantity: "14" },
        ],
      }),
    );
    expect(res.status).toBe(201);
    expect(((await res.json()) as P).packs.map((k) => [k.unitName, k.quantity])).toEqual([
      ["Strip", 14],
      ["Box", 140],
    ]);
  });

  it("codes: SKU and barcodes are unique together per organization, ignoring case", async () => {
    const first = await create(
      "owner_a",
      body({ name: "Histacin", sku: "HIS-4", barcodes: ["8941100000017", "PACK-A"], packs: [] }),
    );
    expect(first.status).toBe(201);
    expect(((await first.json()) as P).barcodes).toEqual(["8941100000017", "PACK-A"]);
    const clash = async (over: Record<string, unknown>, path: string) => {
      const res = await create("owner_a", body({ name: "Clash", packs: [], ...over }));
      expect(res.status).toBe(409);
      const e = await errOf(res);
      expect(e.error.code).toBe("PRODUCT_CODE_TAKEN");
      expect(e.error.details!.map((d) => d.path)).toEqual([path]);
    };
    await clash({ sku: "his-4" }, "sku");
    await clash({ sku: "pack-a" }, "sku"); // another product's barcode
    await clash({ barcodes: ["X-1", "HIS-4"] }, "barcodes.1"); // another product's SKU
    await clash({ barcodes: ["pack-A"] }, "barcodes.0");
    await clash({ sku: "1001" }, "sku"); // a generated SKU
    // The same codes are free in another organization.
    const other = await create(
      "owner_b",
      body({
        sku: "HIS-4",
        barcodes: ["PACK-A"],
        unitId: ids.unitB.id,
        categoryId: ids.catB.id,
        brandId: ids.brandB.id,
        packs: [],
      }),
    );
    expect(other.status).toBe(201);
  });

  it("barcode types: EAN/UPC need a typed, valid number; Code 39 its own characters", async () => {
    const one = async (over: Record<string, unknown>) =>
      create("owner_a", body({ name: "Typed", packs: [], ...over }));
    expect(await paths(await one({ barcodeType: "ean13", sku: "" }))).toEqual(["sku"]);
    expect(await paths(await one({ barcodeType: "ean13", sku: "123" }))).toEqual(["sku"]);
    const good = ean13("894110000002");
    const wrong = good.slice(0, 12) + ((Number(good[12]) + 1) % 10);
    expect(await paths(await one({ barcodeType: "ean13", sku: wrong }))).toEqual(["sku"]);
    expect((await one({ barcodeType: "ean13", sku: good })).status).toBe(201);
    expect(await paths(await one({ barcodeType: "c39", sku: "abc" }))).toEqual(["sku"]);
    expect((await one({ barcodeType: "c39", sku: "ABC-39" })).status).toBe(201);
    expect(await paths(await one({ barcodeType: "qr", sku: "X" }))).toEqual(["barcodeType"]);
    // Known check digits (GS1 examples).
    expect(gtinCheckDigit("400638133393")).toBe(1);
    expect(gtinCheckDigit("7351353")).toBe(7);
    expect(gtinCheckDigit("03600029145")).toBe(2);
  });

  it("generated SKUs skip codes in use and stay unique under concurrent creation", async () => {
    const before = await list("owner_a", "?pageSize=100");
    const numeric = before.items.map((p) => p.sku).filter((s) => /^\d{4,9}$/.test(s));
    const max = Math.max(...numeric.map(Number));
    // Reserve the next number as another product's barcode: the generator must skip it.
    const reserve = await create(
      "owner_a",
      body({ name: "Reserver", sku: "RES-1", barcodes: [String(max + 1)], packs: [] }),
    );
    expect(reserve.status).toBe(201);
    const results = await Promise.all(
      // Different stock units, so the requests do not queue on one unit's row lock.
      Array.from({ length: 8 }, (_, i) =>
        create(
          "owner_a",
          body({
            name: `Burst ${i}`,
            unitId: [ids.tablet.id, ids.bottle.id, ids.box.id][i % 3],
            packs: [],
          }),
        ),
      ),
    );
    expect(results.map((r) => r.status)).toEqual(Array(8).fill(201));
    const skus = (await Promise.all(results.map((r) => r.json() as Promise<P>))).map((p) => p.sku);
    expect(new Set(skus).size).toBe(8);
    expect(skus).not.toContain(String(max + 1));
    expect(skus.map(Number).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 8 }, (_, i) => max + 2 + i),
    );
  });

  it("is organization scoped", async () => {
    expect((await fetchOne("owner_b", napa.id)).status).toBe(404);
    expect(
      (await patch("owner_b", napa.id, body({ expectedUpdatedAt: napa.updatedAt }))).status,
    ).toBe(404);
    expect(
      (
        await putStatus(
          req("PUT", `/api/v1/products/${napa.id}/status`, {
            who: "owner_b",
            body: { active: false, expectedUpdatedAt: napa.updatedAt },
          }),
          idParams(napa.id),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await deleteProduct(
          req("DELETE", `/api/v1/products/${napa.id}`, { who: "owner_b" }),
          idParams(napa.id),
        )
      ).status,
    ).toBe(404);
    expect((await list("owner_b")).items.map((p) => p.name)).toEqual(["Napa"]);
    expect((await fetchOne("owner_a", "not-a-uuid")).status).toBe(404);
  });

  it("edits with concurrency check; audit records price changes; packs and barcodes replace", async () => {
    const stale = await patch(
      "owner_a",
      napa.id,
      body({ expectedUpdatedAt: "2020-01-01T00:00:00.000Z" }),
    );
    expect(stale.status).toBe(409);
    expect((await errOf(stale)).error.code).toBe("STALE");

    const res = await patch(
      "owner_a",
      napa.id,
      body({
        sellingPrice: "1.50",
        packs: [
          { unitId: ids.strip.id, quantity: "10" },
          { unitId: ids.box.id, quantity: "100" },
        ],
        barcodes: ["NAPA-PACK"],
        expectedUpdatedAt: napa.updatedAt,
      }),
    );
    expect(res.status).toBe(200);
    const updated = (await res.json()) as P;
    // A blank SKU on edit keeps the existing one.
    expect(updated).toMatchObject({ sku: "1001", sellingPrice: 150, barcodes: ["NAPA-PACK"] });
    expect(updated.packs.map((k) => [k.unitName, k.quantity])).toEqual([
      ["Strip", 10],
      ["Box", 100],
    ]);
    const events = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.entityId, napa.id), eq(auditEvent.action, "product.updated")));
    expect(events).toHaveLength(1);
    expect(events[0]!.data).toEqual({
      fields: ["sellingPrice", "packs", "barcodes"],
      sellingPrice: { from: 120, to: 150 },
    });
    // The old timestamp no longer works.
    expect(
      (await patch("owner_a", napa.id, body({ expectedUpdatedAt: napa.updatedAt }))).status,
    ).toBe(409);
    // Its own codes do not clash with itself; saving unchanged data writes no audit row.
    const same = await patch(
      "owner_a",
      napa.id,
      body({
        sku: "1001",
        sellingPrice: "1.50",
        packs: [
          { unitId: ids.box.id, quantity: "100" },
          { unitId: ids.strip.id, quantity: "10" },
        ],
        barcodes: ["NAPA-PACK"],
        expectedUpdatedAt: updated.updatedAt,
      }),
    );
    expect(same.status).toBe(200);
    napa = (await same.json()) as P;
    expect(
      await db
        .select()
        .from(auditEvent)
        .where(and(eq(auditEvent.entityId, napa.id), eq(auditEvent.action, "product.updated"))),
    ).toHaveLength(1);
    // Taking another product's code on edit is refused.
    const taken = await patch(
      "owner_a",
      napa.id,
      body({ sku: "HIS-4", expectedUpdatedAt: napa.updatedAt }),
    );
    expect((await errOf(taken)).error.code).toBe("PRODUCT_CODE_TAKEN");
  });

  it("search, status filter and sort", async () => {
    const names = async (query: string) => (await list("owner_a", query)).items.map((p) => p.name);
    expect(await names("?q=paracetamol&pageSize=100")).toContain("Napa");
    expect(await names("?q=NAPA-pack")).toEqual(["Napa"]); // extra barcode
    expect(await names("?q=his-4")).toEqual(["Histacin"]); // SKU
    expect(await names("?q=20%20mg")).toEqual(["Seclo"]); // strength
    expect(await names("?q=100%25")).toEqual([]); // % is literal
    const byPrice = await list("owner_a", "?sort=sellingPrice&dir=desc&pageSize=100");
    expect(byPrice.items[0]!.name).toBe("Ace");
    const page = await list("owner_a", "?pageSize=10&page=2");
    expect(page.total).toBeGreaterThan(10);
    expect(page.items.length).toBe(page.total - 10);

    const off = await putStatus(
      req("PUT", `/api/v1/products/${napa.id}/status`, {
        who: "owner_a",
        body: { active: false, expectedUpdatedAt: napa.updatedAt },
      }),
      idParams(napa.id),
    );
    expect(off.status).toBe(200);
    napa = (await off.json()) as P;
    expect(napa.isActive).toBe(false);
    expect(await names("?status=inactive")).toEqual(["Napa"]);
    expect(await names("?status=active&pageSize=100")).not.toContain("Napa");
    const staleStatus = await putStatus(
      req("PUT", `/api/v1/products/${napa.id}/status`, {
        who: "owner_a",
        body: { active: true, expectedUpdatedAt: "2020-01-01T00:00:00.000Z" },
      }),
      idParams(napa.id),
    );
    expect(staleStatus.status).toBe(409);
  });

  it("exports all pages, formula-safe, with cost for managers", async () => {
    expect(
      (await create("owner_a", body({ name: "=SUM(A1)", rackLocation: "@x", packs: [] }))).status,
    ).toBe(201);
    const res = await exportProducts(
      req("GET", "/api/v1/products/export?format=csv&q=sum", { who: "owner_a" }),
      noParams,
    );
    const text = new TextDecoder().decode(new Uint8Array(await res.arrayBuffer()).slice(3));
    const lines = text.split("\r\n").filter(Boolean);
    expect(lines[0]).toBe(
      "Product,Generic Name,Strength,SKU,Barcode Type,Other Barcodes,Category,Brand,Unit,Pack Sizes,Unit Purchase Price,Selling Price,Alert Quantity,Shelf / Rack,Status,Added On",
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("'=SUM(A1)");
    expect(lines[1]).toContain("'@x");
    expect(lines[1]).toContain("0.80,1.20");
    const xlsx = await exportProducts(
      req("GET", "/api/v1/products/export?format=xlsx", { who: "owner_a" }),
      noParams,
    );
    expect(xlsx.headers.get("content-type")).toContain("spreadsheetml");
    expect(
      (await exportProducts(req("GET", "/api/v1/products/export", { who: "cashier_a" }), noParams))
        .status,
    ).toBe(403);
  });

  it("units, categories and brands used by a product cannot be deleted or re-based", async () => {
    const del = (
      fn: (r: Request, p: ReturnType<typeof idParams>) => Promise<Response>,
      path: string,
      id: string,
    ) => fn(req("DELETE", `${path}/${id}`, { who: "owner_a" }), idParams(id));
    const unit = await del(deleteUnit, "/api/v1/units", ids.box.id); // used as a pack unit
    expect((await errOf(unit)).error.code).toBe("UNIT_IN_USE");
    const cat = await del(deleteCategory, "/api/v1/categories", ids.catA.id);
    expect((await errOf(cat)).error.code).toBe("CATEGORY_IN_USE");
    const br = await del(deleteBrand, "/api/v1/brands", ids.brandA.id);
    expect((await errOf(br)).error.code).toBe("BRAND_IN_USE");
    // Bottle is a stock unit with no units based on it: it still cannot become a multiple.
    expect(
      (await create("owner_a", body({ name: "Syrup X", unitId: ids.bottle.id, packs: [] }))).status,
    ).toBe(201);
    const rebased = await patchUnit(
      req("PATCH", `/api/v1/units/${ids.bottle.id}`, {
        who: "owner_a",
        body: {
          name: "Bottle",
          shortName: "Btl",
          allowDecimal: false,
          baseUnitId: ids.box.id,
          baseMultiplier: "5",
          expectedUpdatedAt: ids.bottle.updatedAt,
        },
      }),
      idParams(ids.bottle.id),
    );
    expect(rebased.status).toBe(422);
    expect((await errOf(rebased)).error.details).toEqual([
      {
        path: "baseUnitId",
        message: "Products are stocked in this unit, so it cannot become a multiple",
      },
    ]);
  });

  it("delete removes packs and barcodes; a referenced product answers PRODUCT_IN_USE", async () => {
    await sql.unsafe(
      `create table tmp_ref (product_id uuid references product(id) on delete restrict)`,
    );
    await sql`insert into tmp_ref values (${napa.id})`;
    const del = () =>
      deleteProduct(
        req("DELETE", `/api/v1/products/${napa.id}`, { who: "owner_a" }),
        idParams(napa.id),
      );
    const refused = await del();
    expect(refused.status).toBe(409);
    expect((await errOf(refused)).error.code).toBe("PRODUCT_IN_USE");
    expect(
      await db.select().from(productPack).where(eq(productPack.productId, napa.id)),
    ).toHaveLength(2);
    await sql.unsafe(`drop table tmp_ref`);
    expect((await del()).status).toBe(204);
    expect(await db.select().from(product).where(eq(product.id, napa.id))).toHaveLength(0);
    expect(
      await db.select().from(productPack).where(eq(productPack.productId, napa.id)),
    ).toHaveLength(0);
    expect(
      await db.select().from(productBarcode).where(eq(productBarcode.productId, napa.id)),
    ).toHaveLength(0);
    const [ev] = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.entityId, napa.id), eq(auditEvent.action, "product.deleted")));
    expect(ev!.data).toEqual({ sku: "1001", name: "Napa" });
    // Its codes are free again.
    expect(
      (await create("owner_a", body({ name: "Napa again", sku: "1001", barcodes: ["NAPA-PACK"] })))
        .status,
    ).toBe(201);
  });
});
