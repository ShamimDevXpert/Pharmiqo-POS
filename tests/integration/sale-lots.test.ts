import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as getLots } from "@/app/api/v1/pos/products/[id]/lots/route";
import { POST as postOpening } from "@/app/api/v1/products/[id]/opening-stock/route";
import { POST as postProduct } from "@/app/api/v1/products/route";
import { POST as postOpen } from "@/app/api/v1/registers/route";
import { GET as getSaleRoute } from "@/app/api/v1/sales/[id]/route";
import { POST as postSaleRoute } from "@/app/api/v1/sales/route";
import { POST as postDraftRoute } from "@/app/api/v1/sale-drafts/route";
import { POST as postUnit } from "@/app/api/v1/units/route";
import { businessDate } from "@/lib/dates";
import { loadStaffContext } from "@/server/auth/context";
import { createStaff } from "@/server/auth/staff";
import { branch } from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { posLots } from "@/server/domain/pos";
import type { SaleView } from "@/server/domain/sales";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

// D91-D93: choosing the lot of a sale line at the counter.
const { sql, db } = openTestDb();
const PASSWORD = ["Lots", "Pass", "2026"].join("-");
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};
const branches: Record<string, string> = {};
const products: Record<string, string> = {};
const lots: Record<string, string> = {};
const TODAY = businessDate(new Date());
const day = (offset: number) =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
let keySeq = 0;
const newKey = () => `lot-test-key-${String(++keySeq).padStart(6, "0")}`;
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
const sell = (who: string, body: unknown, key = newKey()) =>
  postSaleRoute(req("POST", "/api/v1/sales", { who, body, key }), noParams);
const sold = async (who: string, body: unknown, key = newKey()) => {
  const res = await sell(who, body, key);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as { id: string; invoiceNo: string };
};
const problem = async (res: Response, status: number) => {
  expect(res.status, await res.clone().text()).toBe(status);
  return ((await res.json()) as Problem).error;
};
const stock = async (productKey: string) =>
  Object.fromEntries(
    (
      await sql<{ lot: string; quantity: number }[]>`
        select b.lot_number lot, sb.quantity from stock_balance sb join batch b on b.id = sb.batch_id
        where sb.product_id = ${products[productKey]!} and sb.branch_id = ${branches.A1!}`
    ).map((r) => [r.lot, r.quantity]),
  );
const count = async (table: string) =>
  Number((await sql.unsafe<{ n: string }[]>(`select count(*) n from ${table}`))[0]!.n);
const line = (productKey: string, quantity: number, over: Record<string, unknown> = {}) => ({
  productId: products[productKey],
  quantity: String(quantity),
  discount: { type: "none", value: "" },
  ...over,
});
const sale = (lines: unknown[], total: string) => ({
  lines,
  discount: { type: "none", value: "" },
  payments: [{ method: "cash", amount: total }],
});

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
      branchIds: [],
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
  const unitA = await post(postUnit, "owner_a", "/api/v1/units", {
    name: "Tablet",
    shortName: "Tab",
    allowDecimal: false,
  });
  const unitB = await post(postUnit, "owner_b", "/api/v1/units", {
    name: "Tablet",
    shortName: "Tab",
    allowDecimal: false,
  });
  const productOf = (who: string, name: string, unitId: string) =>
    post(postProduct, who, "/api/v1/products", {
      name,
      barcodeType: "c128",
      unitId,
      purchasePrice: "1.00",
      sellingPrice: "10.00",
      packs: [],
      barcodes: [],
    });
  products.p = await productOf("owner_a", "Lot Pick", unitA);
  products.q = await productOf("owner_a", "Lot Other", unitA);
  products.b = await productOf("owner_b", "Lot B", unitB);
  const open = async (
    who: string,
    productKey: string,
    branchCode: string,
    rows: [quantity: number, lot: string, expiryDate: string | null][],
  ) => {
    const res = await postOpening(
      req("POST", `/api/v1/products/${products[productKey]}/opening-stock`, {
        who,
        key: newKey(),
        body: {
          branchId: branches[branchCode],
          lines: rows.map(([quantity, lotNumber, expiryDate]) => ({
            quantity: String(quantity),
            unitCost: "4.00",
            lotNumber,
            expiryDate,
          })),
        },
      }),
      idParams(products[productKey]!),
    );
    expect(res.status, await res.clone().text()).toBe(201);
  };
  await open("owner_a", "p", "A1", [
    [20, "A", day(30)],
    [30, "B", day(90)],
    [8, "X", TODAY],
    [5, "N", null],
  ]);
  await open("owner_a", "p", "A2", [[9, "FAR", day(60)]]);
  await open("owner_a", "q", "A1", [[10, "Q", day(60)]]);
  await open("owner_b", "b", "B1", [[10, "BL", day(60)]]);
  for (const r of await sql<{ lot: string; id: string }[]>`select lot_number lot, id from batch`) {
    lots[r.lot] = r.id;
  }
  for (const who of ["manager_a", "cashier_a", "owner_b"]) {
    const res = await postOpen(
      req("POST", "/api/v1/registers", {
        who,
        body: { branchId: branches[who === "owner_b" ? "B1" : "A1"], openingCash: "0" },
      }),
      noParams,
    );
    expect(res.status, await res.clone().text()).toBe(201);
  }
});

