import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DELETE as deleteBrand } from "@/app/api/v1/brands/[id]/route";
import { POST as postBrand } from "@/app/api/v1/brands/route";
import { DELETE as deleteCategory } from "@/app/api/v1/categories/[id]/route";
import { POST as postCategory } from "@/app/api/v1/categories/route";
import { GET as exportProducts } from "@/app/api/v1/products/export/route";
import { PUT as putPrices } from "@/app/api/v1/products/prices/route";
import {
  DELETE as deleteProduct,
  GET as getProduct,
  PATCH as patchProduct,
} from "@/app/api/v1/products/[id]/route";
import { PUT as putStatus } from "@/app/api/v1/products/[id]/status/route";
import { GET as listProducts, POST as postProduct } from "@/app/api/v1/products/route";
import { GET as searchProducts } from "@/app/api/v1/products/search/route";
import { DELETE as deleteUnit, PATCH as patchUnit } from "@/app/api/v1/units/[id]/route";
import { POST as postUnit } from "@/app/api/v1/units/route";
import { gtinCheckDigit } from "@/lib/barcode";
import type { StaffContext } from "@/server/auth/context";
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
import { productsForLabels } from "@/server/domain/products";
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

describe("product filters and Update Price (M03.04)", () => {
  let a: P;
  let b: P;
  let c: P;
  const prices = (who: string, items: unknown) =>
    putPrices(req("PUT", "/api/v1/products/prices", { who, body: { items } }), noParams);
  const row = (p: P, over: Record<string, unknown> = {}) => ({
    id: p.id,
    expectedUpdatedAt: p.updatedAt,
    purchasePrice: p.purchasePrice === null ? "" : (p.purchasePrice / 100).toFixed(2),
    sellingPrice: (p.sellingPrice / 100).toFixed(2),
    ...over,
  });
  const reload = async (p: P) => (await (await fetchOne("owner_a", p.id)).json()) as P;
  const priceEvents = (p: P) =>
    db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.entityId, p.id), eq(auditEvent.action, "product.price_updated")));

  beforeAll(async () => {
    const mk = async (over: Record<string, unknown>) =>
      (await (await create("owner_a", body({ packs: [], ...over }))).json()) as P;
    a = await mk({ name: "Filter A", purchasePrice: "10", sellingPrice: "12" });
    b = await mk({
      name: "Filter B",
      unitId: ids.box.id,
      categoryId: "",
      brandId: "",
      purchasePrice: "",
      sellingPrice: "5",
    });
    c = await mk({ name: "Filter C", brandId: "", purchasePrice: "1", sellingPrice: "2" });
  });

  it("filters by category, brand and stock unit, alone and combined, in list and export", async () => {
    const names = async (query: string) =>
      (await list("owner_a", `?pageSize=100&q=Filter&${query}`)).items.map((p) => p.name);
    expect(await names(`category=${ids.catA.id}`)).toEqual(["Filter A", "Filter C"]);
    expect(await names("category=none")).toEqual(["Filter B"]);
    expect(await names(`brand=${ids.brandA.id}`)).toEqual(["Filter A"]);
    expect(await names("brand=none")).toEqual(["Filter B", "Filter C"]);
    expect(await names(`unit=${ids.box.id}`)).toEqual(["Filter B"]);
    expect(await names(`category=${ids.catA.id}&brand=none`)).toEqual(["Filter C"]);
    // Another organization's ids match nothing; malformed ids are refused.
    expect(await names(`category=${ids.catB.id}`)).toEqual([]);
    expect(await names(`unit=${ids.unitB.id}`)).toEqual([]);
    expect(
      (
        await listProducts(
          req("GET", "/api/v1/products?category=abc", { who: "owner_a" }),
          noParams,
        )
      ).status,
    ).toBe(422);
    const csv = await exportProducts(
      req("GET", `/api/v1/products/export?format=csv&q=Filter&brand=none`, { who: "owner_a" }),
      noParams,
    );
    const text = new TextDecoder().decode(new Uint8Array(await csv.arrayBuffer()).slice(3));
    expect(
      text
        .split("\r\n")
        .filter(Boolean)
        .slice(1)
        .map((l) => l.split(",")[0]),
    ).toEqual(["Filter B", "Filter C"]);
  });

  it("Update Price needs catalog.manage", async () => {
    expect((await prices("viewer_a", [row(a)])).status).toBe(403);
    expect((await prices("cashier_a", [row(a)])).status).toBe(403);
  });

  it("validates every row and saves nothing when one is invalid", async () => {
    const res = await prices("owner_a", [
      row(a, { sellingPrice: "20" }),
      row(b, { sellingPrice: "0" }),
      row(c, { purchasePrice: "-1", sellingPrice: "1.999" }),
    ]);
    expect(res.status).toBe(422);
    expect(await paths(res)).toEqual([
      "items.1.sellingPrice",
      "items.2.purchasePrice",
      "items.2.sellingPrice",
    ]);
    expect((await reload(a)).sellingPrice).toBe(1200);
    expect((await prices("owner_a", [])).status).toBe(422);
    expect(await paths(await prices("owner_a", [row(a), row(a)]))).toEqual(["items"]);
    expect(
      (
        await prices(
          "owner_a",
          Array.from({ length: 101 }, () => row(a)),
        )
      ).status,
    ).toBe(422);
  });

  it("is all-or-nothing when a row is stale, missing or from another organization", async () => {
    const other = (await list("owner_b")).items[0]!;
    const res = await prices("owner_a", [
      row(a, { sellingPrice: "20" }),
      row(b, { expectedUpdatedAt: "2020-01-01T00:00:00.000Z" }),
      row(other),
      { ...row(c), id: "11111111-1111-4111-8111-111111111111" },
    ]);
    expect(res.status).toBe(409);
    const e = await errOf(res);
    expect(e.error.code).toBe("STALE");
    expect(e.error.details).toEqual([
      { path: "items.1", message: "Someone else changed this product" },
      { path: "items.2", message: "This product no longer exists" },
      { path: "items.3", message: "This product no longer exists" },
    ]);
    expect((await reload(a)).sellingPrice).toBe(1200);
    expect(await priceEvents(a)).toHaveLength(0);
    // The other organization's product is untouched.
    expect((await list("owner_b")).items[0]!.updatedAt).toBe(other.updatedAt);
  });

  it("saves changed rows with audit and leaves unchanged rows alone", async () => {
    const res = await prices("owner_a", [
      row(a, { purchasePrice: "10.50", sellingPrice: "13" }),
      row(b), // unchanged
      row(c, { purchasePrice: "" }), // cost cleared
    ]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ updated: 2 });
    const [a2, b2, c2] = await Promise.all([reload(a), reload(b), reload(c)]);
    expect(a2).toMatchObject({ purchasePrice: 1050, sellingPrice: 1300 });
    expect(b2.updatedAt).toBe(b.updatedAt);
    expect(c2).toMatchObject({ purchasePrice: null, sellingPrice: 200 });
    expect((await priceEvents(a)).map((ev) => ev.data)).toEqual([
      { sellingPrice: { from: 1200, to: 1300 }, purchasePrice: { from: 1000, to: 1050 } },
    ]);
    expect(await priceEvents(b)).toHaveLength(0);
    expect((await priceEvents(c)).map((ev) => ev.data)).toEqual([
      { purchasePrice: { from: 100, to: null } },
    ]);
    // The timestamps used above are now stale for the changed rows.
    expect((await prices("owner_a", [row(a, { sellingPrice: "14" })])).status).toBe(409);
    expect((await prices("owner_a", [row(a2, { sellingPrice: "14" })])).status).toBe(200);
  });

  it("two overlapping saves: exactly one wins", async () => {
    const fresh = await Promise.all([reload(a), reload(b), reload(c)]);
    const [x, y] = await Promise.all([
      prices("owner_a", [
        row(fresh[0], { sellingPrice: "30" }),
        row(fresh[1], { sellingPrice: "31" }),
        row(fresh[2], { sellingPrice: "32" }),
      ]),
      prices("owner_a", [
        row(fresh[2], { sellingPrice: "42" }),
        row(fresh[1], { sellingPrice: "41" }),
        row(fresh[0], { sellingPrice: "40" }),
      ]),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    const after = (await Promise.all([reload(a), reload(b), reload(c)])).map((p) => p.sellingPrice);
    expect([
      [3000, 3100, 3200],
      [4000, 4100, 4200],
    ]).toContainEqual(after);
  });
});

