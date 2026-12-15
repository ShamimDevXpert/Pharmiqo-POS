import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as postContact } from "@/app/api/v1/contacts/route";
import { GET as recentRoute } from "@/app/api/v1/pos/recent/route";
import { GET as suspendedRoute } from "@/app/api/v1/pos/suspended/route";
import { POST as postOpening } from "@/app/api/v1/products/[id]/opening-stock/route";
import { POST as postProduct } from "@/app/api/v1/products/route";
import { POST as postOpen } from "@/app/api/v1/registers/route";
import { GET as cartRoute } from "@/app/api/v1/sale-drafts/[id]/cart/route";
import {
  DELETE as deleteRoute,
  GET as getRoute,
  PUT as putRoute,
} from "@/app/api/v1/sale-drafts/[id]/route";
import { GET as exportRoute } from "@/app/api/v1/sale-drafts/export/route";
import { GET as listRoute, POST as postDraftRoute } from "@/app/api/v1/sale-drafts/route";
import { GET as getSaleRoute } from "@/app/api/v1/sales/[id]/route";
import { GET as listSalesRoute, POST as postSaleRoute } from "@/app/api/v1/sales/route";
import { POST as postUnit } from "@/app/api/v1/units/route";
import { businessDate } from "@/lib/dates";
import { createStaff } from "@/server/auth/staff";
import { branch, role, rolePermission } from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import type { DraftCart, SaleDraftRow, SaleDraftView } from "@/server/domain/sale-drafts";
import type { SaleView } from "@/server/domain/sales";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

const { sql, db } = openTestDb();
// A throwaway password for users that exist only in the test database.
const LOGIN = ["Drafts", "Pass", "2026"].join("-");
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};
const branches: Record<string, string> = {};
const userIds: Record<string, string> = {};
const products: Record<string, string> = {};
const units: Record<string, string> = {};
const customers: Record<string, string> = {};
const TODAY = businessDate(new Date());
const YEAR = TODAY.slice(0, 4);
let keySeq = 0;
const newKey = () => `draft-test-key-${String(++keySeq).padStart(6, "0")}`;

