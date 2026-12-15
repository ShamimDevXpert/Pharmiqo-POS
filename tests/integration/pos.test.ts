import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DELETE as deleteAgentRoute } from "@/app/api/v1/agents/[id]/route";
import { POST as postAgent } from "@/app/api/v1/agents/route";
import { POST as postBrand } from "@/app/api/v1/brands/route";
import { POST as postCategory } from "@/app/api/v1/categories/route";
import { POST as postContact } from "@/app/api/v1/contacts/route";
import { POST as postGroup } from "@/app/api/v1/customer-groups/route";
import { GET as getPosCustomers } from "@/app/api/v1/pos/customers/route";
import { GET as getPosProducts } from "@/app/api/v1/pos/products/route";
import { POST as postOpening } from "@/app/api/v1/products/[id]/opening-stock/route";
import { POST as postProduct } from "@/app/api/v1/products/route";
import { POST as postClose } from "@/app/api/v1/registers/[id]/close/route";
import { POST as postOpen } from "@/app/api/v1/registers/route";
import { GET as getSaleRoute } from "@/app/api/v1/sales/[id]/route";
import { POST as postSaleRoute } from "@/app/api/v1/sales/route";
import { POST as postUnit } from "@/app/api/v1/units/route";
import { businessDate } from "@/lib/dates";
import { loadStaffContext } from "@/server/auth/context";
import { createStaff } from "@/server/auth/staff";
import { branch, role, rolePermission } from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { posOptions, type PosCustomer, type PosProduct } from "@/server/domain/pos";
import type { SaleView } from "@/server/domain/sales";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

const { sql, db } = openTestDb();
const PASSWORD = "Pos-Pass-2026";
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};
const branches: Record<string, string> = {};
const userIds: Record<string, string> = {};
const registers: Record<string, string> = {};
const ids: Record<string, string> = {};
const TODAY = businessDate(new Date());
const day = (offset: number) =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
let keySeq = 0;
const newKey = () => `pos-test-key-${String(++keySeq).padStart(6, "0")}`;