describe("product search for pickers (M03.05)", () => {
  type Hit = {
    id: string;
    name: string;
    strength: string | null;
    sku: string;
    barcodeType: string;
    unitShortName: string;
    sellingPrice: number;
    exact: boolean;
  };
  const search = (who: string | undefined, query: string) =>
    searchProducts(req("GET", `/api/v1/products/search${query}`, { who }), noParams);
  const hits = async (who: string, q: string, extra = "") => {
    const res = await search(who, `?q=${encodeURIComponent(q)}${extra}`);
    expect(res.status).toBe(200);
    return ((await res.json()) as { items: Hit[] }).items;
  };
  const names = async (who: string, q: string, extra = "") =>
    (await hits(who, q, extra)).map((h) => h.name);
  const made = async (who: string, over: Record<string, unknown>) => {
    const res = await create(who, body({ packs: [], categoryId: "", brandId: "", ...over }));
    expect(res.status, JSON.stringify(over)).toBe(201);
    return (await res.json()) as P;
  };
  const scanned = ean13("894110000777");

  beforeAll(async () => {
    await made("owner_a", { name: "Zylo", strength: "500 mg", genericName: "Zylometazol" });
    await made("owner_a", { name: "Zylo", strength: "250 mg", genericName: "Zylometazol" });
    await made("owner_a", { name: "Qorvex", sku: "ZX9-K", barcodes: [scanned] });
    // Sorts before Qorvex by name and mentions both of its codes in its own name.
    await made("owner_a", { name: `Aardvark zx9-k ${scanned}` });
    const off = await made("owner_a", { name: "Zylo Retired" });
    const res = await putStatus(
      req("PUT", `/api/v1/products/${off.id}/status`, {
        who: "owner_a",
        body: { active: false, expectedUpdatedAt: off.updatedAt },
      }),
      idParams(off.id),
    );
    expect(res.status).toBe(200);
    await made("owner_b", { name: "Zylo Elsewhere", unitId: ids.unitB.id });
  });

  it("needs a session and products.view or catalog.manage", async () => {
    expect((await search(undefined, "?q=zylo")).status).toBe(401);
    expect((await search("cashier_a", "?q=zylo")).status).toBe(403);
    expect((await search("viewer_a", "?q=zylo")).status).toBe(200);
    expect((await search("manager_a", "?q=zylo")).status).toBe(200);
  });

  it("validates the query", async () => {
    for (const query of [
      "",
      "?q=",
      "?q=%20%20",
      `?q=${"x".repeat(101)}`,
      "?q=a&limit=21",
      "?q=a&limit=0",
    ]) {
      const res = await search("owner_a", query);
      expect(res.status, query).toBe(422);
      expect((await errOf(res)).error.code).toBe("VALIDATION");
    }
  });

  it("finds active products of this organization by every word, in any field", async () => {
    expect(await names("owner_a", "zylo")).toEqual(["Zylo", "Zylo"]);
    expect((await hits("owner_a", "ZYLO 500")).map((h) => h.strength)).toEqual(["500 mg"]);
    expect((await hits("owner_a", "250 zylomet")).map((h) => h.strength)).toEqual(["250 mg"]);
    expect(await names("owner_a", "zylo qorvex")).toEqual([]);
    // SKU and barcode fragments.
    expect(await names("owner_a", "x9-")).toEqual([`Aardvark zx9-k ${scanned}`, "Qorvex"]);
    expect(await names("owner_a", scanned.slice(3, 11))).toEqual([
      `Aardvark zx9-k ${scanned}`,
      "Qorvex",
    ]);
    expect(await names("owner_b", "zylo")).toEqual(["Zylo Elsewhere"]);
    expect(await names("owner_b", "qorvex")).toEqual([]);
    // LIKE wildcards are literal text.
    expect(await names("owner_a", "%")).toEqual([]);
    expect(await names("owner_a", "zyl_")).toEqual([]);
  });

  it("puts a scanned SKU or barcode first and marks it exact", async () => {
    for (const code of ["zx9-k", "ZX9-K", scanned]) {
      const found = await hits("owner_a", code);
      expect(
        found.map((h) => [h.name, h.exact]),
        code,
      ).toEqual([
        ["Qorvex", true],
        [`Aardvark zx9-k ${scanned}`, false],
      ]);
    }
    // A name that starts with the text comes before one that only contains it.
    expect((await hits("owner_a", "zx9")).every((h) => !h.exact)).toBe(true);
    await made("owner_a", { name: "K-Aardvark" });
    expect(await names("owner_a", "aardvark")).toEqual([`Aardvark zx9-k ${scanned}`, "K-Aardvark"]);
  });

  it("never returns the purchase price and respects the limit", async () => {
    for (const who of ["owner_a", "viewer_a"]) {
      const [hit] = await hits(who, "qorvex");
      expect(Object.keys(hit!).sort()).toEqual([
        "barcodeType",
        "exact",
        "genericName",
        "id",
        "name",
        "sellingPrice",
        "sku",
        "strength",
        "unitShortName",
      ]);
      expect(hit).toMatchObject({ sku: "ZX9-K", sellingPrice: 120, unitShortName: "Tab" });
    }
    for (let i = 1; i <= 12; i++)
      await made("owner_a", { name: `Limitane ${String(i).padStart(2, "0")}` });
    expect(await names("owner_a", "limitane")).toHaveLength(10);
    expect(await names("owner_a", "limitane", "&limit=20")).toHaveLength(12);
    expect(await names("owner_a", "limitane", "&limit=3")).toEqual([
      "Limitane 01",
      "Limitane 02",
      "Limitane 03",
    ]);
  });
  it("label products: active, own organization, in the order asked, without cost", async () => {
    const [zylo500, zylo250] = await hits("owner_a", "zylo");
    const [qorvex] = await hits("owner_a", "qorvex");
    const [foreign] = await hits("owner_b", "zylo");
    const [retired] = await db.select().from(product).where(eq(product.name, "Zylo Retired"));
    const ctxOf = (permissions: string[]) =>
      ({
        organization: { id: retired!.organizationId, name: "A", nameBn: null },
        permissions: new Set(permissions),
      }) as unknown as StaffContext;
    const asked = [qorvex!.id, foreign!.id, retired!.id, zylo250!.id, zylo500!.id];
    for (const permission of ["products.view", "catalog.manage"]) {
      const found = await productsForLabels(ctxOf([permission]), asked);
      expect(found.map((p) => p.id)).toEqual([qorvex!.id, zylo250!.id, zylo500!.id]);
      expect(found[0]).toEqual({ ...qorvex, exact: false });
      expect(Object.keys(found[0]!)).not.toContain("purchasePrice");
    }
    expect(await productsForLabels(ctxOf(["products.view"]), [])).toEqual([]);
    await expect(productsForLabels(ctxOf(["dashboard.view"]), asked)).rejects.toMatchObject({
      status: 403,
    });
  });
});