type Saved = {
  id: string;
  kind: string;
  refNo: string;
  total: number;
  items: number;
  replaced: string | null;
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
const save = (who: string | undefined, body: unknown, key: string | null = newKey()) =>
  postDraftRoute(
    req("POST", "/api/v1/sale-drafts", { who, body, key: key ?? undefined }),
    noParams,
  );
const saved = async (who: string, body: unknown) => {
  const res = await save(who, body);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as Saved;
};
const resave = (who: string, id: string, body: unknown, key = newKey()) =>
  putRoute(req("PUT", `/api/v1/sale-drafts/${id}`, { who, body, key }), idParams(id));
const remove = (who: string | undefined, id: string) =>
  deleteRoute(req("DELETE", `/api/v1/sale-drafts/${id}`, { who }), idParams(id));
const view = (who: string | undefined, id: string) =>
  getRoute(req("GET", `/api/v1/sale-drafts/${id}`, { who }), idParams(id));
const cart = (who: string, id: string) =>
  cartRoute(req("GET", `/api/v1/sale-drafts/${id}/cart`, { who }), idParams(id));
const list = async (who: string, query: string) => {
  const res = await listRoute(req("GET", `/api/v1/sale-drafts?${query}`, { who }), noParams);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as { items: SaleDraftRow[]; total: number };
};
const sell = (who: string, body: unknown, key = newKey()) =>
  postSaleRoute(req("POST", "/api/v1/sales", { who, body, key }), noParams);
const code = async (res: Response, status: number) => {
  expect(res.status, await res.clone().text()).toBe(status);
  return ((await res.json()) as Problem).error.code;
};
const count = async (table: string) =>
  Number((await sql.unsafe<{ n: string }[]>(`select count(*) n from ${table}`))[0]!.n);
const books = async () => ({
  sales: await count("sale"),
  payments: await count("sale_payment"),
  movements: await count("stock_movement"),
  stock: Number(
    (await sql<{ n: string }[]>`select coalesce(sum(quantity), 0) n from stock_balance`)[0]!.n,
  ),
});
const line = (productKey: string, quantity: number, over: Record<string, unknown> = {}) => ({
  productId: products[productKey],
  quantity: String(quantity),
  ...over,
});
const openRegister = async (who: string, branchCode: string) => {
  const res = await postOpen(
    req("POST", "/api/v1/registers", {
      who,
      body: { branchId: branches[branchCode], openingCash: "500" },
    }),
    noParams,
  );
  expect(res.status, await res.clone().text()).toBe(201);
};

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
  for (const [username, org, roleName, only] of [
    ["owner_a", orgA, "Owner", null],
    ["manager_a", orgA, "Manager", null],
    ["manager_a2", orgA, "Manager", "A2"],
    ["cashier_a", orgA, "Cashier", null],
    ["cashier2_a", orgA, "Cashier", null],
    ["norgister_a", orgA, "Cashier", null],
    ["viewer_a", orgA, "Viewer", null],
    ["owner_b", orgB, "Owner", null],
  ] as const) {
    await createStaff({
      organizationId: org,
      name: username,
      email: `${username}@example.test`,
      username,
      password: LOGIN,
      roleName,
      allBranches: only === null,
      branchIds: only ? [branches[only]!] : [],
    });
    const res = await authPost(
      "/sign-in/username",
      { username, password: LOGIN },
      { ip: freshIp() },
    );
    cookies[username] = cookieFrom(res);
  }
  for (const u of await sql<{ id: string; username: string }[]>`select id, username from "user"`) {
    userIds[u.username] = u.id;
  }
  await sql`update membership set max_discount_bp = 1000 where user_id = ${userIds.manager_a!}`;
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
  units.tablet = await post(postUnit, "owner_a", "/api/v1/units", {
    name: "Tablet",
    shortName: "Tab",
    allowDecimal: false,
  });
  units.strip = await post(postUnit, "owner_a", "/api/v1/units", {
    name: "Strip",
    shortName: "Str",
    allowDecimal: false,
  });
  units.other = await post(postUnit, "owner_a", "/api/v1/units", {
    name: "Bottle",
    shortName: "Btl",
    allowDecimal: false,
  });
  const productOf = (name: string, sellingPrice: string, packs: unknown[] = []) =>
    post(postProduct, "owner_a", "/api/v1/products", {
      name,
      barcodeType: "c128",
      unitId: units.tablet,
      purchasePrice: "1.00",
      sellingPrice,
      packs,
      barcodes: [],
    });
  products.plain = await productOf("Plain", "12.50", [{ unitId: units.strip, quantity: "10" }]);
  products.last = await productOf("Last Unit", "7.00");
  products.dormant = await productOf("Dormant", "1.00");
  for (const [key, quantity] of [
    ["plain", 500],
    ["last", 1],
    ["dormant", 5],
  ] as const) {
    const res = await postOpening(
      req("POST", `/api/v1/products/${products[key]}/opening-stock`, {
        who: "owner_a",
        key: newKey(),
        body: {
          branchId: branches.A1,
          lines: [
            { quantity: String(quantity), unitCost: "1.00", lotNumber: "L", expiryDate: null },
          ],
        },
      }),
      idParams(products[key]!),
    );
    expect(res.status, await res.clone().text()).toBe(201);
  }
  await sql`update product set is_active = false where id = ${products.dormant!}`;
  customers.rahim = await post(postContact, "owner_a", "/api/v1/contacts", {
    type: "customer",
    kind: "individual",
    firstName: "Rahim",
    mobile: "01712345678",
  });
  customers.b = await post(postContact, "owner_b", "/api/v1/contacts", {
    type: "customer",
    kind: "individual",
    firstName: "Bee",
    mobile: "01712345679",
  });
  for (const who of ["owner_a", "manager_a", "cashier_a", "cashier2_a", "owner_b"]) {
    await openRegister(who, who === "owner_b" ? "B1" : "A1");
  }
  await openRegister("manager_a2", "A2");
});

afterAll(async () => {
  await sql.end();
});

