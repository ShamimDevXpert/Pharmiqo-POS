import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as postContact } from "@/app/api/v1/contacts/route";
import { POST as postOpening } from "@/app/api/v1/products/[id]/opening-stock/route";
import { POST as postProduct } from "@/app/api/v1/products/route";
import { POST as postClose } from "@/app/api/v1/registers/[id]/close/route";
import { GET as getCurrent } from "@/app/api/v1/registers/current/route";
import { POST as postOpen } from "@/app/api/v1/registers/route";
import { GET as getSaleRoute } from "@/app/api/v1/sales/[id]/route";
import { GET as exportSalesRoute } from "@/app/api/v1/sales/export/route";
import { GET as listSalesRoute, POST as postSaleRoute } from "@/app/api/v1/sales/route";
import { POST as postUnit } from "@/app/api/v1/units/route";
import { businessDate } from "@/lib/dates";
import { loadStaffContext } from "@/server/auth/context";
import { SYSTEM_ROLES } from "@/server/auth/permissions";
import { createStaff } from "@/server/auth/staff";
import { branch, organization, role, rolePermission } from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { registerPayments, registerSales, type SaleView } from "@/server/domain/sales";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

const { sql, db } = openTestDb();
const PASSWORD = "Sale-Pass-2026";
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};
const branches: Record<string, string> = {};
const userIds: Record<string, string> = {};
const registers: Record<string, string> = {};
const products: Record<string, string> = {};
const units: Record<string, string> = {};
const customers: Record<string, string> = {};
const TODAY = businessDate(new Date());
const YEAR = TODAY.slice(0, 4);
const day = (offset: number) =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
let keySeq = 0;
const newKey = () => `sale-test-key-${String(++keySeq).padStart(6, "0")}`;

type Result = {
  id: string;
  invoiceNo: string;
  total: number;
  paid: number;
  due: number;
  change: number;
};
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
const sell = (who: string | undefined, body: unknown, key: string | null = newKey()) =>
  postSaleRoute(req("POST", "/api/v1/sales", { who, body, key: key ?? undefined }), noParams);
const sold = async (who: string, body: unknown, key = newKey()) => {
  const res = await sell(who, body, key);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as Result;
};
const view = (who: string | undefined, id: string) =>
  getSaleRoute(req("GET", `/api/v1/sales/${id}`, { who }), idParams(id));