type Result = { id: string; total: number; paid: number; due: number; change: number };
type Problem = {
  error: { code: string; message: string; details?: { path: string; message: string }[] };
};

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
const post = async (
  handler: (r: Request, p: typeof noParams) => Promise<Response>,
  who: string,
  path: string,
  body: unknown,
) => {
  const res = await handler(req("POST", path, { who, body }), noParams);
  expect(res.status, await res.clone().text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
};
const sell = (who: string, body: unknown) =>
  postSaleRoute(req("POST", "/api/v1/sales", { who, body, key: newKey() }), noParams);
const sold = async (who: string, body: unknown) => {
  const res = await sell(who, body);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as Result;
};
const viewed = async (who: string, id: string) => {
  const res = await getSaleRoute(req("GET", `/api/v1/sales/${id}`, { who }), idParams(id));
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as SaleView;
};
const code = async (res: Response, status: number) => {
  expect(res.status, await res.clone().text()).toBe(status);
  return ((await res.json()) as Problem).error.code;
};
const details = async (res: Response, status: number) => {
  expect(res.status, await res.clone().text()).toBe(status);
  return ((await res.json()) as Problem).error.details!.map((d) => `${d.path}: ${d.message}`);
};
const searchProducts = (who: string | undefined, query = "") =>
  getPosProducts(req("GET", `/api/v1/pos/products${query}`, { who }), noParams);
const found = async (who: string, query = "") => {
  const res = await searchProducts(who, query);
  expect(res.status, await res.clone().text()).toBe(200);
  return ((await res.json()) as { items: PosProduct[] }).items;
};
const searchCustomers = (who: string | undefined, query = "") =>
  getPosCustomers(req("GET", `/api/v1/pos/customers${query}`, { who }), noParams);
const customersFound = async (who: string, query = "") => {
  const res = await searchCustomers(who, query);
  expect(res.status, await res.clone().text()).toBe(200);
  return ((await res.json()) as { items: PosCustomer[] }).items;
};
const openRegister = async (who: string, branchCode: string) => {
  registers[who] = await post(postOpen, who, "/api/v1/registers", {
    branchId: branches[branchCode],
    openingCash: "1000",
  });
};
const line = (productKey: string, quantity: number, over: Record<string, unknown> = {}) => ({
  productId: ids[productKey],
  quantity: String(quantity),
  ...over,
});
const cash = (amount: string) => ({ method: "cash", amount });
const percent = (value: string) => ({ type: "percent", value });

beforeAll(async () => {
  await resetTestDatabase();
  const orgA = (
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
  const [viewer] = await db
    .insert(role)
    .values({ organizationId: orgA, name: "Viewer" })
    .returning();
  await db.insert(rolePermission).values({ roleId: viewer!.id, permission: "dashboard.view" });
  for (const [username, org, roleName] of [
    ["owner_a", orgA, "Owner"],
    ["manager_a", orgA, "Manager"],
    ["cashier_a", orgA, "Cashier"],
    ["cashier_a2", orgA, "Cashier"],
    ["idle_a", orgA, "Cashier"],
    ["viewer_a", orgA, "Viewer"],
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
      branchIds: [],
    });
    const res = await authPost(
      "/sign-in/username",
      { username, password: PASSWORD },
      { ip: freshIp() },
    );
    cookies[username] = cookieFrom(res);
  }
  for (const u of await sql<{ id: string; username: string }[]>`select id, username from "user"`) {
    userIds[u.username] = u.id;
  }
  // The manager may give up to 5 %.
  await sql`update membership set max_discount_bp = 500 where user_id = ${userIds.manager_a!}`;

  const unitOf = (who: string, name: string, shortName: string) =>
    post(postUnit, who, "/api/v1/units", { name, shortName, allowDecimal: false });
  ids.tablet = await unitOf("owner_a", "Tablet", "Tab");
  ids.strip = await unitOf("owner_a", "Strip", "Str");
  ids.box = await unitOf("owner_a", "Box", "Box");
  ids.unitB = await unitOf("owner_b", "Tablet", "Tab");
  ids.pain = await post(postCategory, "owner_a", "/api/v1/categories", { name: "Pain" });
  ids.cold = await post(postCategory, "owner_a", "/api/v1/categories", { name: "Cold" });
  ids.acme = await post(postBrand, "owner_a", "/api/v1/brands", { name: "Acme" });
  await post(postCategory, "owner_b", "/api/v1/categories", { name: "B Category" });
  await post(postBrand, "owner_b", "/api/v1/brands", { name: "B Brand" });
  const productOf = (who: string, name: string, over: Record<string, unknown> = {}) =>
    post(postProduct, who, "/api/v1/products", {
      name,
      barcodeType: "c128",
      unitId: who === "owner_b" ? ids.unitB : ids.tablet,
      purchasePrice: "1.00",
      sellingPrice: "10.00",
      packs: [],
      barcodes: [],
      ...over,
    });
  ids.napa = await productOf("owner_a", "Napa", {
    genericName: "Paracetamol",
    strength: "500 mg",
    sku: "NAPA500",
    categoryId: ids.pain,
    brandId: ids.acme,
    barcodes: ["8941100000017", "ALT-NAPA"],
    packs: [
      { unitId: ids.box, quantity: "100" },
      { unitId: ids.strip, quantity: "10" },
    ],
  });
  ids.napaExtra = await productOf("owner_a", "Napa Extra", {
    genericName: "Paracetamol + Caffeine",
    sku: "NAPAX",
    categoryId: ids.pain,
    sellingPrice: "2.50",
  });
  ids.ace = await productOf("owner_a", "Ace", { genericName: "Paracetamol", categoryId: ids.cold });
  ids.dormant = await productOf("owner_a", "Napa Old", { sku: "NAPAOLD" });
  // Its barcode is a word other products carry in their names.
  ids.zeta = await productOf("owner_a", "Zeta", { barcodes: ["NAPA"] });
  ids.other = await productOf("owner_b", "Napa", { sku: "NAPA500", barcodes: ["8941100000017"] });
  const open = async (
    who: string,
    productKey: string,
    branchCode: string,
    lines: [quantity: number, lot: string, expiryDate: string | null][],
  ) => {
    const res = await postOpening(
      req("POST", `/api/v1/products/${ids[productKey]}/opening-stock`, {
        who,
        key: newKey(),
        body: {
          branchId: branches[branchCode],
          lines: lines.map(([quantity, lotNumber, expiryDate]) => ({
            quantity: String(quantity),
            unitCost: "1.00",
            lotNumber,
            expiryDate,
          })),
        },
      }),
      idParams(ids[productKey]!),
    );
    expect(res.status, await res.clone().text()).toBe(201);
  };
  await open("owner_a", "napa", "A1", [
    [30, "B", day(90)],
    [20, "A", day(30)],
    [4, "TODAY", TODAY],
    [8, "X", day(-10)],
  ]);
  await open("owner_a", "napa", "A2", [[7, "A2", null]]);
  await open("owner_a", "napaExtra", "A1", [[6, "N", null]]);
  await open("owner_a", "dormant", "A1", [[5, "D", day(100)]]);
  await open("owner_b", "other", "B1", [[9, "BB", day(100)]]);
  await sql`update product set is_active = false where id = ${ids.dormant!}`;

  ids.group = await post(postGroup, "owner_a", "/api/v1/customer-groups", {
    name: "Regulars",
    discountPercent: "7.5",
  });
  const customerOf = (who: string, firstName: string, over: Record<string, unknown> = {}) =>
    post(postContact, who, "/api/v1/contacts", {
      type: "customer",
      kind: "individual",
      firstName,
      mobile: "01712345678",
      ...over,
    });
  ids.regular = await customerOf("owner_a", "Rahim", {
    lastName: "Uddin",
    customerGroupId: ids.group,
    creditLimit: "500",
    mobile: "01911111111",
  });
  ids.plain = await customerOf("owner_a", "Karim");
  ids.gone = await customerOf("owner_a", "Rahima");
  ids.customerB = await customerOf("owner_b", "Rahim");
  ids.supplier = await post(postContact, "owner_a", "/api/v1/contacts", {
    type: "supplier",
    kind: "business",
    businessName: "Rahim Supplies",
    firstName: "Sam",
    mobile: "01812345678",
  });
  await sql`update contact set is_active = false where id = ${ids.gone!}`;
  const agentOf = (who: string, firstName: string, commissionPercent: string) =>
    post(postAgent, who, "/api/v1/agents", { firstName, commissionPercent });
  ids.agent = await agentOf("owner_a", "Zahid", "2.5");
  ids.spare = await agentOf("owner_a", "Babul", "0");
  ids.agentB = await agentOf("owner_b", "Bee", "9");
  const walkIn = await sql<{ id: string }[]>`
    select c.id from contact c join organization o on o.id = c.organization_id
    where c.is_default and o.name = 'A'`;
  ids.walkIn = walkIn[0]!.id;
  await openRegister("cashier_a", "A1");
  await openRegister("cashier_a2", "A2");
  await openRegister("manager_a", "A1");
  await openRegister("owner_b", "B1");
});

afterAll(async () => {
  await sql.end();
});

describe("the counter's lookups (M05.03)", () => {
  it("refuses the signed-out, those who may not sell and a seller without an open register", async () => {
    expect(await code(await searchProducts(undefined), 401)).toBe("UNAUTHENTICATED");
    expect(await code(await searchCustomers(undefined), 401)).toBe("UNAUTHENTICATED");
    expect(await code(await searchProducts("viewer_a"), 403)).toBe("FORBIDDEN");
    expect(await code(await searchCustomers("viewer_a"), 403)).toBe("FORBIDDEN");
    expect(await code(await searchProducts("idle_a"), 409)).toBe("REGISTER_REQUIRED");
    const viewer = (await loadStaffContext(new Headers({ cookie: cookies.viewer_a! }), undefined))!;
    await expect(posOptions(viewer)).rejects.toMatchObject({ status: 403 });
    expect(await code(await searchProducts("cashier_a", "?limit=61"), 422)).toBe("VALIDATION");
    expect(await code(await searchProducts("cashier_a", "?category=x"), 422)).toBe("VALIDATION");
    expect(await code(await searchCustomers("cashier_a", "?limit=21"), 422)).toBe("VALIDATION");
    expect(await code(await searchCustomers("cashier_a", `?q=${"x".repeat(101)}`), 422)).toBe(
      "VALIDATION",
    );
  });

  it("products: active ones of the own business with what can be sold at the register's location", async () => {
    const all = await found("cashier_a");
    expect(all.map((p) => p.name)).toEqual(["Ace", "Napa", "Napa Extra", "Zeta"]);
    const napa = all[1]!;
    expect(napa).toEqual({
      id: ids.napa,
      name: "Napa",
      genericName: "Paracetamol",
      strength: "500 mg",
      sku: "NAPA500",
      unitId: ids.tablet,
      unitName: "Tablet",
      unitShortName: "Tab",
      sellingPrice: 1000,
      packs: [
        { unitId: ids.strip, unitName: "Strip", quantity: 10 },
        { unitId: ids.box, unitName: "Box", quantity: 100 },
      ],
      // Lots A and B; the lot that expires today and the expired one are not for sale (D62).
      sellable: 50,
      expired: 12,
      nextExpiry: day(30),
      exact: false,
    });
    expect(JSON.stringify(all)).not.toMatch(/cost|purchasePrice/i);
    expect(all[0]).toMatchObject({ sellable: 0, expired: 0, nextExpiry: null, packs: [] });
    expect(all[2]).toMatchObject({ sellable: 6, expired: 0, nextExpiry: null, sellingPrice: 250 });
    // The same product from a register at the other location.
    expect((await found("cashier_a2")).find((p) => p.id === ids.napa)).toMatchObject({
      sellable: 7,
      expired: 0,
      nextExpiry: null,
    });
    // Another business sees its own product only.
    const theirs = await found("owner_b");
    expect(theirs.map((p) => p.id)).toEqual([ids.other]);
    expect(theirs[0]).toMatchObject({ sellable: 9 });
  });

  it("products: search by name, generic name, SKU or barcode; a scanned code is an exact hit", async () => {
    const names = async (query: string) => (await found("cashier_a", query)).map((p) => p.name);
    // The product whose code is exactly the text comes first, then the names that begin with it.
    expect(await names("?q=napa")).toEqual(["Zeta", "Napa", "Napa Extra"]);
    expect((await found("cashier_a", "?q=napa")).map((p) => p.exact)).toEqual([true, false, false]);
    expect(await names("?q=paracetamol")).toEqual(["Ace", "Napa", "Napa Extra"]);
    expect(await names("?q=caffeine%20napa")).toEqual(["Napa Extra"]);
    expect(await names("?q=500")).toEqual(["Napa"]);
    expect(await names("?q=NAPAOLD")).toEqual([]);
    expect(await names("?q=zzz")).toEqual([]);
    expect(await names("?q=%25")).toEqual([]);
    expect(await names("?q=napa&limit=1")).toEqual(["Zeta"]);
    for (const scanned of ["8941100000017", "napa500", "alt-napa"]) {
      const hits = await found("cashier_a", `?q=${scanned}`);
      expect(hits.map((p) => [p.id, p.exact])).toEqual([[ids.napa, true]]);
    }
    // Part of a code finds the product but is not a scan.
    expect((await found("cashier_a", "?q=89411")).map((p) => [p.id, p.exact])).toEqual([
      [ids.napa, false],
    ]);
    // An exact code comes first, before names that merely contain the text.
    expect((await found("cashier_a", "?q=napax")).map((p) => [p.name, p.exact])).toEqual([
      ["Napa Extra", true],
    ]);
    expect(await names(`?category=${ids.pain}`)).toEqual(["Napa", "Napa Extra"]);
    expect(await names(`?category=${ids.cold}`)).toEqual(["Ace"]);
    expect(await names(`?brand=${ids.acme}`)).toEqual(["Napa"]);
    expect(await names(`?brand=${ids.acme}&category=${ids.cold}`)).toEqual([]);
    expect(await names(`?q=extra&category=${ids.pain}`)).toEqual(["Napa Extra"]);
  });

  it("customers: active customers of the own business, the Walk-in Customer first, with group and due", async () => {
    const all = await customersFound("cashier_a");
    expect(all.map((c) => c.name)).toEqual(["Walk-in Customer", "Karim", "Rahim Uddin"]);
    expect(all[0]).toMatchObject({ id: ids.walkIn, isDefault: true, groupDiscountBp: 0, due: 0 });
    expect(all[2]).toMatchObject({
      id: ids.regular,
      isDefault: false,
      mobile: "01911111111",
      groupName: "Regulars",
      groupDiscountBp: 750,
      creditLimit: 50000,
      due: 0,
    });
    expect(all[1]).toMatchObject({ groupName: null, groupDiscountBp: 0, creditLimit: null });
    const names = async (query: string) =>
      (await customersFound("cashier_a", query)).map((c) => c.name);
    // Not the inactive Rahima, the supplier or the other business's Rahim.
    expect(await names("?q=rahim")).toEqual(["Rahim Uddin"]);
    expect(await names("?q=uddin%20rah")).toEqual(["Rahim Uddin"]);
    expect(await names("?q=0191111")).toEqual(["Rahim Uddin"]);
    expect(await names(`?q=${all[2]!.code}`)).toContain("Rahim Uddin");
    expect(await names("?q=supplies")).toEqual([]);
    expect(await names("?q=_")).toEqual([]);
    expect(await names("?limit=1")).toEqual(["Walk-in Customer"]);
    expect((await customersFound("owner_b", "?q=rahim")).map((c) => c.id)).toEqual([ids.customerB]);
  });

  it("options: the business's own agents, categories and brands", async () => {
    const ctx = (await loadStaffContext(new Headers({ cookie: cookies.cashier_a! }), undefined))!;
    expect(await posOptions(ctx)).toEqual({
      agents: [
        { id: ids.spare, name: "Babul", commissionBp: 0 },
        { id: ids.agent, name: "Zahid", commissionBp: 250 },
      ],
      categories: [
        { id: ids.cold, name: "Cold" },
        { id: ids.pain, name: "Pain" },
      ],
      brands: [{ id: ids.acme, name: "Acme" }],
    });
  });
});

describe("what the counter adds to a sale (D69, D70)", () => {
  it("a customer's due is what their sales still owe, and the search shows it", async () => {
    const sale = await sold("cashier_a", {
      customerId: ids.regular,
      lines: [line("napa", 3)],
      payments: [cash("10")],
    });
    expect(sale).toMatchObject({ total: 3000, paid: 1000, due: 2000 });
    const [rahim] = await customersFound("cashier_a", "?q=rahim");
    expect(rahim).toMatchObject({ due: 2000 });
    expect((await found("cashier_a", "?q=napa500"))[0]).toMatchObject({ sellable: 47 });
    expect((await customersFound("owner_b", "?q=rahim"))[0]).toMatchObject({ due: 0 });
  });

  it("the product's own stock unit may be named as the unit of a line", async () => {
    const sale = await sold("cashier_a", {
      customerId: ids.walkIn,
      lines: [line("napa", 2, { unitId: ids.tablet }), line("napa", 1, { unitId: ids.strip })],
      payments: [cash("120")],
    });
    const view = await viewed("cashier_a", sale.id);
    expect(view.lines.map((l) => [l.enteredQuantity, l.packQuantity, l.quantity])).toEqual([
      [2, 1, 2],
      [1, 10, 10],
    ]);
    expect(
      await details(
        await sell("cashier_a", {
          customerId: ids.walkIn,
          lines: [line("napaExtra", 1, { unitId: ids.strip })],
          payments: [cash("10")],
        }),
        422,
      ),
    ).toEqual([expect.stringMatching(/^lines\.0\.unitId: /)]);
  });

  it("a sale keeps its agent and the commission rate of the day; the agent cannot be deleted afterwards", async () => {
    const sale = await sold("cashier_a", {
      customerId: ids.walkIn,
      agentId: ids.agent,
      lines: [line("napaExtra", 1)],
      payments: [cash("2.50")],
    });
    expect(await viewed("cashier_a", sale.id)).toMatchObject({
      agentName: "Zahid",
      agentCommissionBp: 250,
    });
    await sql`update commission_agent set commission_bp = 900 where id = ${ids.agent!}`;
    expect(await viewed("cashier_a", sale.id)).toMatchObject({ agentCommissionBp: 250 });
    const audit = await sql<{ data: { agentId: string; agentCommissionBp: number } }[]>`
      select data from audit_event where entity_id = ${sale.id} and action = 'sale.posted'`;
    expect(audit[0]!.data).toMatchObject({ agentId: ids.agent, agentCommissionBp: 250 });
    const plain = await sold("cashier_a", {
      customerId: ids.walkIn,
      lines: [line("napaExtra", 1)],
      payments: [cash("2.50")],
    });
    expect(await viewed("cashier_a", plain.id)).toMatchObject({
      agentName: null,
      agentCommissionBp: null,
    });
    const remove = (id: string) =>
      deleteAgentRoute(req("DELETE", `/api/v1/agents/${id}`, { who: "owner_a" }), idParams(id));
    expect(await code(await remove(ids.agent!), 409)).toBe("AGENT_IN_USE");
    expect((await remove(ids.spare!)).status).toBe(204);
    // The database refuses too, whatever the application does.
    await expect(sql`delete from commission_agent where id = ${ids.agent!}`).rejects.toThrow(
      /sale_agent_fk/,
    );
    await expect(
      sql`update sale set agent_commission_bp = null where id = ${sale.id}`,
    ).rejects.toThrow();
  });

  it("an agent of another business, a deleted one or one that is not an id is refused, and nothing is sold", async () => {
    const before = await sql`select count(*)::int n from sale`;
    for (const agentId of [ids.agentB, ids.spare, "00000000-0000-4000-8000-000000000000"]) {
      expect(
        await details(
          await sell("cashier_a", {
            customerId: ids.walkIn,
            agentId,
            lines: [line("napaExtra", 1)],
            payments: [cash("2.50")],
          }),
          422,
        ),
      ).toEqual(["agentId: Choose a commission agent"]);
    }
    expect(
      await code(
        await sell("cashier_a", {
          customerId: ids.walkIn,
          agentId: "nobody",
          lines: [line("napaExtra", 1)],
          payments: [cash("2.50")],
        }),
        422,
      ),
    ).toBe("VALIDATION");
    expect(await sql`select count(*)::int n from sale`).toEqual(before);
  });

  it("a cashier may give a customer their group's discount on the invoice, and no other", async () => {
    const body = (customer: string, discount: unknown, over: Record<string, unknown> = {}) => ({
      customerId: ids[customer],
      lines: [line("napa", 2, over)],
      discount,
      payments: [cash("20")],
    });
    // Rahim's group gives 7.5 %: ৳20.00 − ৳1.50.
    const sale = await sold("cashier_a", body("regular", percent("7.5")));
    expect(sale).toMatchObject({ total: 1850, change: 150 });
    expect((await sold("cashier_a", body("regular", percent("5")))).total).toBe(1900);
    const audit = await sql<{ data: { groupDiscount: boolean } }[]>`
      select data from audit_event where entity_id = ${sale.id} and action = 'sale.posted'`;
    expect(audit[0]!.data.groupDiscount).toBe(true);
    // A percentage too small to take a poisha off: nothing is recorded as the group's.
    const plain = await sold("cashier_a", body("regular", percent("0.01")));
    expect(plain.total).toBe(2000);
    const plainAudit = await sql<{ data: { groupDiscount: boolean } }[]>`
      select data from audit_event where entity_id = ${plain.id} and action = 'sale.posted'`;
    expect(plainAudit[0]!.data.groupDiscount).toBe(false);
    const refused = async (b: unknown) => code(await sell("cashier_a", b), 403);
    expect(await refused(body("regular", percent("7.51")))).toBe("DISCOUNT_NOT_ALLOWED");
    expect(await refused(body("regular", { type: "fixed", value: "1.50" }))).toBe(
      "DISCOUNT_NOT_ALLOWED",
    );
    expect(await refused(body("plain", percent("7.5")))).toBe("DISCOUNT_NOT_ALLOWED");
    expect(await refused(body("walkIn", percent("1")))).toBe("DISCOUNT_NOT_ALLOWED");
    // The group rate is for the invoice: a discount on a line still needs the permission.
    expect(await refused(body("regular", percent("7.5"), { discount: percent("1") }))).toBe(
      "DISCOUNT_NOT_ALLOWED",
    );
    expect(
      await refused(body("regular", { type: "none", value: "" }, { discount: percent("7.5") })),
    ).toBe("DISCOUNT_NOT_ALLOWED");
  });

  it("the group's discount is not held to the seller's personal maximum; anything above it is", async () => {
    const body = (customer: string, value: string) => ({
      customerId: ids[customer],
      lines: [line("napa", 2)],
      discount: percent(value),
      payments: [cash("20")],
    });
    // The manager's own maximum is 5 %.
    expect((await sold("manager_a", body("regular", "7.5"))).total).toBe(1850);
    expect(await code(await sell("manager_a", body("regular", "7.51")), 403)).toBe(
      "DISCOUNT_LIMIT",
    );
    expect(await code(await sell("manager_a", body("plain", "7.5")), 403)).toBe("DISCOUNT_LIMIT");
    expect((await sold("manager_a", body("plain", "5"))).total).toBe(1900);
    const audit = await sql<{ data: { groupDiscount: boolean } }[]>`
      select data from audit_event where action = 'sale.posted' order by id desc limit 1`;
    expect(audit[0]!.data.groupDiscount).toBe(false);
  });

  it("a sale is not posted at another total than the seller was shown (D72)", async () => {
    const body = (expectedTotal: string | undefined) => ({
      customerId: ids.walkIn,
      lines: [line("napaExtra", 2)],
      payments: [cash("10")],
      expectedTotal,
    });
    const count = async () => (await sql<{ n: number }[]>`select count(*)::int n from sale`)[0]!.n;
    const shelf = async () => (await found("cashier_a", "?q=napax"))[0]!.sellable;
    const before = { sales: await count(), shelf: await shelf() };
    // The screen showed 2 × ৳2.50; the price was raised meanwhile.
    await sql`update product set selling_price = 300 where id = ${ids.napaExtra!}`;
    const res = await sell("cashier_a", body("5.00"));
    expect(res.status).toBe(409);
    const problem = ((await res.json()) as Problem).error;
    expect(problem.code).toBe("TOTAL_CHANGED");
    expect(problem.message).toContain("The total is now ৳6.00, not ৳5.00");
    expect(problem.details).toEqual({ total: 600, expectedTotal: 500 });
    expect({ sales: await count(), shelf: await shelf() }).toEqual(before);
    expect(await code(await sell("cashier_a", body("6.01")), 409)).toBe("TOTAL_CHANGED");
    expect(await code(await sell("cashier_a", body("abc")), 422)).toBe("VALIDATION");
    // The total as it is now, or a caller that names none.
    expect(await sold("cashier_a", body("6.00"))).toMatchObject({ total: 600, change: 400 });
    expect(await sold("cashier_a", body(undefined))).toMatchObject({ total: 600 });
    expect({ sales: await count(), shelf: await shelf() }).toEqual({
      sales: before.sales + 2,
      shelf: before.shelf - 4,
    });
  });

  it("a closed register ends the lookups", async () => {
    const id = registers.cashier_a2!;
    const res = await postClose(
      req("POST", `/api/v1/registers/${id}/close`, {
        who: "cashier_a2",
        body: { countedCash: "1000", cardSlips: "0", cheques: "0" },
      }),
      idParams(id),
    );
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await code(await searchProducts("cashier_a2"), 409)).toBe("REGISTER_REQUIRED");
    // Customers can still be looked up; selling itself needs the register.
    expect((await searchCustomers("cashier_a2")).status).toBe(200);
  });
});