describe("drafts, quotations and suspended sales (M05.06)", () => {
  it("refuses the signed-out, those without the permission, a missing key and a seller without a register", async () => {
    const body = { kind: "draft", lines: [line("plain", 1)] };
    expect(await code(await save(undefined, body), 401)).toBe("UNAUTHENTICATED");
    expect(await code(await save("viewer_a", body), 403)).toBe("FORBIDDEN");
    expect(await code(await save("cashier_a", body, null), 422)).toBe("VALIDATION");
    expect(
      await code(await save("cashier_a", { kind: "order", lines: [line("plain", 1)] }), 422),
    ).toBe("VALIDATION");
    expect(await code(await save("cashier_a", { kind: "draft", lines: [] }), 422)).toBe(
      "VALIDATION",
    );
    expect(await code(await save("norgister_a", body), 409)).toBe("REGISTER_REQUIRED");
    const lists = await listRoute(
      req("GET", "/api/v1/sale-drafts?kind=draft", { who: "viewer_a" }),
      noParams,
    );
    expect(await code(lists, 403)).toBe("FORBIDDEN");
    const badKind = await listRoute(
      req("GET", "/api/v1/sale-drafts?kind=sale", { who: "cashier_a" }),
      noParams,
    );
    expect(await code(badKind, 422)).toBe("VALIDATION");
  });

  it("saves each kind with its own numbers and touches no stock, money or invoice", async () => {
    const before = await books();
    const [seq] = await sql<
      { n: number }[]
    >`select coalesce(max(last_number), 0) n from document_sequence where kind = 'sale_draft'`;
    const draft = await saved("cashier_a", {
      kind: "draft",
      customerId: customers.rahim,
      lines: [line("plain", 2), line("plain", 1, { unitId: units.strip })],
      note: "Deliver after 5 pm",
      staffNote: "Customer pays on Friday",
    });
    expect(draft).toMatchObject({
      kind: "draft",
      refNo: `DR${YEAR}/${String(seq!.n + 1).padStart(4, "0")}`,
      // 2 tablets + 1 strip of 10 at ৳12.50 a tablet.
      total: 15000,
      items: 3,
      replaced: null,
    });
    const quote = await saved("cashier_a", { kind: "quotation", lines: [line("plain", 4)] });
    expect(quote.refNo).toMatch(new RegExp(`^QT${YEAR}/\\d{4}$`));
    const suspended = await saved("cashier_a", { kind: "suspended", lines: [line("last", 1)] });
    expect(suspended.refNo).toMatch(new RegExp(`^SP${YEAR}/\\d{4}$`));
    expect(await books()).toEqual(before);

    const res = await view("cashier_a", draft.id);
    expect(res.status).toBe(200);
    const v = (await res.json()) as SaleDraftView;
    expect(v).toMatchObject({
      refNo: draft.refNo,
      status: "open",
      customerName: "Rahim",
      note: "Deliver after 5 pm",
      staffNote: "Customer pays on Friday",
      total: 15000,
      items: 3,
      mine: true,
    });
    expect(v.lines.map((l) => [l.productName, l.unitName, l.quantity, l.packQuantity])).toEqual([
      ["Plain", "Tablet", 2, 1],
      ["Plain", "Strip", 1, 10],
    ]);

    // The same request again returns the first answer; the key cannot be used for another.
    const key = newKey();
    const first = await save("cashier_a", { kind: "draft", lines: [line("plain", 1)] }, key);
    expect(first.status).toBe(201);
    const again = await save("cashier_a", { kind: "draft", lines: [line("plain", 1)] }, key);
    expect(again.status).toBe(200);
    expect(((await again.json()) as Saved).id).toBe(((await first.json()) as Saved).id);
    expect(
      await code(await save("cashier_a", { kind: "draft", lines: [line("plain", 2)] }, key), 409),
    ).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("numbers stay unique and without gaps when many are saved at once", async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        save("cashier2_a", { kind: "quotation", lines: [line("plain", 1)] }),
      ),
    );
    const refs = await Promise.all(
      results.map(async (r) => {
        expect(r.status).toBe(201);
        return ((await r.json()) as Saved).refNo;
      }),
    );
    const numbers = refs.map((r) => Number(r.split("/")[1])).sort((a, b) => a - b);
    expect(new Set(numbers).size).toBe(8);
    expect(numbers.at(-1)! - numbers[0]!).toBe(7);
  });

  it("saving refuses what selling refuses", async () => {
    expect(
      await code(await save("cashier_a", { kind: "draft", lines: [line("dormant", 1)] }), 422),
    ).toBe("VALIDATION");
    expect(
      await code(
        await save("cashier_a", {
          kind: "draft",
          lines: [line("plain", 1, { unitId: units.other })],
        }),
        422,
      ),
    ).toBe("VALIDATION");
    expect(
      await code(
        await save("cashier_a", { kind: "draft", lines: [line("plain", 1, { unitPrice: "10" })] }),
        403,
      ),
    ).toBe("PRICE_OVERRIDE");
    expect(
      await code(
        await save("cashier_a", {
          kind: "quotation",
          lines: [line("plain", 1, { discount: { type: "percent", value: "5" } })],
        }),
        403,
      ),
    ).toBe("DISCOUNT_NOT_ALLOWED");
    expect(
      await code(
        await save("manager_a", {
          kind: "quotation",
          lines: [line("plain", 10)],
          discount: { type: "percent", value: "15" },
        }),
        403,
      ),
    ).toBe("DISCOUNT_LIMIT");
    expect(
      await code(
        await save("cashier_a", {
          kind: "draft",
          customerId: customers.b,
          lines: [line("plain", 1)],
        }),
        422,
      ),
    ).toBe("VALIDATION");
    // Allowed to the manager: own price and a discount within the maximum.
    const ok = await saved("manager_a", {
      kind: "quotation",
      lines: [line("plain", 10, { unitPrice: "11.00" })],
      discount: { type: "percent", value: "10" },
    });
    expect(ok.total).toBe(9900);
  });

  it("opens with today's prices, sells once, and is then kept with its sale", async () => {
    const q = await saved("cashier_a", {
      kind: "quotation",
      customerId: customers.rahim,
      lines: [line("plain", 3)],
      note: "Quoted by phone",
    });
    // The price goes up after the quotation.
    await sql`update product set selling_price = 1300 where id = ${products.plain!}`;
    try {
      const res = await cart("cashier_a", q.id);
      expect(res.status, await res.clone().text()).toBe(200);
      const c = (await res.json()) as DraftCart;
      expect(c.draft).toMatchObject({ refNo: q.refNo, kind: "quotation", note: "Quoted by phone" });
      expect(c.customer?.id).toBe(customers.rahim);
      expect(c.products.map((p) => [p.id, p.sellingPrice, p.sellable])).toEqual([
        [products.plain, 1300, expect.any(Number)],
      ]);
      expect(await code(await cart("cashier2_a", q.id), 404)).toBe("DRAFT_NOT_FOUND");
      expect(await code(await cart("manager_a", q.id), 404)).toBe("DRAFT_NOT_FOUND");
      // Only the user who saved it sells it, even a manager at the same location.
      expect(
        await code(
          await sell("manager_a", {
            draftId: q.id,
            customerId: customers.rahim,
            lines: [line("plain", 3)],
            payments: [{ method: "cash", amount: "39" }],
          }),
          404,
        ),
      ).toBe("DRAFT_NOT_FOUND");

      // Sold at today's price (the shown total is checked as always).
      const body = {
        draftId: q.id,
        customerId: customers.rahim,
        lines: [line("plain", 3)],
        payments: [{ method: "cash", amount: "39", note: "Paid in notes" }],
        note: "Quoted by phone",
        staffNote: "Checked the prescription",
        expectedTotal: "39.00",
      };
      const before = await books();
      const results = await Promise.all([sell("cashier_a", body), sell("cashier_a", body)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const lost = results.find((r) => r.status === 409)!;
      expect(((await lost.json()) as Problem).error.code).toBe("DRAFT_SOLD");
      const won = (await results.find((r) => r.status === 201)!.json()) as { id: string };
      expect(await books()).toMatchObject({
        sales: before.sales + 1,
        payments: before.payments + 1,
        stock: before.stock - 3,
      });
      const [row] = await sql<
        { status: string; sale_id: string }[]
      >`select status, sale_id from sale_draft where id = ${q.id}`;
      expect(row).toEqual({ status: "sold", sale_id: won.id });

      const saleRes = await getSaleRoute(
        req("GET", `/api/v1/sales/${won.id}`, { who: "cashier_a" }),
        idParams(won.id),
      );
      const s = (await saleRes.json()) as SaleView;
      expect(s).toMatchObject({
        draftRef: q.refNo,
        note: "Quoted by phone",
        staffNote: "Checked the prescription",
        total: 3900,
      });
      expect(s.payments.map((p) => [p.method, p.amount, p.note])).toEqual([
        ["cash", 3900, "Paid in notes"],
      ]);

      // Sold: not opened, changed, deleted or sold again, also not in the database itself.
      expect(await code(await cart("cashier_a", q.id), 409)).toBe("DRAFT_SOLD");
      expect(
        await code(
          await resave("cashier_a", q.id, { kind: "quotation", lines: [line("plain", 1)] }),
          409,
        ),
      ).toBe("DRAFT_SOLD");
      expect(await code(await remove("cashier_a", q.id), 409)).toBe("DRAFT_SOLD");
      expect(await code(await sell("cashier_a", { ...body, expectedTotal: null }), 409)).toBe(
        "DRAFT_SOLD",
      );
      await expect(sql`update sale_draft set note = 'x' where id = ${q.id}`).rejects.toThrow(
        /has been sold/,
      );
      await expect(sql`delete from sale_draft where id = ${q.id}`).rejects.toThrow(/has been sold/);
      const sold = await list("cashier_a", "kind=quotation&status=sold");
      expect(sold.items.find((d) => d.id === q.id)).toMatchObject({
        status: "sold",
        saleId: won.id,
        invoiceNo: s.invoiceNo,
      });
    } finally {
      await sql`update product set selling_price = 1250 where id = ${products.plain!}`;
    }
  });

  it("a refused or failed sale leaves the saved cart open", async () => {
    const d = await saved("cashier_a", { kind: "draft", lines: [line("last", 2)] });
    // Not enough stock: refused before anything is written.
    const short = await sell("cashier_a", {
      draftId: d.id,
      lines: [line("last", 2)],
      payments: [{ method: "cash", amount: "14" }],
    });
    expect(await code(short, 409)).toBe("INSUFFICIENT_STOCK");
    // A failure at the very end of the posting, after the draft was marked sold.
    await sql.unsafe(`
      create function test_fail_audit() returns trigger as $$
      begin if new.action = 'sale.posted' then raise exception 'forced failure'; end if; return new; end; $$ language plpgsql;
      create trigger test_fail_audit before insert on audit_event
        for each row execute function test_fail_audit();`);
    const before = await books();
    try {
      const failed = await sell("cashier_a", {
        draftId: d.id,
        lines: [line("last", 1)],
        payments: [{ method: "cash", amount: "7" }],
      });
      expect(await code(failed, 500)).toBe("INTERNAL");
    } finally {
      await sql.unsafe(
        "drop trigger test_fail_audit on audit_event; drop function test_fail_audit();",
      );
    }
    expect(await books()).toEqual(before);
    const [row] = await sql<
      { status: string; sale_id: string | null }[]
    >`select status, sale_id from sale_draft where id = ${d.id}`;
    expect(row).toEqual({ status: "open", sale_id: null });
  });

  it("saving an opened cart again keeps its number; another kind gets a new one", async () => {
    const d = await saved("cashier_a", { kind: "draft", lines: [line("plain", 1)] });
    const res = await resave("cashier_a", d.id, { kind: "draft", lines: [line("plain", 5)] });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ id: d.id, refNo: d.refNo, total: 6250, items: 5 });
    expect(
      await code(
        await resave("cashier2_a", d.id, { kind: "draft", lines: [line("plain", 1)] }),
        404,
      ),
    ).toBe("DRAFT_NOT_FOUND");
    const moved = await resave("cashier_a", d.id, { kind: "suspended", lines: [line("plain", 5)] });
    expect(moved.status).toBe(200);
    const m = (await moved.json()) as Saved;
    expect(m).toMatchObject({ kind: "suspended", replaced: d.refNo });
    expect(m.refNo).toMatch(/^SP/);
    expect(await sql`select 1 from sale_draft where id = ${d.id}`).toHaveLength(0);
    // The database keeps the number, kind and author of a saved cart.
    await expect(sql`update sale_draft set ref_no = 'X' where id = ${m.id}`).rejects.toThrow(
      /keeps its business/,
    );
  });

  it("who sees, opens and deletes what; another location and another business", async () => {
    const mine = await saved("cashier2_a", {
      kind: "draft",
      lines: [line("plain", 1)],
      staffNote: "Only staff",
    });
    // The manager sees it (sales.view at that location) but cannot open it into their own POS.
    expect((await view("manager_a", mine.id)).status).toBe(200);
    expect(await code(await view("cashier_a", mine.id), 404)).toBe("DRAFT_NOT_FOUND");
    expect(await code(await view("manager_a2", mine.id), 404)).toBe("DRAFT_NOT_FOUND");
    expect(await code(await view("owner_b", mine.id), 404)).toBe("DRAFT_NOT_FOUND");
    expect(await code(await view("viewer_a", mine.id), 403)).toBe("FORBIDDEN");
    expect(await code(await remove("cashier_a", mine.id), 404)).toBe("DRAFT_NOT_FOUND");
    expect(await code(await remove("owner_b", mine.id), 404)).toBe("DRAFT_NOT_FOUND");
    const managerList = await list("manager_a", "kind=draft&q=Only");
    expect(managerList.items.map((d) => d.id)).toEqual([mine.id]);
    expect(managerList.items[0]!.mine).toBe(false);
    expect((await list("cashier_a", "kind=draft&q=Only")).items).toEqual([]);
    expect((await list("owner_b", "kind=draft")).items).toEqual([]);
    // A cart of another business is never shown, even one naming this user as its author.
    const foreign = await saved("cashier_a", {
      kind: "draft",
      lines: [line("plain", 1)],
      staffNote: "Only staff of B",
    });
    await sql.unsafe(
      `alter table sale_draft disable trigger sale_draft_frozen; update sale_draft set organization_id = (select organization_id from branch where id = '${branches.B1}'), branch_id = '${branches.B1}', customer_id = '${customers.b}' where id = '${foreign.id}'; alter table sale_draft enable trigger sale_draft_frozen;`,
    );
    expect(await code(await view("cashier_a", foreign.id), 404)).toBe("DRAFT_NOT_FOUND");
    expect((await list("cashier_a", "kind=draft&q=Only staff of B")).items).toEqual([]);

    // A saved cart of another location is not opened in this register.
    const elsewhere = await saved("manager_a2", { kind: "draft", lines: [line("plain", 1)] });
    await sql.unsafe(
      `alter table sale_draft disable trigger sale_draft_frozen; update sale_draft set branch_id = '${branches.A1}' where id = '${elsewhere.id}'; alter table sale_draft enable trigger sale_draft_frozen;`,
    );
    expect(await code(await cart("manager_a2", elsewhere.id), 409)).toBe("DRAFT_OTHER_BRANCH");
    expect(
      await code(
        await sell("manager_a2", {
          draftId: elsewhere.id,
          lines: [line("plain", 1)],
          payments: [{ method: "cash", amount: "12.50" }],
        }),
        409,
      ),
    ).toBe("DRAFT_OTHER_BRANCH");

    // The manager deletes anyone's unsold cart at their locations.
    expect((await remove("manager_a", mine.id)).status).toBe(204);
    expect(await code(await view("manager_a", mine.id), 404)).toBe("DRAFT_NOT_FOUND");
    const [audit] = await sql<
      { action: string }[]
    >`select action from audit_event where entity_id = ${mine.id} order by created_at desc limit 1`;
    expect(audit!.action).toBe("sale_draft.deleted");
  });

  it("lists filter, search, page and export; Recent Transactions and suspended sales", async () => {
    const all = await list("owner_a", "kind=quotation&status=all&pageSize=100");
    expect(all.total).toBe(all.items.length);
    const counted = await sql<
      { n: string }[]
    >`select count(*) n from sale_draft where kind = 'quotation'`;
    expect(all.total).toBe(Number(counted[0]!.n));
    const byUser = await list("owner_a", `kind=quotation&status=all&seller=${userIds.cashier2_a}`);
    expect(byUser.total).toBe(8);
    expect(byUser.items.every((d) => d.createdByName === "cashier2_a")).toBe(true);
    const byCustomer = await list("owner_a", `kind=draft&status=all&customer=${customers.rahim}`);
    expect(byCustomer.items.every((d) => d.customerName === "Rahim")).toBe(true);
    expect(byCustomer.total).toBeGreaterThan(0);
    const today = TODAY.split("-").reverse().join("-");
    expect(
      (await list("owner_a", `kind=quotation&status=all&from=${today}&to=${today}`)).total,
    ).toBe(all.total);
    expect((await list("owner_a", "kind=quotation&status=all&to=01-01-2020")).total).toBe(0);
    const page1 = await list("owner_a", "kind=quotation&status=all&pageSize=10&page=1");
    const page2 = await list("owner_a", "kind=quotation&status=all&pageSize=10&page=2");
    expect(page1.items).toHaveLength(10);
    expect(page2.items.length).toBe(all.total - 10);
    expect(page1.items.some((x) => page2.items.some((y) => y.id === x.id))).toBe(false);

    const csv = await exportRoute(
      req("GET", "/api/v1/sale-drafts/export?kind=quotation&status=all&format=csv", {
        who: "owner_a",
      }),
      noParams,
    );
    expect(csv.status).toBe(200);
    const text = await csv.text();
    expect(text.split("\n")[0]).toContain("Reference No");
    expect(text.trim().split("\n")).toHaveLength(all.total + 1);
    const xlsx = await exportRoute(
      req("GET", "/api/v1/sale-drafts/export?kind=draft&format=xlsx", { who: "owner_a" }),
      noParams,
    );
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers.get("content-type")).toContain("spreadsheetml");

    const recent = await recentRoute(
      req("GET", "/api/v1/pos/recent", { who: "cashier2_a" }),
      noParams,
    );
    expect(recent.status).toBe(200);
    const r = (await recent.json()) as {
      sales: unknown[];
      quotations: SaleDraftRow[];
      drafts: SaleDraftRow[];
    };
    expect(r.quotations).toHaveLength(8);
    expect(r.drafts).toEqual([]);
    expect(r.sales).toEqual([]);
    const cashierRecent = (await (
      await recentRoute(req("GET", "/api/v1/pos/recent", { who: "cashier_a" }), noParams)
    ).json()) as { sales: { invoiceNo: string }[]; drafts: SaleDraftRow[] };
    expect(cashierRecent.sales.length).toBeGreaterThan(0);
    expect(cashierRecent.drafts.every((d) => d.status === "open" && d.mine)).toBe(true);
    expect(
      await code(
        await recentRoute(req("GET", "/api/v1/pos/recent", { who: "norgister_a" }), noParams),
        409,
      ),
    ).toBe("REGISTER_REQUIRED");

    const susp = (await (
      await suspendedRoute(req("GET", "/api/v1/pos/suspended", { who: "cashier_a" }), noParams)
    ).json()) as { items: SaleDraftRow[] };
    expect(susp.items.length).toBeGreaterThan(0);
    expect(susp.items.every((d) => d.kind === "suspended" && d.status === "open")).toBe(true);

    // D84: All sales shows and searches the staff note.
    const sales = (await (
      await listSalesRoute(req("GET", "/api/v1/sales?q=prescription", { who: "owner_a" }), noParams)
    ).json()) as { items: { staffNote: string | null }[] };
    expect(sales.items.map((s) => s.staffNote)).toEqual(["Checked the prescription"]);
  });
});