const viewed = async (who: string, id: string) => {
  const res = await view(who, id);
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
const openRegister = async (who: string, branchCode: string, openingCash = "1000") => {
  const res = await postOpen(
    req("POST", "/api/v1/registers", {
      who,
      body: { branchId: branches[branchCode], openingCash },
    }),
    noParams,
  );
  expect(res.status, await res.clone().text()).toBe(201);
  registers[who] = ((await res.json()) as { id: string }).id;
};
const expectedCash = async (who: string) =>
  (
    (await (
      await getCurrent(req("GET", "/api/v1/registers/current", { who }), noParams)
    ).json()) as { register: { expectedCash: number } }
  ).register.expectedCash;
const count = async (table: string) =>
  Number((await sql.unsafe<{ n: string }[]>(`select count(*) n from ${table}`))[0]!.n);
const counts = async () => ({
  sales: await count("sale"),
  lines: await count("sale_line"),
  allocations: await count("sale_allocation"),
  payments: await count("sale_payment"),
  movements: await count("stock_movement"),
  keys: await count("idempotency_key"),
});
/** Stock units per lot of a product at a location. */
const stock = async (productKey: string, branchCode = "A1") =>
  Object.fromEntries(
    (
      await sql<{ lot: string | null; quantity: number }[]>`
        select b.lot_number lot, sb.quantity from stock_balance sb join batch b on b.id = sb.batch_id
        where sb.product_id = ${products[productKey]!} and sb.branch_id = ${branches[branchCode]!}`
    ).map((r) => [r.lot ?? "-", r.quantity]),
  );
const line = (productKey: string, quantity: number, over: Record<string, unknown> = {}) => ({
  productId: products[productKey],
  quantity: String(quantity),
  ...over,
});
const cash = (amount: string) => ({ method: "cash", amount });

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
  const addRole = async (name: string, permissions: string[]) => {
    const [r] = await db.insert(role).values({ organizationId: orgA, name }).returning();
    await db
      .insert(rolePermission)
      .values(permissions.map((permission) => ({ roleId: r!.id, permission })));
  };
  // A cashier who may give discounts (the owner sets how much per user).
  await addRole("Senior Cashier", [...SYSTEM_ROLES.Cashier.permissions, "sales.discount"]);
  await addRole("Viewer", ["dashboard.view"]);
  await addRole("Sales Clerk", ["dashboard.view", "sales.view"]);
  for (const [username, org, roleName, only] of [
    ["owner_a", orgA, "Owner", null],
    ["manager_a", orgA, "Manager", null],
    ["manager_a2", orgA, "Manager", "A2"],
    ["senior_a", orgA, "Senior Cashier", null],
    ["cashier_a", orgA, "Cashier", null],
    ["cashier_a1", orgA, "Cashier", "A1"],
    ["racer1_a", orgA, "Cashier", null],
    ["racer2_a", orgA, "Cashier", null],
    ["clerk_a", orgA, "Sales Clerk", null],
    ["viewer_a", orgA, "Viewer", null],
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
  for (const u of await sql<{ id: string; username: string }[]>`select id, username from "user"`) {
    userIds[u.username] = u.id;
  }
  // The senior cashier may give up to 10 %.
  await sql`update membership set max_discount_bp = 1000 where user_id = ${userIds.senior_a!}`;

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
  const unitOf = (who: string, name: string, shortName: string) =>
    post(postUnit, who, "/api/v1/units", { name, shortName, allowDecimal: false });
  units.tablet = await unitOf("owner_a", "Tablet", "Tab");
  units.strip = await unitOf("owner_a", "Strip", "Str");
  units.box = await unitOf("owner_a", "Box", "Box");
  const unitB = await unitOf("owner_b", "Tablet", "Tab");
  const productOf = (who: string, name: string, sellingPrice: string, packs: unknown[] = []) =>
    post(postProduct, who, "/api/v1/products", {
      name,
      barcodeType: "c128",
      unitId: who === "owner_b" ? unitB : units.tablet,
      purchasePrice: "1.00",
      sellingPrice,
      packs,
      barcodes: [],
    });
  const boxed = [
    { unitId: units.strip, quantity: "10" },
    { unitId: units.box, quantity: "100" },
  ];
  products.f1 = await productOf("owner_a", "Fixture One", "10.00");
  products.boxed = await productOf("owner_a", "Boxed", "2.00", boxed);
  products.last = await productOf("owner_a", "Last Unit", "7.00");
  products.edge = await productOf("owner_a", "Edge", "1.00");
  products.midnight = await productOf("owner_a", "Midnight", "1.00");
  products.dormant = await productOf("owner_a", "Dormant", "1.00");
  products.plain = await productOf("owner_a", "Plain", "12.50", boxed);
  products.second = await productOf("owner_a", "Second Only", "1.00");
  products.none = await productOf("owner_a", "No Stock", "1.00");
  products.b = await productOf("owner_b", "B Product", "1.00");
  const open = async (
    who: string,
    productKey: string,
    branchCode: string,
    lines: [quantity: number, unitCost: string, lot: string | null, expiryDate: string | null][],
  ) => {
    const res = await postOpening(
      req("POST", `/api/v1/products/${products[productKey]}/opening-stock`, {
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
      idParams(products[productKey]!),
    );
    expect(res.status, await res.clone().text()).toBe(201);
  };
  // Fixture 1: A 20 (30 days), B 30 (90 days), X 8 already expired. B is received first, so
  // only the expiry date can put A in front of it.
  await open("owner_a", "f1", "A1", [
    [30, "5.00", "B", day(90)],
    [20, "4.00", "A", day(30)],
    [8, "3.00", "X", day(-10)],
  ]);
  await open("owner_a", "boxed", "A1", [[100, "1.00", "BOX", null]]);
  await open("owner_a", "last", "A1", [[1, "1.00", "LAST", day(200)]]);
  await open("owner_a", "edge", "A1", [
    [6, "1.00", "NONE", null],
    [5, "1.00", "TOMORROW", day(1)],
    [4, "1.00", "TODAY", TODAY],
    [3, "1.00", "YESTERDAY", day(-1)],
  ]);
  await open("owner_a", "midnight", "A1", [[2, "1.00", "MID", day(1)]]);
  await open("owner_a", "dormant", "A1", [[5, "1.00", "D", day(100)]]);
  await open("owner_a", "plain", "A1", [[1000, "6.00", "P1", day(300)]]);
  await open("owner_a", "second", "A2", [[9, "1.00", "S2", day(100)]]);
  await open("owner_b", "b", "B1", [[9, "1.00", "BB", day(100)]]);
  await sql`update product set is_active = false where id = ${products.dormant!}`;

  const customerOf = (who: string, firstName: string, over: Record<string, unknown> = {}) =>
    post(postContact, who, "/api/v1/contacts", {
      type: "customer",
      kind: "individual",
      firstName,
      mobile: "01712345678",
      ...over,
    });
  customers.limited = await customerOf("owner_a", "Limited", { creditLimit: "100" });
  customers.open = await customerOf("owner_a", "Unlimited");
  customers.gone = await customerOf("owner_a", "Gone");
  customers.b = await customerOf("owner_b", "Bee");
  customers.supplier = await post(postContact, "owner_a", "/api/v1/contacts", {
    type: "supplier",
    kind: "business",
    businessName: "Supply Co",
    firstName: "Sam",
    mobile: "01812345678",
  });
  await sql`update contact set is_active = false where id = ${customers.gone!}`;
  const walkIn = await sql<{ id: string }[]>`
    select c.id from contact c join organization o on o.id = c.organization_id
    where c.is_default and o.name = 'A'`;
  customers.walkIn = walkIn[0]!.id;
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await sql.end();
});

describe("posting a sale (M05.02)", () => {
  it("default roles: managers may discount, change prices and see every sale; cashiers only sell", () => {
    expect(SYSTEM_ROLES.Manager.permissions).toEqual(
      expect.arrayContaining(["pos.sell", "sales.view", "sales.price", "sales.discount"]),
    );
    for (const p of ["sales.view", "sales.price", "sales.discount"]) {
      expect(SYSTEM_ROLES.Cashier.permissions).not.toContain(p);
    }
  });

  it("refuses the signed-out, those without the permission, a missing key and a seller without a register", async () => {
    const body = { lines: [line("plain", 1)], payments: [cash("12.50")] };
    expect(await code(await sell(undefined, body), 401)).toBe("UNAUTHENTICATED");
    expect(await code(await sell("viewer_a", body), 403)).toBe("FORBIDDEN");
    expect(await code(await sell("clerk_a", body), 403)).toBe("FORBIDDEN");
    expect(await code(await sell("cashier_a", body, null), 422)).toBe("VALIDATION");
    expect(await code(await sell("cashier_a", body, "short"), 422)).toBe("VALIDATION");
    expect(await code(await sell("cashier_a", { lines: [] }), 422)).toBe("VALIDATION");
    const foreign = new Request(`${ORIGIN}/api/v1/sales`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://evil.example",
        cookie: cookies.cashier_a!,
        "idempotency-key": newKey(),
      },
      body: JSON.stringify(body),
    });
    expect(await code(await postSaleRoute(foreign, noParams), 403)).toBe("CSRF");
    // Nobody has opened a register yet.
    const key = newKey();
    expect(await code(await sell("cashier_a", body, key), 409)).toBe("REGISTER_REQUIRED");
    expect(await counts()).toMatchObject({ sales: 0, payments: 0 });
    // The refused request did not use up its key.
    expect(await sql`select 1 from idempotency_key where key = ${key}`).toHaveLength(0);
    for (const who of [
      "senior_a",
      "cashier_a",
      "cashier_a1",
      "manager_a",
      "racer1_a",
      "racer2_a",
    ]) {
      await openRegister(who, "A1");
    }
    await openRegister("owner_b", "B1");
  });

  it("fixture 1: first expiry first, expired stock untouched, discount, change and drawer", async () => {
    const before = await counts();
    const opening = await expectedCash("senior_a");
    const r = await sold("senior_a", {
      lines: [line("f1", 25, { discount: { type: "percent", value: "10" } })],
      payments: [cash("300")],
    });
    expect(r).toMatchObject({
      invoiceNo: `INV${YEAR}/0001`,
      total: 22500,
      paid: 22500,
      due: 0,
      change: 7500,
    });
    // A = 0, B = 25, X = 8 untouched: sellable 25, physical 33.
    expect(await stock("f1")).toEqual({ A: 0, B: 25, X: 8 });
    const after = await counts();
    expect(after).toMatchObject({
      sales: before.sales + 1,
      lines: before.lines + 1,
      allocations: before.allocations + 2,
      payments: before.payments + 1,
      movements: before.movements + 2,
    });
    const allocations = await sql<{ lot: string; quantity: number; unit_cost: string }[]>`
      select b.lot_number lot, a.quantity, a.unit_cost from sale_allocation a
      join batch b on b.id = a.batch_id where a.sale_id = ${r.id} order by a.id`;
    expect(allocations.map((a) => [a.lot, a.quantity, Number(a.unit_cost)])).toEqual([
      ["A", 20, 400],
      ["B", 5, 500],
    ]);
    const movements = await sql<
      {
        lot: string;
        quantity: number;
        unit_cost: string;
        note: string;
        actor_user_id: string;
        business_date: string;
      }[]
    >`
      select b.lot_number lot, m.quantity, m.unit_cost, m.note, m.actor_user_id, m.business_date::text
      from stock_movement m join batch b on b.id = m.batch_id
      where m.type = 'sale' and m.note = ${r.invoiceNo} order by b.lot_number`;
    expect(
      movements.map((m) => [
        m.lot,
        m.quantity,
        Number(m.unit_cost),
        m.actor_user_id,
        m.business_date,
      ]),
    ).toEqual([
      ["A", -20, 400, userIds.senior_a, TODAY],
      ["B", -5, 500, userIds.senior_a, TODAY],
    ]);
    // The drawer grew by what was kept, not by what was handed over.
    expect(await expectedCash("senior_a")).toBe(opening + 22500);
    const payments = await sql<
      { method: string; amount: string; register_id: string; paid_on: string }[]
    >`
      select method, amount, register_id, paid_on::text from sale_payment where sale_id = ${r.id}`;
    expect(payments.map((p) => [p.method, Number(p.amount), p.register_id, p.paid_on])).toEqual([
      ["cash", 22500, registers.senior_a, TODAY],
    ]);
    const [audit] = await sql<
      { action: string; actor_user_id: string; data: Record<string, unknown> }[]
    >`
      select action, actor_user_id, data from audit_event where entity_type = 'sale' and entity_id = ${r.id}`;
    expect(audit).toMatchObject({
      action: "sale.posted",
      actor_user_id: userIds.senior_a,
      data: {
        invoiceNo: r.invoiceNo,
        total: 22500,
        paid: 22500,
        due: 0,
        lineDiscounts: 2500,
        priceChanged: false,
      },
    });

    const v = await viewed("senior_a", r.id);
    expect(v).toMatchObject({
      invoiceNo: r.invoiceNo,
      businessDate: TODAY,
      branchName: "Main",
      registerId: registers.senior_a,
      customerId: customers.walkIn,
      customerCode: "WALK-IN",
      soldByName: "senior_a",
      gross: 25000,
      lineDiscounts: 2500,
      subtotal: 22500,
      discountType: "none",
      discountAmount: 0,
      total: 22500,
      cashTendered: 30000,
      change: 7500,
      paid: 22500,
      due: 0,
      note: null,
    });
    expect(v.lines).toHaveLength(1);
    expect(v.lines[0]).toMatchObject({
      lineNo: 1,
      productName: "Fixture One",
      unitName: "Tablet",
      enteredQuantity: 25,
      packQuantity: 1,
      quantity: 25,
      listPrice: 1000,
      unitPrice: 1000,
      discountType: "percent",
      discountValue: 1000,
      discountAmount: 2500,
      lineTotal: 22500,
    });
    expect(v.lines[0]!.lots.map((l) => [l.lotNumber, l.expiryDate, l.quantity])).toEqual([
      ["A", day(30), 20],
      ["B", day(90), 5],
    ]);
    expect(v.payments.map((p) => [p.method, p.amount])).toEqual([["cash", 22500]]);

    // The receipt's header (D73) comes from the business and the branch as they are now.
    expect(v).toMatchObject({
      organizationName: "A",
      organizationNameBn: null,
      branchNameBn: null,
      branchAddress: null,
      branchPhone: null,
    });
    await db.update(organization).set({ nameBn: "এ ফার্মেসি" }).where(eq(organization.name, "A"));
    await db
      .update(branch)
      .set({ nameBn: "প্রধান", address: "House 9, Dhaka", phone: "01711000000" })
      .where(eq(branch.id, branches.A1!));
    expect(await viewed("senior_a", r.id)).toMatchObject({
      organizationName: "A",
      organizationNameBn: "এ ফার্মেসি",
      branchName: "Main",
      branchNameBn: "প্রধান",
      branchAddress: "House 9, Dhaka",
      branchPhone: "01711000000",
    });
  });

  it("the same request again returns the first answer; the key cannot be used for another", async () => {
    const body = { lines: [line("plain", 2)], payments: [cash("25")] };
    const key = newKey();
    const first = await sold("cashier_a", body, key);
    const before = await counts();
    const stockBefore = await stock("plain");
    const again = await sell("cashier_a", body, key);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(first);
    expect(
      await code(await sell("cashier_a", { ...body, lines: [line("plain", 3)] }, key), 409),
    ).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(await counts()).toEqual(before);
    expect(await stock("plain")).toEqual(stockBefore);
    // A double click: the same request twice at the same moment is one sale.
    const twice = newKey();
    const results = await Promise.all([
      sell("cashier_a", body, twice),
      sell("cashier_a", body, twice),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    const [a, b] = (await Promise.all(results.map((r) => r.json()))) as [Result, Result];
    expect(a).toEqual(b);
    expect((await counts()).sales).toBe(before.sales + 1);
    expect((await stock("plain")).P1).toBe(stockBefore.P1! - 2);
  });

  it("fixture 3: strips and loose tablets out of one box; a later pack change alters nothing", async () => {
    const r = await sold("cashier_a", {
      lines: [line("boxed", 2, { unitId: units.strip }), line("boxed", 3)],
      payments: [cash("46")],
    });
    expect(r).toMatchObject({ total: 4600, change: 0 });
    expect(await stock("boxed")).toEqual({ BOX: 77 });
    // Two lines took from one batch: one movement of 23 in the ledger.
    const movements = await sql<{ quantity: number }[]>`
      select quantity from stock_movement where type = 'sale' and note = ${r.invoiceNo}`;
    expect(movements.map((m) => m.quantity)).toEqual([-23]);
    await sql`update product_pack set quantity = 12 where product_id = ${products.boxed!} and unit_id = ${units.strip!}`;
    const v = await viewed("cashier_a", r.id);
    expect(
      v.lines.map((l) => [l.unitName, l.enteredQuantity, l.packQuantity, l.quantity, l.lineTotal]),
    ).toEqual([
      ["Strip", 2, 10, 20, 4000],
      ["Tablet", 3, 1, 3, 600],
    ]);
    expect(await stock("boxed")).toEqual({ BOX: 77 });
    // From now on a strip is 12.
    const next = await sold("cashier_a", {
      lines: [line("boxed", 1, { unitId: units.strip })],
      payments: [cash("24")],
    });
    expect(next.total).toBe(2400);
    expect(await stock("boxed")).toEqual({ BOX: 65 });
    // A unit the product is not sold in, and a unit of nothing at all.
    expect(
      await details(
        await sell("cashier_a", { lines: [line("f1", 1, { unitId: units.strip })] }),
        422,
      ),
    ).toEqual(["lines.0.unitId: Fixture One is not sold in this unit"]);
    expect(
      await details(
        await sell("cashier_a", {
          lines: [line("boxed", 1, { unitId: "00000000-0000-4000-8000-000000000009" })],
        }),
        422,
      ),
    ).toEqual(["lines.0.unitId: Boxed is not sold in this unit"]);
  });

  it("fixture 4: two cashiers and the last unit; a failure after the stock was taken leaves nothing", async () => {
    const body = { lines: [line("last", 1)], payments: [cash("7")] };
    const before = await counts();
    const results = await Promise.all([sell("racer1_a", body), sell("racer2_a", body)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const lost = results.find((r) => r.status === 409)!;
    const problem = (await lost.json()) as Problem;
    expect(problem.error.code).toBe("INSUFFICIENT_STOCK");
    expect(problem.error.details).toEqual([
      { path: "lines.0.quantity", message: "Only 0 Tablet of Last Unit can be sold" },
    ]);
    expect(await stock("last")).toEqual({ LAST: 0 });
    expect(await counts()).toMatchObject({
      sales: before.sales + 1,
      payments: before.payments + 1,
      movements: before.movements + 1,
      keys: before.keys + 1,
    });

    // Forced failure at the very end of the posting: the payment row is refused.
    await sql.unsafe(`
      create function test_fail_payment() returns trigger as $$
      begin raise exception 'forced failure'; end; $$ language plpgsql;
      create trigger test_fail_payment before insert on sale_payment
        for each row execute function test_fail_payment();`);
    const key = newKey();
    const mid = await counts();
    const stockMid = await stock("plain");
    const cashMid = await expectedCash("cashier_a");
    const [seqMid] = await sql<
      { n: number }[]
    >`select last_number n from document_sequence where kind = 'sale'`;
    try {
      const failed = await sell(
        "cashier_a",
        { lines: [line("plain", 4)], payments: [cash("50")] },
        key,
      );
      expect(await code(failed, 500)).toBe("INTERNAL");
    } finally {
      await sql.unsafe(
        "drop trigger test_fail_payment on sale_payment; drop function test_fail_payment();",
      );
    }
    expect(await counts()).toEqual(mid);
    expect(await stock("plain")).toEqual(stockMid);
    expect(await expectedCash("cashier_a")).toBe(cashMid);
    expect(await sql`select 1 from idempotency_key where key = ${key}`).toHaveLength(0);
    // The same request goes through afterwards, with the next invoice number: no gap.
    const retried = await sold(
      "cashier_a",
      { lines: [line("plain", 4)], payments: [cash("50")] },
      key,
    );
    expect(retried.invoiceNo).toBe(`INV${YEAR}/${String(seqMid!.n + 1).padStart(4, "0")}`);
    expect((await stock("plain")).P1).toBe(stockMid.P1! - 4);
  });

  it("fixture 7: the expiry cutoff, no expiry date, inactive and unknown products", async () => {
    // Yesterday 3 and today 4 are expired; tomorrow 5 and "no expiry" 6 can be sold.
    expect(
      await details(
        await sell("cashier_a", { lines: [line("edge", 12)], payments: [cash("12")] }),
        409,
      ),
    ).toEqual(["lines.0.quantity: Only 11 Tablet of Edge can be sold (7 more are expired)"]);
    const r = await sold("cashier_a", { lines: [line("edge", 11)], payments: [cash("11")] });
    expect(
      (await viewed("cashier_a", r.id)).lines[0]!.lots.map((l) => [l.lotNumber, l.quantity]),
    ).toEqual([
      ["TOMORROW", 5],
      ["NONE", 6],
    ]);
    expect(await stock("edge")).toEqual({ NONE: 0, TOMORROW: 0, TODAY: 4, YESTERDAY: 3 });
    expect(
      await code(await sell("cashier_a", { lines: [line("edge", 1)], payments: [cash("1")] }), 409),
    ).toBe("INSUFFICIENT_STOCK");

    // The same batch across local midnight: sellable at 23:59:59 in Dhaka, expired a second later.
    const midnight = Date.parse(`${day(1)}T00:00:00+06:00`);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(midnight - 1000);
    // A session lasts 12 hours, so the cashier signs in again on that evening's clock.
    const daytime = cookies.cashier_a!;
    cookies.cashier_a = cookieFrom(
      await authPost(
        "/sign-in/username",
        { username: "cashier_a", password: PASSWORD },
        { ip: freshIp() },
      ),
    );
    const late = await sold("cashier_a", { lines: [line("midnight", 1)], payments: [cash("1")] });
    expect((await viewed("cashier_a", late.id)).businessDate).toBe(TODAY);
    vi.setSystemTime(midnight);
    expect(
      await details(
        await sell("cashier_a", { lines: [line("midnight", 1)], payments: [cash("1")] }),
        409,
      ),
    ).toEqual(["lines.0.quantity: Only 0 Tablet of Midnight can be sold (1 more are expired)"]);
    vi.useRealTimers();
    cookies.cashier_a = daytime;
    expect(await stock("midnight")).toEqual({ MID: 1 });

    expect(await details(await sell("cashier_a", { lines: [line("dormant", 1)] }), 422)).toEqual([
      "lines.0.productId: Dormant is no longer sold",
    ]);
    expect(
      await details(
        await sell("cashier_a", {
          lines: [
            line("plain", 1),
            { productId: "00000000-0000-4000-8000-000000000001", quantity: "1" },
            line("b", 1),
          ],
        }),
        422,
      ),
    ).toEqual(["lines.1.productId: Product not found", "lines.2.productId: Product not found"]);
    // Stock at another location is not on this register's shelf.
    expect(
      await details(
        await sell("cashier_a", { lines: [line("second", 1)], payments: [cash("1")] }),
        409,
      ),
    ).toEqual(["lines.0.quantity: Only 0 Tablet of Second Only can be sold"]);
    expect(
      await details(
        await sell("cashier_a", { lines: [line("none", 1)], payments: [cash("1")] }),
        409,
      ),
    ).toEqual(["lines.0.quantity: Only 0 Tablet of No Stock can be sold"]);
    expect(await stock("second", "A2")).toEqual({ S2: 9 });
  });

  it("fixture 8: prices and discounts need their permission and stay within the personal maximum", async () => {
    const before = await counts();
    const off = (type: string, value: string) => ({ discount: { type, value } });
    // A plain cashier: no discount, no other price; the product's own price typed in is fine.
    expect(
      await code(await sell("cashier_a", { lines: [line("plain", 1, off("percent", "1"))] }), 403),
    ).toBe("DISCOUNT_NOT_ALLOWED");
    expect(
      await code(
        await sell("cashier_a", { lines: [line("plain", 1)], ...off("fixed", "0.01") }),
        403,
      ),
    ).toBe("DISCOUNT_NOT_ALLOWED");
    for (const unitPrice of ["12.49", "12.51", "0"]) {
      expect(
        await code(await sell("cashier_a", { lines: [line("plain", 1, { unitPrice })] }), 403),
        unitPrice,
      ).toBe("PRICE_OVERRIDE");
    }
    // The senior cashier may give 10 %, on a line and on the invoice, but not a poisha more.
    for (const body of [
      { lines: [line("plain", 1, off("percent", "10.01"))] },
      { lines: [line("plain", 1, off("fixed", "1.26"))] },
      { lines: [line("plain", 1)], ...off("percent", "10.01") },
      { lines: [line("plain", 1)], ...off("fixed", "1.26") },
      { lines: [line("plain", 2), line("plain", 1, off("percent", "11"))] },
    ]) {
      expect(await code(await sell("senior_a", body), 403), JSON.stringify(body)).toBe(
        "DISCOUNT_LIMIT",
      );
    }
    expect(
      await code(await sell("senior_a", { lines: [line("plain", 1, { unitPrice: "12" })] }), 403),
    ).toBe("PRICE_OVERRIDE");
    expect(await counts()).toEqual(before);

    await sold("cashier_a", {
      lines: [line("plain", 1, { unitPrice: "12.50" })],
      payments: [cash("12.50")],
    });
    // 10 % on the line (1.25) and then 10 % on the invoice (1.125 → 1.13): each within 10 %.
    const both = await sold("senior_a", {
      lines: [line("plain", 1, off("fixed", "1.25"))],
      ...off("percent", "10"),
      payments: [cash("20")],
    });
    expect(both).toMatchObject({ total: 1012, change: 988 });
    expect(await viewed("senior_a", both.id)).toMatchObject({
      gross: 1250,
      lineDiscounts: 125,
      subtotal: 1125,
      discountType: "percent",
      discountValue: 1000,
      discountAmount: 113,
    });
    // A manager has no personal maximum and may change the price.
    const managed = await sold("manager_a", {
      lines: [line("plain", 2, { unitPrice: "9", ...off("percent", "50") })],
      payments: [cash("9")],
      note: "  Staff purchase ",
    });
    expect(managed.total).toBe(900);
    const v = await viewed("manager_a", managed.id);
    expect(v.note).toBe("Staff purchase");
    expect(v.lines[0]).toMatchObject({
      listPrice: 1250,
      unitPrice: 900,
      discountAmount: 900,
      lineTotal: 900,
    });
    const [audit] = await sql<{ data: { priceChanged: boolean } }[]>`
      select data from audit_event where entity_type = 'sale' and entity_id = ${managed.id}`;
    expect(audit!.data.priceChanged).toBe(true);
  });

  it("fixture 8: customers of the own business only; a location taken away stops the selling", async () => {
    const body = (customerId: string | undefined) => ({
      customerId,
      lines: [line("plain", 1)],
      payments: [cash("12.50")],
    });
    for (const key of ["b", "gone", "supplier"]) {
      expect(await details(await sell("cashier_a", body(customers[key])), 422), key).toEqual([
        "customerId: Choose an active customer",
      ]);
    }
    expect(
      await details(await sell("cashier_a", body("00000000-0000-4000-8000-000000000001")), 422),
    ).toEqual(["customerId: Choose an active customer"]);
    const named = await sold("cashier_a", body(customers.open));
    expect(await viewed("cashier_a", named.id)).toMatchObject({
      customerId: customers.open,
      customerName: "Unlimited",
    });
    // The other business sells its own product in its own register, with its own numbers.
    const theirs = await sold("owner_b", { lines: [line("b", 1)], payments: [cash("1")] });
    expect(theirs.invoiceNo).toBe(`INV${YEAR}/0001`);
    expect(await details(await sell("owner_b", { lines: [line("plain", 1)] }), 422)).toEqual([
      "lines.0.productId: Product not found",
    ]);

    // cashier_a1 loses the Main location while their register there is still open.
    await sold("cashier_a1", body(undefined));
    await sql`delete from membership_branch where membership_id in
      (select id from membership where user_id = ${userIds.cashier_a1!})`;
    const before = await counts();
    expect(await code(await sell("cashier_a1", body(undefined)), 403)).toBe("BRANCH_ACCESS");
    expect(await counts()).toEqual(before);
  });

  it("several payments, change from cash only, and credit within the customer's limit", async () => {
    const opening = await expectedCash("cashier_a");
    // ৳125.00: card 50 (slip), bKash 40 (transaction id), cash 50 handed over → 35 kept, 15 change.
    const mixed = await sold("cashier_a", {
      lines: [line("plain", 10)],
      payments: [
        { method: "card", amount: "50", reference: " SLIP-77 " },
        cash("50"),
        { method: "bkash", amount: "40", reference: "TRX9A" },
      ],
    });
    expect(mixed).toMatchObject({ total: 12500, paid: 12500, due: 0, change: 1500 });
    const v = await viewed("cashier_a", mixed.id);
    expect(v.payments.map((p) => [p.method, p.amount, p.reference]).sort()).toEqual([
      ["bkash", 4000, "TRX9A"],
      ["card", 5000, "SLIP-77"],
      ["cash", 3500, null],
    ]);
    expect(v).toMatchObject({ cashTendered: 5000, change: 1500 });
    // Only the cash that stayed counts for the drawer.
    expect(await expectedCash("cashier_a")).toBe(opening + 3500);

    const one = { lines: [line("plain", 1)] };
    for (const payments of [
      [{ method: "card", amount: "12.51" }],
      [{ method: "card", amount: "12.50" }, cash("1")],
      [
        { method: "card", amount: "10" },
        { method: "nagad", amount: "2.51" },
      ],
    ]) {
      expect(await details(await sell("cashier_a", { ...one, payments }), 422)).toEqual([
        "payments: The payments are more than the total",
      ]);
    }
    // Not fully paid: only for a named customer.
    for (const payments of [[], [cash("12.49")]]) {
      expect(await details(await sell("cashier_a", { ...one, payments }), 422)).toEqual([
        "payments: The sale is not fully paid. A credit sale needs a named customer.",
      ]);
    }
    // Limit ৳100: ৳62.50 on credit, then ৳37.50 more is exactly the limit, one poisha more is not.
    const credit = (quantity: number, paid?: string) => ({
      customerId: customers.limited,
      lines: [line("plain", quantity)],
      payments: paid ? [cash(paid)] : [],
    });
    const first = await sold("cashier_a", credit(5));
    expect(first).toMatchObject({ total: 6250, paid: 0, due: 6250, change: 0 });
    expect(await code(await sell("cashier_a", credit(4)), 409)).toBe("CREDIT_LIMIT");
    expect(await code(await sell("cashier_a", credit(4, "12.49")), 409)).toBe("CREDIT_LIMIT");
    const part = await sold("cashier_a", credit(4, "12.50"));
    expect(part).toMatchObject({ total: 5000, paid: 1250, due: 3750 });
    expect(await viewed("cashier_a", part.id)).toMatchObject({ paid: 1250, due: 3750 });
    expect(await code(await sell("cashier_a", credit(1, "12.49")), 409)).toBe("CREDIT_LIMIT");
    // Paying in full is always possible.
    await sold("cashier_a", credit(1, "12.50"));
    // Without a limit there is no ceiling.
    const big = await sold("cashier_a", {
      customerId: customers.open,
      lines: [line("plain", 100)],
    });
    expect(big).toMatchObject({ total: 125000, due: 125000 });
    expect(await expectedCash("cashier_a")).toBe(opening + 3500 + 1250 + 1250);
  });

  it("two credit sales at once cannot both use the last room in the limit", async () => {
    const due = async () =>
      Number(
        (
          await sql<{ due: string }[]>`
            select sum(s.total - coalesce((select sum(amount) from sale_payment p where p.sale_id = s.id), 0)) due
            from sale s where s.customer_id = ${customers.limited!}`
        )[0]!.due,
      );
    const owedBefore = await due();
    expect(owedBefore).toBeGreaterThan(0);
    // Room for ৳50 more: one sale of ৳37.50 fits, two do not.
    await sql`update contact set credit_limit = ${owedBefore + 5000} where id = ${customers.limited!}`;
    const body = { customerId: customers.limited, lines: [line("plain", 3)] };
    const results = await Promise.all([sell("racer1_a", body), sell("racer2_a", body)]);
    expect(
      results.map((r) => r.status).sort(),
      (await Promise.all(results.map((r) => r.clone().text()))).join(" | "),
    ).toEqual([201, 409]);
    expect(
      await code(
        results.find((r) => r.status === 409)!,
        409,
      ),
    ).toBe("CREDIT_LIMIT");
    expect(await due()).toBe(owedBefore + 3750);
  });

  it("a sale is seen by its seller and by those who see all sales at its location", async () => {
    const [mine] = await sql<{ id: string }[]>`
      select id from sale where sold_by = ${userIds.cashier_a!} order by sold_at limit 1`;
    const id = mine!.id;
    expect((await view("cashier_a", id)).status).toBe(200);
    expect((await view("manager_a", id)).status).toBe(200);
    expect((await view("owner_a", id)).status).toBe(200);
    expect((await view("clerk_a", id)).status).toBe(200);
    expect(await code(await view("senior_a", id), 404)).toBe("NOT_FOUND");
    expect(await code(await view("manager_a2", id), 404)).toBe("NOT_FOUND");
    expect(await code(await view("owner_b", id), 404)).toBe("NOT_FOUND");
    expect(await code(await view("viewer_a", id), 403)).toBe("FORBIDDEN");
    expect(await code(await view(undefined, id), 401)).toBe("UNAUTHENTICATED");
    expect(await code(await view("cashier_a", "not-an-id"), 404)).toBe("NOT_FOUND");
    expect(await code(await view("owner_a", "00000000-0000-4000-8000-000000000001"), 404)).toBe(
      "NOT_FOUND",
    );
  });

  it("a register lists its sales, latest first, and its cash sales; a sale opens only for those who may see it", async () => {
    const ctxOf = async (who: string) =>
      (await loadStaffContext(new Headers({ cookie: cookies[who]! }), undefined))!;
    const register = { id: registers.cashier_a!, branchId: branches.A1! };
    const booked = await sql<
      { id: string; invoice_no: string; total: string; paid: string; cash: string }[]
    >`
      select s.id, s.invoice_no, s.total,
        coalesce((select sum(amount) from sale_payment p where p.sale_id = s.id), 0) paid,
        coalesce((select sum(amount) from sale_payment p where p.sale_id = s.id and p.method = 'cash'), 0) cash
      from sale s where s.register_id = ${register.id} order by s.sold_at desc, s.invoice_no desc`;
    expect(booked.length).toBeGreaterThan(5);
    const mine = await registerSales(await ctxOf("cashier_a"), register);
    expect(mine.total).toBe(booked.length);
    expect(mine.items.map((r) => [r.id, r.invoiceNo, r.total, r.paid, r.due, r.canOpen])).toEqual(
      booked.map((b) => [
        b.id,
        b.invoice_no,
        Number(b.total),
        Number(b.paid),
        Number(b.total) - Number(b.paid),
        true,
      ]),
    );
    expect(mine.items.some((r) => r.due > 0)).toBe(true);
    expect(mine.items.find((r) => r.due > 0)!.customerName).toMatch(/Limited|Unlimited/);
    // Only the latest are listed; the count is of all.
    const few = await registerSales(await ctxOf("cashier_a"), register, 2);
    expect(few.total).toBe(booked.length);
    expect(few.items.map((r) => r.id)).toEqual(booked.slice(0, 2).map((b) => b.id));
    // A manager and a clerk with sales.view may open them; another cashier may not; nor may
    // a manager of another location; another business sees nothing at all.
    for (const [who, canOpen] of [
      ["manager_a", true],
      ["clerk_a", true],
      ["senior_a", false],
      ["manager_a2", false],
    ] as const) {
      const seen = await registerSales(await ctxOf(who), register);
      expect(
        seen.items.every((r) => r.canOpen === canOpen),
        who,
      ).toBe(true);
      expect(seen.total, who).toBe(booked.length);
    }
    expect(await registerSales(await ctxOf("owner_b"), register)).toEqual({ total: 0, items: [] });
    // The register's own figure: the cash kept from its sales.
    const current = (await (
      await getCurrent(req("GET", "/api/v1/registers/current", { who: "cashier_a" }), noParams)
    ).json()) as { register: { openingCash: number; cashSales: number; expectedCash: number } };
    const cash = booked.reduce((a, b) => a + Number(b.cash), 0);
    expect(cash).toBeGreaterThan(0);
    expect(current.register.cashSales).toBe(cash);
    expect(current.register.expectedCash).toBe(current.register.openingCash + cash);
  });

  it("closing a register counts its cash sales, also one committed while the closing waited", async () => {
    const id = registers.senior_a!;
    const expected = await expectedCash("senior_a");
    const [cashSales] = await sql<{ n: string }[]>`
      select coalesce(sum(amount), 0) n from sale_payment where register_id = ${id} and method = 'cash'`;
    expect(expected).toBe(100000 + Number(cashSales!.n));
    expect(Number(cashSales!.n)).toBeGreaterThan(0);

    // A sale of ৳5.00 cash is being posted in this register: it holds the register shared.
    const [template] = await sql<{ id: string }[]>`
      select id from sale where register_id = ${id} order by sold_at limit 1`;
    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const posting = sql.begin(async (tx) => {
      await tx`select id from cash_register where id = ${id} for share`;
      locked();
      await hold;
      const [s] = await tx<{ id: string }[]>`
        insert into sale (organization_id, branch_id, register_id, invoice_no, business_date, customer_id, sold_by, subtotal, total)
        select organization_id, branch_id, register_id, 'INV-LATE', business_date, customer_id, sold_by, 500, 500
        from sale where id = ${template!.id} returning id`;
      const [l] = await tx<{ id: string }[]>`
        insert into sale_line (organization_id, sale_id, line_no, product_id, product_name, unit_name, entered_quantity, pack_quantity, quantity, list_price, unit_price, line_total)
        select organization_id, ${s!.id}, 1, product_id, product_name, unit_name, 1, 1, 1, 500, 500, 500
        from sale_line where sale_id = ${template!.id} and line_no = 1 returning id`;
      await tx`
        insert into sale_allocation (organization_id, sale_id, sale_line_id, product_id, batch_id, quantity, unit_cost)
        select organization_id, ${s!.id}, ${l!.id}, product_id, batch_id, 1, unit_cost
        from sale_allocation where sale_id = ${template!.id} limit 1`;
      await tx`
        insert into sale_payment (organization_id, sale_id, register_id, method, amount, paid_on, created_by)
        select organization_id, ${s!.id}, register_id, 'cash', 500, business_date, sold_by
        from sale where id = ${template!.id}`;
    });
    await isLocked;
    const closing = postClose(
      req("POST", `/api/v1/registers/${id}/close`, {
        who: "senior_a",
        body: { countedCash: String((expected + 500) / 100), cardSlips: "0", cheques: "0" },
      }),
      idParams(id),
    );
    // The closing cannot finish while the sale holds the register.
    const early = await Promise.race([
      closing.then(() => "closed"),
      new Promise((resolve) => setTimeout(() => resolve("waiting"), 400)),
    ]);
    expect(early).toBe("waiting");
    release();
    await posting;
    const res = await closing;
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({
      status: "closed",
      expectedCash: expected + 500,
      countedCash: expected + 500,
      difference: 0,
    });
    // No register, no sale.
    expect(
      await code(
        await sell("senior_a", { lines: [line("plain", 1)], payments: [cash("12.50")] }),
        409,
      ),
    ).toBe("REGISTER_REQUIRED");
  });

  it("the database itself keeps a posted sale as it was and consistent", async () => {
    const [s] = await sql<{ id: string; total: string }[]>`
      select id, total from sale where invoice_no <> 'INV-LATE' order by sold_at limit 1`;
    const id = s!.id;
    await expect(
      sql`update sale set total = total - 1, subtotal = subtotal - 1 where id = ${id}`,
    ).rejects.toThrow(/append-only/);
    await expect(sql`delete from sale where id = ${id}`).rejects.toThrow(/append-only/);
    await expect(
      sql`update sale_line set quantity = quantity where sale_id = ${id}`,
    ).rejects.toThrow(/append-only/);
    await expect(sql`delete from sale_line where sale_id = ${id}`).rejects.toThrow(/append-only/);
    await expect(
      sql`update sale_allocation set quantity = 1 where sale_id = ${id}`,
    ).rejects.toThrow(/append-only/);
    await expect(sql`delete from sale_allocation where sale_id = ${id}`).rejects.toThrow(
      /append-only/,
    );
    await expect(sql`update sale_payment set amount = 1 where sale_id = ${id}`).rejects.toThrow(
      /append-only/,
    );
    await expect(sql`delete from sale_payment where sale_id = ${id}`).rejects.toThrow(
      /append-only/,
    );
    for (const table of ["sale", "sale_line", "sale_allocation", "sale_payment"]) {
      await expect(sql.unsafe(`truncate ${table} cascade`)).rejects.toThrow(/append-only/);
    }
    // A line added to a posted sale: its subtotal no longer matches.
    await expect(
      sql.begin(
        (
          tx,
        ) => tx`insert into sale_line (organization_id, sale_id, line_no, product_id, product_name, unit_name, entered_quantity, pack_quantity, quantity, list_price, unit_price, line_total)
          select organization_id, sale_id, 99, product_id, product_name, unit_name, 1, 1, 1, 100, 100, 100
          from sale_line where sale_id = ${id} and line_no = 1`,
      ),
    ).rejects.toThrow(/does not equal its/);
    // More units allocated than the line sold.
    await expect(
      sql.begin(
        (
          tx,
        ) => tx`insert into sale_allocation (organization_id, sale_id, sale_line_id, product_id, batch_id, quantity, unit_cost)
          select a.organization_id, a.sale_id, a.sale_line_id, a.product_id, b.id, 1, 0
          from sale_allocation a join batch b on b.product_id = a.product_id and b.id <> a.batch_id
          where a.sale_id = ${id}
            and not exists (select 1 from sale_allocation x where x.sale_line_id = a.sale_line_id and x.batch_id = b.id)
          limit 1`,
      ),
    ).rejects.toThrow(/not fully allocated/);
    // A payment above the total.
    await expect(
      sql.begin(
        (
          tx,
        ) => tx`insert into sale_payment (organization_id, sale_id, register_id, method, amount, paid_on, created_by)
          select organization_id, id, register_id, 'card', total + 1, business_date, sold_by from sale where id = ${id}`,
      ),
    ).rejects.toThrow(/is paid/);
    // A sale without lines, a line whose total is wrong, a method that is not money.
    await expect(
      sql.begin(
        (
          tx,
        ) => tx`insert into sale (organization_id, branch_id, register_id, invoice_no, business_date, customer_id, sold_by, subtotal, total)
          select organization_id, branch_id, register_id, 'INV-EMPTY', business_date, customer_id, sold_by, 0, 0 from sale where id = ${id}`,
      ),
    ).rejects.toThrow(/does not equal its 0 lines/);
    await expect(
      sql`insert into sale (organization_id, branch_id, register_id, invoice_no, business_date, customer_id, sold_by, subtotal, total)
          select organization_id, branch_id, register_id, invoice_no, business_date, customer_id, sold_by, subtotal, total from sale where id = ${id}`,
    ).rejects.toThrow(/sale_org_invoice_uq/);
    await expect(
      sql`insert into sale (organization_id, branch_id, register_id, invoice_no, business_date, customer_id, sold_by, subtotal, discount_amount, total)
          select organization_id, branch_id, register_id, 'INV-BAD', business_date, customer_id, sold_by, 100, 0, 99 from sale where id = ${id}`,
    ).rejects.toThrow(/sale_totals/);
    await expect(
      sql`insert into sale_payment (organization_id, sale_id, register_id, method, amount, paid_on, created_by)
          select organization_id, id, register_id, 'return_credit', 1, business_date, sold_by from sale where id = ${id}`,
    ).rejects.toThrow(/sale_payment_method_money/);
  });

  it("the books agree: ledger, balances, allocations, payments and invoice numbers", async () => {
    const zero = async (query: string) =>
      expect(Number((await sql.unsafe<{ n: string }[]>(query))[0]!.n), query).toBe(0);
    // Every balance is the sum of its movements.
    await zero(`select count(*) n from stock_balance sb where sb.quantity <>
      (select coalesce(sum(m.quantity), 0) from stock_movement m where m.batch_id = sb.batch_id and m.branch_id = sb.branch_id)`);
    await zero(`select count(*) n from stock_balance where quantity < 0`);
    // What the sales took out of a batch is what their allocations say (the hand-made sale has none).
    await zero(`select count(*) n from (
      select m.batch_id, m.branch_id, -sum(m.quantity) q from stock_movement m where m.type = 'sale' group by 1, 2) l
      full join (
      select a.batch_id, s.branch_id, sum(a.quantity) q from sale_allocation a join sale s on s.id = a.sale_id
      where s.invoice_no <> 'INV-LATE' group by 1, 2) r
      on r.batch_id = l.batch_id and r.branch_id = l.branch_id where l.q is distinct from r.q`);
    await zero(
      `select count(*) n from sale s where s.subtotal <> (select sum(line_total) from sale_line l where l.sale_id = s.id)`,
    );
    await zero(
      `select count(*) n from sale_line l where l.quantity <> (select sum(quantity) from sale_allocation a where a.sale_line_id = l.id)`,
    );
    await zero(
      `select count(*) n from sale s where s.total < (select coalesce(sum(amount), 0) from sale_payment p where p.sale_id = s.id)`,
    );
    // No batch that was expired on the day was sold.
    await zero(`select count(*) n from sale_allocation a join sale s on s.id = a.sale_id join batch b on b.id = a.batch_id
      where b.expiry_date is not null and b.expiry_date <= s.business_date`);
    // Invoice numbers of business A run without a gap.
    const numbers = (
      await sql<{ invoice_no: string }[]>`
        select invoice_no from sale s join organization o on o.id = s.organization_id
        where o.name = 'A' and invoice_no like 'INV2%' order by invoice_no`
    ).map((r) => Number(r.invoice_no.split("/")[1]));
    expect(numbers).toEqual(numbers.map((_, i) => i + 1));
    expect(numbers.length).toBeGreaterThan(15);
  });
  it("D77 the sales list: who sees what, filters, sort, pages, totals and exports", async () => {
    type Row = {
      id: string;
      invoiceNo: string;
      total: number;
      paid: number;
      due: number;
      paymentStatus: string;
      methods: string[];
      items: number;
      soldByName: string;
      customerName: string;
    };
    type List = {
      items: Row[];
      total: number;
      grandTotal: number;
      paidTotal: number;
      dueTotal: number;
    };
    const list = (who: string | undefined, query = "") =>
      listSalesRoute(req("GET", `/api/v1/sales${query}`, { who }), noParams);
    const listed = async (who: string, query = "") => {
      const res = await list(who, query);
      expect(res.status, await res.clone().text()).toBe(200);
      return (await res.json()) as List;
    };
    const ids = async (where: ReturnType<typeof sql>) =>
      (await sql<{ id: string }[]>`select s.id from sale s where ${where}`).map((r) => r.id).sort();
    const all = async (who: string, query = "") => {
      const first = await listed(who, `?pageSize=100${query ? `&${query}` : ""}`);
      const out = [...first.items];
      for (let page = 2; out.length < first.total; page++) {
        out.push(
          ...(await listed(who, `?pageSize=100&page=${page}${query ? `&${query}` : ""}`)).items,
        );
      }
      return { ...first, items: out };
    };

    // A cashier sees only their own sales; a manager every sale at their locations plus their own;
    // a manager of another location and another business see none of these.
    const cashier = await all("cashier_a");
    expect(cashier.items.map((r) => r.id).sort()).toEqual(
      await ids(sql`s.sold_by = ${userIds.cashier_a!}`),
    );
    expect(cashier.total).toBeGreaterThan(5);
    const manager = await all("manager_a");
    expect(manager.items.map((r) => r.id).sort()).toEqual(
      await ids(
        sql`s.organization_id = (select organization_id from sale where sold_by = ${userIds.cashier_a!} limit 1)`,
      ),
    );
    const a2 = await all("manager_a2");
    expect(a2.items.map((r) => r.id).sort()).toEqual(
      await ids(sql`s.branch_id = ${branches.A2!} or s.sold_by = ${userIds.manager_a2!}`),
    );
    expect(
      (await listed("owner_b")).items.every((r) => !manager.items.some((m) => m.id === r.id)),
    ).toBe(true);
    expect(await code(await list("viewer_a"), 403)).toBe("FORBIDDEN");
    expect(await code(await list(undefined), 401)).toBe("UNAUTHENTICATED");
    expect(await code(await list("owner_a", "?payment=nope"), 422)).toBe("VALIDATION");
    expect(await code(await list("owner_a", "?branch=not-an-id"), 422)).toBe("VALIDATION");

    // Figures of each row agree with the payments; status follows from them.
    const pays = new Map(
      (
        await sql<{ id: string; paid: string; methods: string | null; items: string }[]>`
          select s.id,
            coalesce((select sum(amount) from sale_payment p where p.sale_id = s.id), 0) paid,
            (select string_agg(distinct method::text, ',') from sale_payment p where p.sale_id = s.id) methods,
            (select sum(entered_quantity) from sale_line l where l.sale_id = s.id) items
          from sale s`
      ).map((r) => [r.id, r]),
    );
    for (const r of manager.items) {
      const p = pays.get(r.id)!;
      expect([r.paid, r.due, r.items]).toEqual([
        Number(p.paid),
        r.total - Number(p.paid),
        Number(p.items),
      ]);
      expect([...r.methods].sort()).toEqual((p.methods ?? "").split(",").filter(Boolean).sort());
      expect(r.paymentStatus).toBe(r.due <= 0 ? "paid" : r.paid > 0 ? "partial" : "due");
    }
    expect(manager.grandTotal).toBe(manager.items.reduce((a, r) => a + r.total, 0));
    expect(manager.paidTotal).toBe(manager.items.reduce((a, r) => a + r.paid, 0));
    expect(manager.dueTotal).toBe(manager.grandTotal - manager.paidTotal);

    // Payment status filters split the list exactly.
    const byStatus = async (status: string) =>
      (await all("manager_a", `payment=${status}`)).items.map((r) => r.id).sort();
    for (const status of ["paid", "partial", "due"]) {
      expect(await byStatus(status)).toEqual(
        manager.items
          .filter((r) => r.paymentStatus === status)
          .map((r) => r.id)
          .sort(),
      );
    }
    expect(manager.items.some((r) => r.paymentStatus === "due")).toBe(true);
    expect(manager.items.some((r) => r.paymentStatus === "paid")).toBe(true);

    // Customer, seller and location filters; dates are business dates.
    const limited = await all("manager_a", `customer=${customers.limited}`);
    expect(limited.items.map((r) => r.id).sort()).toEqual(
      await ids(sql`s.customer_id = ${customers.limited!}`),
    );
    expect(limited.total).toBeGreaterThan(0);
    const bySeller = await all("manager_a", `seller=${userIds.cashier_a}`);
    expect(bySeller.items.map((r) => r.id).sort()).toEqual(cashier.items.map((r) => r.id).sort());
    expect(bySeller.items.every((r) => r.soldByName === "cashier_a")).toBe(true);
    const atA2 = await all("manager_a", `branch=${branches.A2}`);
    expect(atA2.items.map((r) => r.id).sort()).toEqual(
      await ids(sql`s.branch_id = ${branches.A2!}`),
    );
    const fromDates = await all("manager_a", `from=${day(0)}&to=${day(0)}`);
    expect(fromDates.items.map((r) => r.id).sort()).toEqual(
      await ids(
        sql`s.business_date = ${TODAY}::date and s.organization_id = (select organization_id from sale where sold_by = ${userIds.cashier_a!} limit 1)`,
      ),
    );
    expect((await listed("manager_a", `?from=${day(1)}`)).total).toBe(0);
    expect((await listed("manager_a", `?to=${day(-1)}`)).total).toBe(
      (
        await ids(
          sql`s.business_date < ${TODAY}::date and s.organization_id = (select organization_id from sale where sold_by = ${userIds.cashier_a!} limit 1)`,
        )
      ).length,
    );
    expect((await listed("manager_a", `?from=${day(-3)}&to=${day(0)}`)).total).toBe(
      fromDates.total + (await listed("manager_a", `?from=${day(-3)}&to=${day(-1)}`)).total,
    );
    // A date typed as shown on screen works too.
    const shown = `${TODAY.slice(8, 10)}-${TODAY.slice(5, 7)}-${TODAY.slice(0, 4)}`;
    expect((await listed("manager_a", `?from=${shown}&to=${shown}`)).total).toBe(fromDates.total);

    // Search by invoice number finds that sale alone.
    const one = manager.items[3]!;
    const found = await listed("manager_a", `?q=${encodeURIComponent(one.invoiceNo)}`);
    expect(found.items.map((r) => r.id)).toEqual([one.id]);

    // Sorting and pages.
    const byTotal = await all("manager_a", "sort=total&dir=asc");
    const totals = byTotal.items.map((r) => r.total);
    expect(totals).toEqual([...totals].sort((a, b) => a - b));
    const page1 = await listed("manager_a", "?pageSize=10&page=1");
    const page2 = await listed("manager_a", "?pageSize=10&page=2");
    expect(page1.items).toHaveLength(10);
    expect(
      page2.items.map((r) => r.id).filter((id) => page1.items.some((r) => r.id === id)),
    ).toEqual([]);
    expect(page1.total).toBe(manager.total);
    // Latest first by default.
    const dates = (await all("manager_a")).items.map((r) => r.id);
    expect(dates).toEqual(manager.items.map((r) => r.id));

    // Exports carry the same rows: CSV and Excel.
    const csv = await exportSalesRoute(
      req("GET", `/api/v1/sales/export?format=csv&seller=${userIds.cashier_a}`, {
        who: "manager_a",
      }),
      noParams,
    );
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    const text = await csv.text();
    const lines = text.trim().split(/\r?\n/);
    expect(lines[0]).toContain("Invoice No");
    expect(lines[0]).toContain("Payment Status");
    expect(lines).toHaveLength(cashier.total + 1);
    expect(text).toContain(cashier.items[0]!.invoiceNo);
    const xlsx = await exportSalesRoute(
      req("GET", "/api/v1/sales/export?format=xlsx", { who: "cashier_a" }),
      noParams,
    );
    expect(xlsx.headers.get("content-type")).toContain("spreadsheetml");
    expect((await xlsx.arrayBuffer()).byteLength).toBeGreaterThan(100);
    expect(
      await code(
        await exportSalesRoute(req("GET", "/api/v1/sales/export", { who: "viewer_a" }), noParams),
        403,
      ),
    ).toBe("FORBIDDEN");
  });

  it("D78 register details by payment method agree with the payments of the shift", async () => {
    const ctx = (await loadStaffContext(new Headers({ cookie: cookies.cashier_a! }), undefined))!;
    const id = registers.cashier_a!;
    const p = await registerPayments(ctx, id);
    const rows = await sql<{ method: string; amount: string }[]>`
      select method::text, sum(amount) amount from sale_payment where register_id = ${id} group by method`;
    const want = new Map(rows.map((r) => [r.method, Number(r.amount)]));
    expect(p.methods.map((m) => m.method)).toEqual([
      "cash",
      "card",
      "bkash",
      "nagad",
      "bank",
      "cheque",
      "other",
      // D87: advance spent at the sales of the shift (no customer payments in this file).
      "advance",
    ]);
    for (const m of p.methods) expect(m.amount).toBe(want.get(m.method) ?? 0);
    expect(p.methods.find((m) => m.method === "cash")!.amount).toBeGreaterThan(0);
    const [t] = await sql<{ n: string; total: string; paid: string }[]>`
      select count(*) n, sum(total) total,
        sum(coalesce((select sum(amount) from sale_payment p where p.sale_id = s.id), 0)) paid
      from sale s where s.register_id = ${id}`;
    expect(p).toMatchObject({
      sales: Number(t!.n),
      totalSales: Number(t!.total),
      paid: Number(t!.paid),
      creditSales: Number(t!.total) - Number(t!.paid),
    });
    expect(p.creditSales).toBeGreaterThan(0);
    // Another business's register shows nothing of this one.
    const other = (await loadStaffContext(new Headers({ cookie: cookies.owner_b! }), undefined))!;
    expect((await registerPayments(other, id)).sales).toBe(0);
  });
});