afterAll(async () => {
  await sql.end();
});

describe("lots offered at the counter (D91)", () => {
  const lotsOf = (who: string, productKey: string) =>
    getLots(
      req("GET", `/api/v1/pos/products/${products[productKey]}/lots`, { who }),
      idParams(products[productKey]!),
    );

  it("lists only lots sellable today at the register's location, first expiry first, without cost", async () => {
    const res = await lotsOf("manager_a", "p");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Record<string, unknown>[] };
    expect(body.items.map((l) => [l.lotNumber, l.available])).toEqual([
      ["A", 20],
      ["B", 30],
      ["N", 5],
    ]);
    expect(JSON.stringify(body)).not.toMatch(/cost/i);
  });

  it("the domain itself refuses a seller without the permission", async () => {
    const ctx = (await loadStaffContext(new Headers({ cookie: cookies.cashier_a! }), undefined))!;
    await expect(posLots(ctx, products.p!)).rejects.toMatchObject({ status: 403 });
  });

  it("is refused without the permission, and finds nothing of another business", async () => {
    expect((await problem(await lotsOf("cashier_a", "p"), 403)).code).toBe("FORBIDDEN");
    const other = await getLots(
      req("GET", `/api/v1/pos/products/${products.b}/lots`, { who: "manager_a" }),
      idParams(products.b!),
    );
    expect(((await other.json()) as { items: unknown[] }).items).toEqual([]);
  });
});

