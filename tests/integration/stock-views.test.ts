import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as postBrand } from "@/app/api/v1/brands/route";
import { POST as postCategory } from "@/app/api/v1/categories/route";
import { POST as postOpening } from "@/app/api/v1/products/[id]/opening-stock/route";
import { GET as getProduct } from "@/app/api/v1/products/[id]/route";
import { PUT as putStatus } from "@/app/api/v1/products/[id]/status/route";
import { POST as postProduct } from "@/app/api/v1/products/route";
import { GET as exportExpiry } from "@/app/api/v1/stock/expiry/export/route";
import { GET as getExpiry } from "@/app/api/v1/stock/expiry/route";
import { GET as exportReport } from "@/app/api/v1/stock/report/export/route";
import { GET as getReport } from "@/app/api/v1/stock/report/route";
import { POST as postUnit } from "@/app/api/v1/units/route";
import { businessDate, formatDisplayDate } from "@/lib/dates";
import { loadStaffContext } from "@/server/auth/context";
import { createStaff } from "@/server/auth/staff";
import { branch, role, rolePermission } from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { batchesForLabels, labelBatchOptions } from "@/server/domain/products";
import {
  daysUntil,
  stockAlerts,
  stockFilterOptions,
  stockStatus,
} from "@/server/domain/stock-views";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