describe("selling from a chosen lot (D91, D92)", () => {
  it("takes the whole line from the chosen lot and keeps the reason", async () => {
    const before = await stock("p");
    const r = await sold(
      "manager_a",
      sale(
        [line("p", 3, { batchId: lots.B, lotReason: "  Customer asked for the long expiry " })],
        "30.00",
      ),
    );
    const after = await stock("p");
    expect(after.A).toBe(before.A);
    expect(after.B).toBe(before.B! - 3);
    const view = (await (
      await getSaleRoute(req("GET", `/api/v1/sales/${r.id}`, { who: "manager_a" }), idParams(r.id))
    ).json()) as SaleView;
    expect(view.lines[0]!.lots.map((l) => [l.lotNumber, l.quantity])).toEqual([["B", 3]]);
    expect(view.lines[0]!.lotReason).toBe("Customer asked for the long expiry");
    const [audit] = await sql<{ data: { chosenLots: unknown[] } }[]>`
      select data from audit_event where action = 'sale.posted' and entity_id = ${r.id}`;
    expect(audit!.data.chosenLots).toEqual([
      { lineNo: 1, batchId: lots.B, reason: "Customer asked for the long expiry" },
    ]);
  });

  it("serves the chosen-lot line before a FEFO line of the same product", async () => {
    // A holds 20. Line 1 FEFO 20 would empty A; line 2 asks for 5 from A. Both fit only if
    // the chosen line goes first: A gives 5, the FEFO line takes 15 from A and 5 from B.
    const before = await stock("p");
    const r = await sold(
      "manager_a",
      sale(
        [line("p", 20), line("p", 5, { batchId: lots.A, lotReason: "Open box first" })],
        "250.00",
      ),
    );
    const after = await stock("p");
    expect(after.A).toBe(0);
    expect(after.B).toBe(before.B! - 5);
    const [chosen] = await sql<{ batch_id: string; quantity: number }[]>`
      select a.batch_id, a.quantity from sale_allocation a join sale_line l on l.id = a.sale_line_id
      where l.sale_id = ${r.id} and l.line_no = 2`;
    expect(chosen).toEqual({ batch_id: lots.A, quantity: 5 });
  });

  it("refuses without the permission and writes nothing", async () => {
    const sales = await count("sale");
    const e = await problem(
      await sell(
        "cashier_a",
        sale([line("p", 1, { batchId: lots.B, lotReason: "Wanted" })], "10.00"),
      ),
      403,
    );
    expect(e.code).toBe("LOT_NOT_ALLOWED");
    expect(await count("sale")).toBe(sales);
  });

  it("needs a reason of at least 3 characters", async () => {
    for (const lotReason of [undefined, "", "  ab  "]) {
      const e = await problem(
        await sell("manager_a", sale([line("p", 1, { batchId: lots.B, lotReason })], "10.00")),
        422,
      );
      expect(e.details!.map((d) => d.path)).toEqual(["lines.0.lotReason"]);
    }
  });

  it("refuses an expired lot, a lot elsewhere, of another product or business, or too small", async () => {
    const sales = await count("sale");
    const movements = await count("stock_movement");
    const refused = async (batchId: string, quantity = 1) => {
      const e = await problem(
        await sell(
          "manager_a",
          sale([line("p", quantity, { batchId, lotReason: "Test reason" })], `${quantity * 10}.00`),
        ),
        409,
      );
      expect(e.code).toBe("INSUFFICIENT_STOCK");
      return e.details!.map((d) => `${d.path}: ${d.message}`);
    };
    expect(await refused(lots.X!)).toEqual([
      "lines.0.batchId: This lot of Lot Pick is expired and can never be sold",
    ]);
    expect(await refused(lots.FAR!)).toEqual([
      "lines.0.batchId: This lot of Lot Pick has no stock at this location",
    ]);
    expect(await refused(lots.N!, 6)).toEqual([
      "lines.0.batchId: This lot holds only 5 Tablet of Lot Pick",
    ]);
    // Another product's lot cannot even be named on the line (database key), nor another
    // business's: both are refused the same way, with nothing written.
    expect(await refused(lots.Q!)).toEqual([
      "lines.0.batchId: This lot of Lot Pick has no stock at this location",
    ]);
    expect(await refused(lots.BL!)).toEqual([
      "lines.0.batchId: This lot of Lot Pick has no stock at this location",
    ]);
    expect(await count("sale")).toBe(sales);
    expect(await count("stock_movement")).toBe(movements);
  });

  it("replays the same key and refuses the key with another lot", async () => {
    const key = newKey();
    const body = sale([line("p", 1, { batchId: lots.N, lotReason: "No expiry wanted" })], "10.00");
    const first = await sold("manager_a", body, key);
    const again = await sell("manager_a", body, key);
    expect(again.status).toBe(200);
    expect(((await again.json()) as { id: string }).id).toBe(first.id);
    const other = sale([line("p", 1, { batchId: lots.B, lotReason: "No expiry wanted" })], "10.00");
    expect((await problem(await sell("manager_a", other, key), 409)).code).toBe(
      "IDEMPOTENCY_KEY_REUSED",
    );
  });

  it("the database refuses an allocation from another lot on a chosen-lot line", async () => {
    const [l] = await sql<{ id: string; sale_id: string }[]>`
      select id, sale_id from sale_line where chosen_batch_id = ${lots.N!} limit 1`;
    await expect(
      sql.begin(async (tx) => {
        await tx`insert into sale_allocation (organization_id, sale_id, sale_line_id, product_id, batch_id, quantity, unit_cost)
          select organization_id, sale_id, id, product_id, ${lots.B!}, 1, 400 from sale_line where id = ${l!.id}`;
      }),
    ).rejects.toThrow();
    // A lot without a reason: refused by the CHECK even outside the sale's own transaction.
    await expect(
      sql`insert into sale_line (organization_id, sale_id, line_no, product_id, product_name, unit_name, entered_quantity, pack_quantity, quantity, list_price, unit_price, line_total, chosen_batch_id, lot_reason)
        select organization_id, sale_id, 99, product_id, 'x', 'x', 1, 1, 1, 1, 1, 1, ${lots.B!}, null from sale_line where id = ${l!.id}`,
    ).rejects.toThrow(/sale_line_lot_reason|append/);
  });
});

describe("saved carts never keep a lot (D93)", () => {
  it("drops the lot when a cart is saved", async () => {
    const res = await postDraftRoute(
      req("POST", "/api/v1/sale-drafts", {
        who: "manager_a",
        key: newKey(),
        body: {
          kind: "draft",
          lines: [line("p", 1, { batchId: lots.B, lotReason: "Kept?" })],
          discount: { type: "none", value: "" },
        },
      }),
      noParams,
    );
    expect(res.status, await res.clone().text()).toBe(201);
    const { id } = (await res.json()) as { id: string };
    const [row] = await sql<{ lines: Record<string, unknown>[] }[]>`
      select lines from sale_draft where id = ${id}`;
    expect(Object.keys(row!.lines[0]!)).not.toContain("batchId");
    expect(Object.keys(row!.lines[0]!)).not.toContain("lotReason");
  });
});