const { sql, db } = openTestDb();
const PASSWORD = "Stock-View-Pass-2026";
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};
const branches: Record<string, string> = {};
const TODAY = businessDate(new Date());
const inDays = (n: number) => {
  const [y, m, d] = TODAY.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
let orgA = "";
let categoryId = "";
let brandId = "";
let unitId = "";
const products: Record<string, string> = {};
let keySeq = 0;
const newKey = () => `stock-view-key-${String(++keySeq).padStart(6, "0")}`;

type ReportRow = {
  productId: string;
  productName: string;
  sku: string;
  branchName: string;
  categoryName: string | null;
  brandName: string | null;
  unitShortName: string;
  quantity: number;
  alertQuantity: number | null;
  status: string;
  nextExpiry: string | null;
  expiry: string;
  value: number | null;
};
type Report = {
  items: ReportRow[];
  total: number;
  valueTotal: number | null;
  costVisible: boolean;
};
type ExpiryRow = {
  productName: string;
  branchName: string;
  quantity: number;
  lotNumber: string | null;
  expiryDate: string | null;
  expiry: string;
  daysLeft: number | null;
};
type Expiry = { items: ExpiryRow[]; total: number };

function req(method: string, path: string, opts: { who?: string; body?: unknown; key?: string }) {
  const headers: Record<string, string> = { "content-type": "application/json", origin: ORIGIN };
  if (opts.who) headers.cookie = cookies[opts.who]!;
  if (opts.key) headers["idempotency-key"] = opts.key;
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}
const report = async (who: string, query = "") => {
  const res = await getReport(req("GET", `/api/v1/stock/report?${query}`, { who }), noParams);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as Report;
};
const expiry = async (who: string, query = "") => {
  const res = await getExpiry(req("GET", `/api/v1/stock/expiry?${query}`, { who }), noParams);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as Expiry;
};
const key = (r: { productName: string; branchName: string }) => `${r.productName}@${r.branchName}`;
const ctxOf = async (who: string) =>
  (await loadStaffContext(new Headers({ cookie: cookies[who]! }), undefined))!;

beforeAll(async () => {
  await resetTestDatabase();
  orgA = (
    await ensureOrganization(db, {
      name: "A",
      branches: [
        { code: "A1", name: "Main" },
        { code: "A2", name: "Second" },
      ],
    })
  ).id;
  const orgB = (await ensureOrganization(db, { name: "B", branches: [{ code: "B1", name: "B1" }] }))
    .id;
  for (const b of await db.select().from(branch)) branches[b.code] = b.id;
  // Sees stock but neither cost nor the second location.
  const [clerk] = await db
    .insert(role)
    .values({ organizationId: orgA, name: "Stock Clerk" })
    .returning();
  await db.insert(rolePermission).values(
    ["dashboard.view", "products.view", "stock.view"].map((permission) => ({
      roleId: clerk!.id,
      permission,
    })),
  );
  // Prints labels but does not see stock.
  const [labeller] = await db
    .insert(role)
    .values({ organizationId: orgA, name: "Label Maker" })
    .returning();
  await db.insert(rolePermission).values({ roleId: labeller!.id, permission: "products.view" });
  for (const [username, org, roleName, only] of [
    ["labeller_a", orgA, "Label Maker", null],
    ["owner_a", orgA, "Owner", null],
    ["clerk_a1", orgA, "Stock Clerk", "A1"],
    ["cashier_a", orgA, "Cashier", null],
    ["owner_b", orgB, "Owner", null],
  ] as const) {
    await createStaff({
      organizationId: org,
      name: username,
      email: `${username}@example.test`,
      username,
      password: PASSWORD,
      roleName,
      allBranches: only === null,
      branchIds: only ? [branches[only]!] : [],
    });
    const res = await authPost(
      "/sign-in/username",
      { username, password: PASSWORD },
      { ip: freshIp() },
    );
    cookies[username] = cookieFrom(res);
  }
  const post = async (
    handler: (r: Request, p: typeof noParams) => Promise<Response>,
    who: string,
    path: string,
    b: unknown,
  ) => {
    const res = await handler(req("POST", path, { who, body: b }), noParams);
    expect(res.status, await res.clone().text()).toBe(201);
    return ((await res.json()) as { id: string }).id;
  };
  const unitBody = { name: "Tablet", shortName: "Tab", allowDecimal: false };
  unitId = await post(postUnit, "owner_a", "/api/v1/units", unitBody);
  const unitB = await post(postUnit, "owner_b", "/api/v1/units", unitBody);
  categoryId = await post(postCategory, "owner_a", "/api/v1/categories", { name: "Analgesic" });
  brandId = await post(postBrand, "owner_a", "/api/v1/brands", { name: "Beximco" });
  const productOf = (who: string, name: string, over: Record<string, unknown> = {}) =>
    post(postProduct, who, "/api/v1/products", {
      name,
      barcodeType: "c128",
      unitId: who === "owner_b" ? unitB : unitId,
      purchasePrice: "1.00",
      sellingPrice: "1.50",
      packs: [],
      barcodes: [],
      ...over,
    });
  products.napa = await productOf("owner_a", "Napa", {
    categoryId,
    brandId,
    alertQuantity: "20",
    strength: "500 mg",
  });
  products.seclo = await productOf("owner_a", "Seclo", { alertQuantity: "5" });
  products.zimax = await productOf("owner_a", "Zimax");
  products.dormant = await productOf("owner_a", "Dormant");
  products.empty = await productOf("owner_a", "Empty", { alertQuantity: "10" });
  products.edge = await productOf("owner_a", "Edge");
  const napaB = await productOf("owner_b", "Napa B");
  const open = async (
    who: string,
    productId: string,
    branchCode: string,
    lines: [quantity: number, unitCost: string, lot: string | null, expiryDate: string | null][],
  ) => {
    const res = await postOpening(
      req("POST", `/api/v1/products/${productId}/opening-stock`, {
        who,
        key: newKey(),
        body: {
          branchId: branches[branchCode],
          lines: lines.map(([quantity, unitCost, lotNumber, expiryDate]) => ({
            quantity: String(quantity),
            unitCost,
            lotNumber: lotNumber ?? "",
            expiryDate,
          })),
        },
      }),
      idParams(productId),
    );
    expect(res.status, await res.clone().text()).toBe(201);
  };
  await open("owner_a", products.napa, "A1", [
    [15, "0.80", "N1", inDays(10)],
    [30, "1.00", "N2", inDays(200)],
  ]);
  await open("owner_a", products.napa, "A2", [[5, "0.80", "NX", inDays(-3)]]);
  await open("owner_a", products.seclo, "A1", [[5, "2.00", null, null]]);
  await open("owner_a", products.zimax, "A1", [[7, "10.00", "Z1", inDays(45)]]);
  await open("owner_a", products.dormant, "A1", [[3, "1.00", "D1", inDays(75)]]);
  await open("owner_a", products.edge, "A2", [
    [1, "1.00", "E0", inDays(0)],
    [1, "1.00", "E30", inDays(30)],
    [1, "1.00", "E31", inDays(31)],
    [1, "1.00", "E90", inDays(90)],
    [1, "1.00", "E91", inDays(91)],
  ]);
  await open("owner_b", napaB, "B1", [[9, "1.00", null, null]]);
  // Dormant is switched off while it still holds stock.
  const got = (await (
    await getProduct(
      req("GET", `/api/v1/products/${products.dormant}`, { who: "owner_a" }),
      idParams(products.dormant),
    )
  ).json()) as { updatedAt: string };
  const off = await putStatus(
    req("PUT", `/api/v1/products/${products.dormant}/status`, {
      who: "owner_a",
      body: { active: false, expectedUpdatedAt: got.updatedAt },
    }),
    idParams(products.dormant),
  );
  expect(off.status, await off.clone().text()).toBe(200);
});

afterAll(async () => {
  await sql.end();
});

describe("stock report, stock expiry and alerts (M04.05)", () => {
  it("refuses the signed-out and those without stock.view", async () => {
    for (const [handler, path] of [
      [getReport, "/api/v1/stock/report"],
      [exportReport, "/api/v1/stock/report/export"],
      [getExpiry, "/api/v1/stock/expiry"],
      [exportExpiry, "/api/v1/stock/expiry/export"],
    ] as const) {
      expect((await handler(req("GET", path, {}), noParams)).status, path).toBe(401);
      expect((await handler(req("GET", path, { who: "cashier_a" }), noParams)).status, path).toBe(
        403,
      );
    }
    for (const bad of ["view=most", "sort=cost", "branch=1", "pageSize=7", "category=x"]) {
      const res = await getReport(
        req("GET", `/api/v1/stock/report?${bad}`, { who: "owner_a" }),
        noParams,
      );
      expect(res.status, bad).toBe(422);
    }
    const res = await getExpiry(
      req("GET", "/api/v1/stock/expiry?view=d45", { who: "owner_a" }),
      noParams,
    );
    expect(res.status).toBe(422);
  });

  it("status rule: out at zero, low at or below the alert quantity", () => {
    expect(stockStatus(0, null)).toBe("out");
    expect(stockStatus(0, 10)).toBe("out");
    expect(stockStatus(10, 10)).toBe("low");
    expect(stockStatus(11, 10)).toBe("ok");
    expect(stockStatus(1, null)).toBe("ok");
    expect(stockStatus(1, 0)).toBe("ok");
    expect(daysUntil("2026-03-01", "2026-02-27")).toBe(2);
    expect(daysUntil("2024-03-01", "2024-02-27")).toBe(3);
    expect(daysUntil("2026-01-01", "2026-01-01")).toBe(0);
    expect(daysUntil("2025-12-31", "2026-01-01")).toBe(-1);
  });

  it("stock report: one row per product and location, with quantities, status, expiry and value", async () => {
    const all = await report("owner_a");
    expect(all.total).toBe(11);
    expect(all.costVisible).toBe(true);
    expect(all.items.map(key)).toEqual([
      "Dormant@Main",
      "Edge@Main",
      "Edge@Second",
      "Empty@Main",
      "Empty@Second",
      "Napa 500 mg@Main",
      "Napa 500 mg@Second",
      "Seclo@Main",
      "Seclo@Second",
      "Zimax@Main",
      "Zimax@Second",
    ]);
    const by = new Map(all.items.map((r) => [key(r), r]));
    expect(by.get("Napa 500 mg@Main")).toMatchObject({
      sku: expect.any(String),
      categoryName: "Analgesic",
      brandName: "Beximco",
      unitShortName: "Tab",
      quantity: 45,
      alertQuantity: 20,
      status: "ok",
      nextExpiry: inDays(10),
      expiry: "soon",
      value: 15 * 80 + 30 * 100,
    });
    expect(by.get("Napa 500 mg@Second")).toMatchObject({
      quantity: 5,
      status: "low",
      nextExpiry: inDays(-3),
      expiry: "expired",
      value: 400,
    });
    expect(by.get("Seclo@Main")).toMatchObject({
      quantity: 5,
      alertQuantity: 5,
      status: "low",
      nextExpiry: null,
      expiry: "none",
      value: 1000,
    });
    expect(by.get("Seclo@Second")).toMatchObject({ quantity: 0, status: "out", value: 0 });
    expect(by.get("Zimax@Main")).toMatchObject({ quantity: 7, status: "ok", value: 7000 });
    expect(by.get("Dormant@Main")).toMatchObject({ quantity: 3, value: 300 });
    expect(by.get("Edge@Second")).toMatchObject({
      quantity: 5,
      nextExpiry: TODAY,
      expiry: "expired",
    });
    expect(by.get("Empty@Main")).toMatchObject({
      quantity: 0,
      alertQuantity: 10,
      status: "out",
      nextExpiry: null,
    });
    // The switched-off product shows only where it still holds stock.
    expect(by.has("Dormant@Second")).toBe(false);
    expect(all.valueTotal).toBe(4200 + 400 + 1000 + 7000 + 300 + 500);
    expect(all.valueTotal).toBe(all.items.reduce((n, r) => n + (r.value ?? 0), 0));
    // The quantities are the ledger's.
    const [ledger] = await sql<{ q: number; v: string }[]>`
      select sum(m.quantity)::int as q, sum(m.quantity * m.unit_cost)::text as v
      from stock_movement m where m.organization_id = ${orgA}`;
    expect(all.items.reduce((n, r) => n + r.quantity, 0)).toBe(ledger!.q);
    expect(all.valueTotal).toBe(Number(ledger!.v));
  });

  it("stock report: views, filters, search, sort and paging", async () => {
    const keys = async (query: string) => (await report("owner_a", query)).items.map(key);
    expect(await keys("view=in")).toEqual([
      "Dormant@Main",
      "Edge@Second",
      "Napa 500 mg@Main",
      "Napa 500 mg@Second",
      "Seclo@Main",
      "Zimax@Main",
    ]);
    expect(await keys("view=out")).toEqual([
      "Edge@Main",
      "Empty@Main",
      "Empty@Second",
      "Seclo@Second",
      "Zimax@Second",
    ]);
    expect(await keys("view=alert")).toEqual([
      "Empty@Main",
      "Empty@Second",
      "Napa 500 mg@Second",
      "Seclo@Main",
      "Seclo@Second",
    ]);
    // Every row is in exactly one of in / out.
    expect(
      (await report("owner_a", "view=in")).total + (await report("owner_a", "view=out")).total,
    ).toBe(11);
    expect(await keys(`branch=${branches.A1}`)).toEqual([
      "Dormant@Main",
      "Edge@Main",
      "Empty@Main",
      "Napa 500 mg@Main",
      "Seclo@Main",
      "Zimax@Main",
    ]);
    const a2 = await report("owner_a", `branch=${branches.A2}`);
    expect(a2.total).toBe(5);
    expect(a2.valueTotal).toBe(400 + 500);
    expect(await keys(`category=${categoryId}`)).toEqual([
      "Napa 500 mg@Main",
      "Napa 500 mg@Second",
    ]);
    expect((await report("owner_a", "category=none")).total).toBe(9);
    expect(await keys(`brand=${brandId}&view=in&branch=${branches.A2}`)).toEqual([
      "Napa 500 mg@Second",
    ]);
    expect((await report("owner_a", "brand=none")).total).toBe(9);
    expect((await report("owner_a", `unit=${unitId}`)).total).toBe(11);
    expect((await report("owner_a", `unit=${crypto.randomUUID()}`)).total).toBe(0);
    expect(await keys("q=NAP")).toEqual(["Napa 500 mg@Main", "Napa 500 mg@Second"]);
    expect(await keys("q=500")).toEqual(["Napa 500 mg@Main", "Napa 500 mg@Second"]);
    expect((await report("owner_a", "q=%25")).total).toBe(0);
    expect((await keys("sort=quantity&dir=desc")).slice(0, 2)).toEqual([
      "Napa 500 mg@Main",
      "Zimax@Main",
    ]);
    expect((await keys("sort=value&dir=desc")).slice(0, 2)).toEqual([
      "Zimax@Main",
      "Napa 500 mg@Main",
    ]);
    // Earliest expiry first; rows with nothing that expires come last either way.
    const byExpiry = await report("owner_a", "sort=expiry&view=in");
    expect(byExpiry.items.map(key)).toEqual([
      "Napa 500 mg@Second",
      "Edge@Second",
      "Napa 500 mg@Main",
      "Zimax@Main",
      "Dormant@Main",
      "Seclo@Main",
    ]);
    expect((await keys("sort=expiry&dir=desc&view=in")).at(-1)).toBe("Seclo@Main");
    expect((await keys("sort=location&dir=desc"))[0]).toMatch(/@Second$/);
    const page2 = await report("owner_a", "pageSize=10&page=2");
    expect(page2.total).toBe(11);
    expect(page2.items.map(key)).toEqual(["Zimax@Second"]);
    expect(page2.valueTotal).toBe(13400);
  });

  it("limits a user to their locations and hides cost without catalog.manage", async () => {
    const mine = await report("clerk_a1");
    expect(mine.items.every((r) => r.branchName === "Main")).toBe(true);
    expect(mine.total).toBe(6);
    expect(mine.costVisible).toBe(false);
    expect(mine.valueTotal).toBeNull();
    expect(mine.items.every((r) => r.value === null)).toBe(true);
    expect((await report("clerk_a1", `branch=${branches.A2}`)).total).toBe(0);
    expect((await expiry("clerk_a1", `branch=${branches.A2}`)).total).toBe(0);
    expect((await expiry("clerk_a1")).items.every((r) => r.branchName === "Main")).toBe(true);
    // Sorting by value falls back to the name: the order must not leak cost.
    expect((await report("clerk_a1", "sort=value&dir=desc")).items.map(key)).toEqual(
      mine.items.map(key).reverse(),
    );
    expect((await report("clerk_a1", "sort=value")).items.map(key)).toEqual(mine.items.map(key));
    const csv = await (
      await exportReport(req("GET", "/api/v1/stock/report/export", { who: "clerk_a1" }), noParams)
    ).text();
    const csvLines = csv.trim().split(/\r?\n/);
    expect(csvLines[0]).not.toContain("Stock Value");
    expect(csv).not.toContain("70.00");
    // No value cell either: every row is as wide as the heading.
    const width = csvLines[0]!.split(",").length;
    expect(csvLines).toHaveLength(7);
    expect(csvLines.every((line) => line.split(",").length === width)).toBe(true);
    // Another organization sees only its own stock, and A's ids select nothing there.
    const b = await report("owner_b");
    expect(b.items.map(key)).toEqual(["Napa B@B1"]);
    expect(b.valueTotal).toBe(900);
    expect((await report("owner_b", `branch=${branches.A1}`)).total).toBe(0);
    expect((await report("owner_b", `category=${categoryId}`)).total).toBe(0);
    expect((await expiry("owner_b")).total).toBe(1);
    const optionsB = await stockFilterOptions(await ctxOf("owner_b"));
    expect(optionsB.categories).toEqual([]);
    expect(optionsB.brands).toEqual([]);
    expect(optionsB.units).toHaveLength(1);
    expect(optionsB.units[0]!.id).not.toBe(unitId);
    expect((await stockFilterOptions(await ctxOf("owner_a"))).units).toEqual([
      { id: unitId, name: "Tablet" },
    ]);
    expect((await stockFilterOptions(await ctxOf("clerk_a1"))).branches).toEqual([
      { id: branches.A1, name: "Main" },
    ]);
  });

  it("stock expiry: one row per batch with stock, soonest first, with the day counts", async () => {
    const all = await expiry("owner_a");
    expect(all.total).toBe(11);
    expect(all.items.map((r) => [r.lotNumber, r.daysLeft, r.expiry])).toEqual([
      ["NX", -3, "expired"],
      ["E0", 0, "expired"],
      ["N1", 10, "soon"],
      ["E30", 30, "soon"],
      ["E31", 31, "soon"],
      ["Z1", 45, "soon"],
      ["D1", 75, "soon"],
      ["E90", 90, "soon"],
      ["E91", 91, "ok"],
      ["N2", 200, "ok"],
      [null, null, "none"],
    ]);
    expect(all.items[0]).toMatchObject({
      productName: "Napa 500 mg",
      branchName: "Second",
      quantity: 5,
      expiryDate: inDays(-3),
    });
    const lots = async (query: string) =>
      (await expiry("owner_a", query)).items.map((r) => r.lotNumber);
    // Q4 / D62: a batch is expired from the morning of its expiry date.
    expect(await lots("view=expired")).toEqual(["NX", "E0"]);
    expect(await lots("view=d30")).toEqual(["N1", "E30"]);
    expect(await lots("view=d60")).toEqual(["N1", "E30", "E31", "Z1"]);
    expect(await lots("view=d90")).toEqual(["N1", "E30", "E31", "Z1", "D1", "E90"]);
    expect(await lots("view=none")).toEqual([null]);
    expect(await lots("view=attention")).toEqual([
      "NX",
      "E0",
      "N1",
      "E30",
      "E31",
      "Z1",
      "D1",
      "E90",
    ]);
    expect(await lots(`view=d90&branch=${branches.A1}`)).toEqual(["N1", "Z1", "D1"]);
    expect(await lots(`category=${categoryId}`)).toEqual(["NX", "N1", "N2"]);
    expect(await lots("q=zim")).toEqual(["Z1"]);
    expect((await lots("dir=desc")).slice(0, 2)).toEqual(["N2", "E91"]);
    expect((await lots("dir=desc")).at(-1)).toBeNull();
    expect((await lots("sort=quantity&dir=desc"))[0]).toBe("N2");
    expect((await lots("sort=lot")).slice(0, 3)).toEqual([null, "D1", "E0"]);
    const page2 = await expiry("owner_a", "pageSize=10&page=2");
    expect(page2.total).toBe(11);
    expect(page2.items).toHaveLength(1);
  });

  it("exports carry the filters, the sort and every page", async () => {
    const csv = await (
      await exportReport(
        req(
          "GET",
          `/api/v1/stock/report/export?view=in&branch=${branches.A1}&sort=quantity&dir=desc`,
          {
            who: "owner_a",
          },
        ),
        noParams,
      )
    ).text();
    const lines = csv.trim().split(/\r?\n/);
    expect(lines[0]!.replace(/^﻿/, "")).toBe(
      "Product,SKU,Location,Rack / Row / Position,Category,Brand,Current Stock,Unit,Alert Quantity,Status,Earliest Expiry,Stock Value",
    );
    expect(lines).toHaveLength(5);
    expect(lines[1]).toMatch(
      new RegExp(
        `^Napa 500 mg,[^,]+,Main,,Analgesic,Beximco,45,Tab,20,In stock,${formatDisplayDate(inDays(10))},42\\.00$`,
      ),
    );
    expect(lines[3]).toMatch(/^Seclo,[^,]+,Main,,,,5,Tab,5,Low,,10\.00$/);
    const xlsx = await exportReport(
      req("GET", "/api/v1/stock/report/export?format=xlsx", { who: "owner_a" }),
      noParams,
    );
    expect(xlsx.headers.get("content-type")).toContain("spreadsheetml");
    const exp = await (
      await exportExpiry(
        req("GET", "/api/v1/stock/expiry/export?view=d30", { who: "owner_a" }),
        noParams,
      )
    ).text();
    const expLines = exp.trim().split(/\r?\n/);
    expect(expLines[0]!.replace(/^﻿/, "")).toBe(
      "Product,SKU,Location,Stock Left,Unit,Lot Number,EXP Date,Days Left,Status",
    );
    expect(expLines).toHaveLength(3);
    expect(expLines[2]).toMatch(
      new RegExp(`^Edge,[^,]+,Second,1,Tab,E30,${formatDisplayDate(inDays(30))},30,Expires soon$`),
    );
    const expired = await (
      await exportExpiry(
        req("GET", "/api/v1/stock/expiry/export?view=expired", { who: "owner_a" }),
        noParams,
      )
    ).text();
    expect(expired.trim().split(/\r?\n/)[2]).toMatch(
      new RegExp(`^Edge,[^,]+,Second,1,Tab,E0,${formatDisplayDate(TODAY)},0,Expired$`),
    );
  });

  it("dashboard alerts equal the views for the same location", async () => {
    const owner = await ctxOf("owner_a");
    const a1 = await stockAlerts(owner, branches.A1!);
    expect(a1.low.count).toBe(2);
    expect(a1.low.items.map(key)).toEqual(["Empty@Main", "Seclo@Main"]);
    expect(a1.expiry).toMatchObject({ expired: 0, soon: 3 });
    expect(a1.expiry.items.map((r) => r.lotNumber)).toEqual(["N1", "Z1", "D1"]);
    const a2 = await stockAlerts(owner, branches.A2!);
    expect(a2.low.count).toBe((await report("owner_a", `view=alert&branch=${branches.A2}`)).total);
    expect(a2.low.count).toBe(3);
    expect(a2.expiry).toMatchObject({ expired: 2, soon: 3 });
    // The dashboard's "View all" opens exactly what it counted.
    expect((await expiry("owner_a", `view=attention&branch=${branches.A2}`)).total).toBe(5);
    expect((await expiry("owner_a", `view=attention&branch=${branches.A1}`)).total).toBe(3);
    // Expired first, then the soonest; five at most.
    expect(a2.expiry.items.map((r) => r.lotNumber)).toEqual(["NX", "E0", "E30", "E31", "E90"]);
    // A location the user does not work in gives nothing; no stock.view is refused.
    const clerk = await ctxOf("clerk_a1");
    expect(await stockAlerts(clerk, branches.A2!)).toMatchObject({
      low: { count: 0 },
      expiry: { expired: 0, soon: 0 },
    });
    await expect(stockAlerts(await ctxOf("cashier_a"), branches.A1!)).rejects.toMatchObject({
      status: 403,
    });
  });

  it("a batch that is used up leaves the expiry view; its product shows as out of stock", async () => {
    // Stands for a sale of all 7 Zimax (sales arrive in M05).
    const [z] = await sql<{ batch_id: string }[]>`
      select batch_id from stock_balance where product_id = ${products.zimax!}`;
    await sql`insert into stock_movement (organization_id, branch_id, product_id, batch_id, type, quantity, unit_cost, business_date, note)
              values (${orgA}, ${branches.A1!}, ${products.zimax!}, ${z!.batch_id}, 'opening_reversal', -7, 1000, ${TODAY}, 'test: stands for a sale')`;
    await sql`update stock_balance set quantity = 0 where batch_id = ${z!.batch_id}`;
    expect((await expiry("owner_a")).total).toBe(10);
    expect((await expiry("owner_a", "q=zim")).total).toBe(0);
    const after = await report("owner_a", "q=zimax");
    expect(after.items.map((r) => [r.branchName, r.quantity, r.status, r.nextExpiry])).toEqual([
      ["Main", 0, "out", null],
      ["Second", 0, "out", null],
    ]);
    expect((await report("owner_a")).valueTotal).toBe(13400 - 7000);
  });

  it("dashboard counts every low product, not only the five it lists", async () => {
    for (let n = 1; n <= 9; n++) {
      const res = await postProduct(
        req("POST", "/api/v1/products", {
          who: "owner_a",
          body: {
            name: `Lowline ${n}`,
            barcodeType: "c128",
            unitId,
            purchasePrice: "1.00",
            sellingPrice: "1.50",
            alertQuantity: "1",
            packs: [],
            barcodes: [],
          },
        }),
        noParams,
      );
      expect(res.status, await res.clone().text()).toBe(201);
    }
    const a2 = await stockAlerts(await ctxOf("owner_a"), branches.A2!);
    expect(a2.low.count).toBe(12);
    expect(a2.low.items).toHaveLength(5);
    expect((await report("owner_a", `view=alert&branch=${branches.A2}`)).total).toBe(12);
  });
});

// Runs after the tests above: by now the Zimax batch Z1 is used up.
describe("batches for labels (M04.06, D54)", () => {
  const lots: Record<string, string> = {};
  const short = (list: { lotNumber: string | null; quantity: number }[]) =>
    list.map((b) => [b.lotNumber, b.quantity]);

  beforeAll(async () => {
    const rows = await sql<{ id: string; lot_number: string | null; name: string }[]>`
      select b.id, b.lot_number, p.name from batch b join product p on p.id = b.product_id`;
    for (const r of rows) lots[r.lot_number ?? r.name] = r.id;
  });

  it("offers the batches in stock at the user's locations, first to expire first", async () => {
    const owner = await ctxOf("owner_a");
    const all = await labelBatchOptions(owner, [products.napa!, products.seclo!, products.zimax!]);
    expect(short(all.filter((b) => b.productId === products.napa))).toEqual([
      ["NX", 5],
      ["N1", 15],
      ["N2", 30],
    ]);
    expect(all.filter((b) => b.productId === products.seclo)).toEqual([
      { id: lots.Seclo, productId: products.seclo, lotNumber: null, expiryDate: null, quantity: 5 },
    ]);
    // Used up: no longer offered.
    expect(all.filter((b) => b.productId === products.zimax)).toEqual([]);
    expect(all.find((b) => b.lotNumber === "N1")).toEqual({
      id: lots.N1,
      productId: products.napa,
      lotNumber: "N1",
      expiryDate: inDays(10),
      quantity: 15,
    });
    expect(await labelBatchOptions(owner, [])).toEqual([]);
    // Only the products asked for.
    expect(short(await labelBatchOptions(owner, [products.seclo!]))).toEqual([[null, 5]]);
  });

  it("limits the choice to the user's locations, business and stock permission", async () => {
    const clerk = await ctxOf("clerk_a1");
    expect(short(await labelBatchOptions(clerk, [products.napa!]))).toEqual([
      ["N1", 15],
      ["N2", 30],
    ]);
    expect(await labelBatchOptions(await ctxOf("labeller_a"), [products.napa!])).toEqual([]);
    expect(await labelBatchOptions(await ctxOf("owner_b"), [products.napa!])).toEqual([]);
    await expect(
      labelBatchOptions(await ctxOf("cashier_a"), [products.napa!]),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("resolves the batches a label link names, only within the business", async () => {
    const unknown = "00000000-0000-4000-8000-000000000001";
    const asked = [lots.N1!, lots.Z1!, lots["Napa B"]!, unknown];
    const mine = await batchesForLabels(await ctxOf("owner_a"), asked);
    expect(mine.sort((a, b) => a.lotNumber!.localeCompare(b.lotNumber!))).toEqual([
      {
        id: lots.N1,
        productId: products.napa,
        lotNumber: "N1",
        expiryDate: inDays(10),
        quantity: 0,
      },
      // A used-up batch can still be named: its stickers may be printed late.
      {
        id: lots.Z1,
        productId: products.zimax,
        lotNumber: "Z1",
        expiryDate: inDays(45),
        quantity: 0,
      },
    ]);
    // Needs products.view only.
    expect(await batchesForLabels(await ctxOf("labeller_a"), [lots.N1!])).toHaveLength(1);
    expect((await batchesForLabels(await ctxOf("owner_b"), asked)).map((b) => b.id)).toEqual([
      lots["Napa B"],
    ]);
    expect(await batchesForLabels(await ctxOf("owner_a"), [])).toEqual([]);
    await expect(batchesForLabels(await ctxOf("cashier_a"), asked)).rejects.toMatchObject({
      status: 403,
    });
  });
});
