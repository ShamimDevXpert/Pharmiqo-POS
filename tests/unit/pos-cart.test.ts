import { describe, expect, it } from "vitest";
import {
  CART_MESSAGES,
  PAYMENT_MESSAGES,
  addProduct,
  cartFigures,
  emptyCart,
  packQuantity,
  advanceTooMuch,
  paymentSummary,
  presetPayments,
  refreshProducts,
  removeLine,
  saleBody,
  stepQuantity,
  stockShortfalls,
  updateLine,
  type Cart,
  type CartCustomer,
  type CartProduct,
  type PaymentRow,
  cartFromDraft,
  draftBody,
} from "@/lib/pos-cart";
import { MAX_SALE_LINE_QUANTITY, MAX_SALE_LINES } from "@/lib/sales";
import { SaleDraftInput, SaleInput } from "@/lib/validation/sales";

const NO_NOTES = { note: "", staffNote: "" };
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const walkIn: CartCustomer = {
  id: ID(900),
  name: "Walk-in Customer",
  code: "C0001",
  mobile: null,
  isDefault: true,
  groupName: null,
  groupDiscountBp: 0,
  creditLimit: null,
  due: 0,
};
const named = (over: Partial<CartCustomer> = {}): CartCustomer => ({
  ...walkIn,
  id: ID(901),
  name: "Rahim",
  code: "C0002",
  isDefault: false,
  ...over,
});
const product = (n: number, over: Partial<CartProduct> = {}): CartProduct => ({
  id: ID(n),
  name: `Product ${n}`,
  strength: null,
  sku: `SKU${n}`,
  unitId: ID(500),
  unitName: "Tablet",
  sellingPrice: 1000,
  packs: [
    { unitId: ID(501), unitName: "Strip", quantity: 10 },
    { unitId: ID(502), unitName: "Box", quantity: 100 },
  ],
  sellable: 50,
  expired: 8,
  nextExpiry: "2027-01-13",
  ...over,
});
function keys() {
  let n = 0;
  return () => `k${++n}`;
}
function cartOf(...products: CartProduct[]): Cart {
  const newKey = keys();
  return products.reduce((c, p) => addProduct(c, p, newKey).cart, emptyCart(walkIn));
}
const pay = (method: PaymentRow["method"], amount: string, key: string = method): PaymentRow => ({
  key,
  method,
  amount,
  reference: "",
});

describe("POS cart (D66)", () => {
  it("a first pick adds a line of one in the stock unit at the product's own price", () => {
    const out = addProduct(emptyCart(walkIn), product(1), keys());
    expect(out).toMatchObject({ key: "k1", added: true });
    expect(out.cart.lines).toEqual([
      {
        key: "k1",
        product: product(1),
        unitId: ID(500),
        quantity: "1",
        price: null,
        discountType: "none",
        discountValue: "",
      },
    ]);
  });

  it("a repeated pick or scan adds one to the same line and takes the product as it is now", () => {
    const newKey = keys();
    let cart = addProduct(emptyCart(walkIn), product(1), newKey).cart;
    const again = addProduct(cart, product(1, { sellingPrice: 1200, sellable: 49 }), newKey);
    expect(again).toMatchObject({ key: "k1", added: true });
    expect(again.cart.lines).toHaveLength(1);
    expect(again.cart.lines[0]).toMatchObject({ quantity: "2" });
    expect(again.cart.lines[0]!.product).toMatchObject({ sellingPrice: 1200, sellable: 49 });
    cart = addProduct(again.cart, product(2), newKey).cart;
    expect(cart.lines.map((l) => [l.key, l.quantity])).toEqual([
      ["k1", "2"],
      ["k2", "1"],
    ]);
  });

  it("a pick goes to the stock-unit line, not to a line sold by the strip", () => {
    const newKey = keys();
    let cart = addProduct(emptyCart(walkIn), product(1), newKey).cart;
    cart = updateLine(cart, "k1", { unitId: ID(501), quantity: "2" });
    const out = addProduct(cart, product(1), newKey);
    expect(out.key).toBe("k2");
    expect(out.cart.lines.map((l) => [l.unitId, l.quantity])).toEqual([
      [ID(501), "2"],
      [ID(500), "1"],
    ]);
  });

  it("a pick on a line whose quantity is not a number starts it at one; the limit holds", () => {
    const newKey = keys();
    let cart = addProduct(emptyCart(walkIn), product(1), newKey).cart;
    cart = updateLine(cart, "k1", { quantity: "abc" });
    expect(addProduct(cart, product(1), newKey).cart.lines[0]!.quantity).toBe("1");
    cart = updateLine(cart, "k1", { quantity: String(MAX_SALE_LINE_QUANTITY) });
    expect(addProduct(cart, product(1), newKey).cart.lines[0]!.quantity).toBe(
      String(MAX_SALE_LINE_QUANTITY),
    );
  });

  it("a full cart takes no new product but still counts a repeated scan", () => {
    const newKey = keys();
    let cart = emptyCart(walkIn);
    for (let i = 1; i <= MAX_SALE_LINES; i++) cart = addProduct(cart, product(i), newKey).cart;
    const refused = addProduct(cart, product(MAX_SALE_LINES + 1), newKey);
    expect(refused).toMatchObject({ added: false, key: "" });
    expect(refused.cart).toBe(cart);
    const more = addProduct(cart, product(3), newKey);
    expect(more.added).toBe(true);
    expect(more.cart.lines[2]!.quantity).toBe("2");
    expect(more.cart.lines).toHaveLength(MAX_SALE_LINES);
  });

  it("update, remove and step touch only their own line", () => {
    let cart = cartOf(product(1), product(2));
    cart = updateLine(cart, "k2", { quantity: "7" });
    expect(cart.lines.map((l) => l.quantity)).toEqual(["1", "7"]);
    cart = stepQuantity(cart, "k2", 1);
    expect(cart.lines.map((l) => l.quantity)).toEqual(["1", "8"]);
    cart = stepQuantity(cart, "k1", -1);
    expect(cart.lines.map((l) => l.quantity)).toEqual(["1", "8"]);
    cart = stepQuantity(cart, "k2", -1);
    expect(cart.lines.map((l) => l.quantity)).toEqual(["1", "7"]);
    cart = updateLine(cart, "k1", { quantity: " x " });
    expect(stepQuantity(cart, "k1", 1).lines[0]!.quantity).toBe("1");
    expect(stepQuantity(cart, "k1", -1).lines[0]!.quantity).toBe("1");
    cart = updateLine(cart, "k1", { quantity: String(MAX_SALE_LINE_QUANTITY) });
    expect(stepQuantity(cart, "k1", 1).lines[0]!.quantity).toBe(String(MAX_SALE_LINE_QUANTITY));
    expect(removeLine(cart, "k1").lines.map((l) => l.key)).toEqual(["k2"]);
  });

  it("pack quantity: the stock unit is 1, a pack its own size", () => {
    const [line] = cartOf(product(1)).lines;
    expect(packQuantity(line!)).toBe(1);
    expect(packQuantity({ ...line!, unitId: ID(501) })).toBe(10);
    expect(packQuantity({ ...line!, unitId: ID(502) })).toBe(100);
  });
});

describe("cart figures", () => {
  it("fixture 1: 25 at ৳10.00 with 10 % off the line", () => {
    let cart = cartOf(product(1));
    cart = updateLine(cart, "k1", { quantity: "25", discountType: "percent", discountValue: "10" });
    const f = cartFigures(cart);
    expect(f.errors).toEqual({});
    expect(f.items).toBe(25);
    expect(f.totals).toMatchObject({
      gross: 25000,
      lineDiscounts: 2500,
      subtotal: 22500,
      discountAmount: 0,
      total: 22500,
    });
  });

  it("fixture 3: two strips of ten and three loose are 23 stock units at the unit price", () => {
    const newKey = keys();
    let cart = addProduct(emptyCart(walkIn), product(1, { sellingPrice: 200 }), newKey).cart;
    cart = updateLine(cart, "k1", { unitId: ID(501), quantity: "2" });
    cart = addProduct(cart, product(1, { sellingPrice: 200 }), newKey).cart;
    cart = updateLine(cart, "k2", { quantity: "3" });
    const f = cartFigures(cart);
    expect(f.items).toBe(5);
    expect(f.totals!.lines.map((l) => [l.quantity, l.lineTotal])).toEqual([
      [20, 4000],
      [3, 600],
    ]);
    expect(f.totals!.total).toBe(4600);
  });

  it("a typed price replaces the product's; an invoice discount comes off the subtotal", () => {
    let cart = cartOf(product(1), product(2, { sellingPrice: 550 }));
    cart = updateLine(cart, "k1", { price: "8.50", quantity: "2" });
    cart = { ...cart, discountType: "fixed", discountValue: "2.50" };
    expect(cartFigures(cart).totals).toMatchObject({
      gross: 2250,
      subtotal: 2250,
      discountAmount: 250,
      total: 2000,
    });
    cart = { ...cart, discountType: "percent", discountValue: "5" };
    // 5 % of 22.50 = 1.125, half up.
    expect(cartFigures(cart).totals).toMatchObject({ discountAmount: 113, total: 2137 });
    expect(cartFigures({ ...cart, discountValue: " " }).totals!.total).toBe(2250);
    expect(cartFigures({ ...cart, discountType: "none" }).totals!.total).toBe(2250);
    expect(cartFigures(updateLine(cart, "k1", { price: "0" })).totals!.gross).toBe(550);
  });

  it("an empty cart has no totals and no errors", () => {
    expect(cartFigures(emptyCart(walkIn))).toEqual({ totals: null, items: 0, errors: {} });
  });

  it("says what is wrong, on the field it is wrong in, and gives no totals", () => {
    const base = cartOf(product(1), product(2));
    const errors = (cart: Cart) => {
      const f = cartFigures(cart);
      expect(f.totals).toBeNull();
      return f.errors;
    };
    for (const quantity of ["0", "", "1.5", "-1", "abc", String(MAX_SALE_LINE_QUANTITY + 1)]) {
      expect(errors(updateLine(base, "k2", { quantity }))).toEqual({
        "k2.quantity": CART_MESSAGES.quantity,
      });
    }
    expect(cartFigures(updateLine(base, "k2", { quantity: " 3 " })).items).toBe(4);
    for (const price of ["", "abc", "-1", "1.234", "10000000.00"]) {
      expect(errors(updateLine(base, "k1", { price }))).toEqual({
        "k1.price": CART_MESSAGES.price,
      });
    }
    expect(cartFigures(updateLine(base, "k1", { price: "9999999.99" })).errors).toEqual({});
    expect(
      errors(updateLine(base, "k1", { discountType: "percent", discountValue: "101" })),
    ).toEqual({ "k1.discount": CART_MESSAGES.percent });
    expect(
      errors(updateLine(base, "k1", { discountType: "percent", discountValue: "1.234" })),
    ).toEqual({ "k1.discount": CART_MESSAGES.percent });
    expect(errors(updateLine(base, "k1", { discountType: "fixed", discountValue: "x" }))).toEqual({
      "k1.discount": CART_MESSAGES.fixed,
    });
    expect(errors(updateLine(base, "k1", { discountType: "fixed", discountValue: "-1" }))).toEqual({
      "k1.discount": CART_MESSAGES.fixed,
    });
    expect(
      errors(updateLine(base, "k1", { discountType: "fixed", discountValue: "10.01" })),
    ).toEqual({ "k1.discount": CART_MESSAGES.tooMuch });
    expect(
      cartFigures(updateLine(base, "k1", { discountType: "fixed", discountValue: "10.00" })).totals!
        .total,
    ).toBe(1000);
    expect(errors({ ...base, discountType: "percent", discountValue: "abc" })).toEqual({
      discount: CART_MESSAGES.percent,
    });
    expect(errors({ ...base, discountType: "fixed", discountValue: "1.999" })).toEqual({
      discount: CART_MESSAGES.fixed,
    });
    expect(errors({ ...base, discountType: "fixed", discountValue: "20.01" })).toEqual({
      discount: CART_MESSAGES.tooMuch,
    });
    // Several mistakes are all reported.
    expect(
      errors({
        ...updateLine(updateLine(base, "k1", { quantity: "0" }), "k2", { price: "x" }),
        discountType: "percent",
        discountValue: "200",
      }),
    ).toEqual({
      "k1.quantity": CART_MESSAGES.quantity,
      "k2.price": CART_MESSAGES.price,
      discount: CART_MESSAGES.percent,
    });
  });

  it("a sale beyond the largest total is refused on its line", () => {
    let cart = cartOf(product(1, { sellingPrice: 999_999_999 }));
    cart = updateLine(cart, "k1", { quantity: "100000" });
    expect(cartFigures(cart)).toMatchObject({
      totals: null,
      errors: { "k1.discount": CART_MESSAGES.tooLarge },
    });
  });

  it("stock shortfalls: lines of one product share its stock, in stock units", () => {
    const newKey = keys();
    let cart = addProduct(emptyCart(walkIn), product(1, { sellable: 23 }), newKey).cart;
    cart = updateLine(cart, "k1", { unitId: ID(501), quantity: "2" });
    cart = addProduct(cart, product(1, { sellable: 23 }), newKey).cart;
    cart = updateLine(cart, "k2", { quantity: "3" });
    cart = addProduct(cart, product(2, { sellable: 1 }), newKey).cart;
    expect(stockShortfalls(cart)).toEqual({});
    expect(stockShortfalls(updateLine(cart, "k2", { quantity: "4" }))).toEqual({ k1: 23, k2: 23 });
    expect(stockShortfalls(updateLine(cart, "k3", { quantity: "2" }))).toEqual({ k3: 1 });
    // A quantity that is not a number asks for nothing.
    expect(stockShortfalls(updateLine(cart, "k3", { quantity: "x" }))).toEqual({});
    expect(stockShortfalls(cartOf(product(4, { sellable: 0 })))).toEqual({ k1: 0 });
  });
});

describe("payment dialog figures (D67)", () => {
  it("each pay button opens with its own rows", () => {
    const newKey = keys();
    expect(presetPayments("cash", 22500, newKey)).toEqual([
      { key: "k1", method: "cash", amount: "225.00", reference: "", note: "" },
    ]);
    expect(presetPayments("card", 22505, newKey)).toEqual([
      { key: "k2", method: "card", amount: "225.05", reference: "", note: "" },
    ]);
    expect(presetPayments("multiple", 9, newKey)).toEqual([
      { key: "k3", method: "cash", amount: "0.09", reference: "", note: "" },
    ]);
    expect(presetPayments("credit", 22500, newKey)).toEqual([]);
    expect(presetPayments("cash", 0, newKey)).toEqual([]);
  });

  it("fixture 1: ৳300 in cash for ৳225 gives ৳75 change and nothing due", () => {
    expect(paymentSummary(22500, [pay("cash", "300")], walkIn)).toEqual({
      paying: 30000,
      change: 7500,
      balance: 0,
      errors: {},
    });
  });

  it("several methods: cash last, change from cash only", () => {
    expect(
      paymentSummary(22500, [pay("cash", "100"), pay("card", "100"), pay("bkash", "50")], walkIn),
    ).toEqual({ paying: 25000, change: 2500, balance: 0, errors: {} });
    expect(paymentSummary(22500, [pay("card", "225.01")], walkIn)).toEqual({
      paying: 22501,
      change: 0,
      balance: 0,
      errors: { payments: PAYMENT_MESSAGES.tooMuch },
    });
    expect(
      paymentSummary(22500, [pay("cash", "10", "a"), pay("cash", "215", "b")], walkIn).errors,
    ).toEqual({ payments: PAYMENT_MESSAGES.cashOnce });
    const seven = Array.from({ length: 7 }, (_, i) => pay("card", "1", `r${i}`));
    expect(paymentSummary(22500, seven, walkIn).errors).toEqual({
      payments: PAYMENT_MESSAGES.tooMany,
    });
  });

  it("an amount that is not money is marked on its row", () => {
    for (const amount of ["", "0", "-5", "abc", "1.234"]) {
      expect(paymentSummary(22500, [pay("card", "25"), pay("cash", amount)], walkIn)).toEqual({
        paying: 2500,
        change: 0,
        balance: 20000,
        errors: { cash: PAYMENT_MESSAGES.amount },
      });
    }
  });

  it("an unpaid rest needs a named customer and room in the credit limit", () => {
    expect(paymentSummary(22500, [], walkIn)).toEqual({
      paying: 0,
      change: 0,
      balance: 22500,
      errors: { payments: PAYMENT_MESSAGES.credit },
    });
    expect(paymentSummary(22500, [pay("cash", "224.99")], walkIn).errors).toEqual({
      payments: PAYMENT_MESSAGES.credit,
    });
    expect(paymentSummary(22500, [], named())).toEqual({
      paying: 0,
      change: 0,
      balance: 22500,
      errors: {},
    });
    expect(paymentSummary(22500, [], named({ creditLimit: 30000, due: 7500 })).errors).toEqual({});
    expect(paymentSummary(22500, [], named({ creditLimit: 30000, due: 7501 })).errors).toEqual({
      payments: PAYMENT_MESSAGES.limit,
    });
    // Paid in full: the limit does not matter, also when the customer is already above it.
    expect(
      paymentSummary(22500, [pay("cash", "225")], named({ creditLimit: 100, due: 500 })).errors,
    ).toEqual({});
    expect(paymentSummary(0, [], walkIn)).toEqual({ paying: 0, change: 0, balance: 0, errors: {} });
  });
});

describe("advance at the POS (D87)", () => {
  it("pays up to the customer's balance, like card it gives no change", () => {
    const rich = named({ advance: 3000 });
    expect(paymentSummary(5000, [pay("advance", "30"), pay("cash", "50")], rich)).toEqual({
      paying: 8000,
      change: 3000,
      balance: 0,
      errors: {},
    });
    expect(paymentSummary(2000, [pay("advance", "20")], rich).errors).toEqual({});
    expect(paymentSummary(5000, [pay("advance", "30.01")], rich).errors).toEqual({
      advance: advanceTooMuch(3000),
    });
    expect(paymentSummary(2000, [pay("advance", "25")], rich).errors).toEqual({
      payments: PAYMENT_MESSAGES.tooMuch,
    });
  });

  it("needs a named customer with a balance, and is entered once", () => {
    expect(paymentSummary(1000, [pay("advance", "10")], walkIn).errors).toEqual({
      advance: PAYMENT_MESSAGES.advanceNone,
    });
    expect(paymentSummary(1000, [pay("advance", "10")], named()).errors).toEqual({
      advance: PAYMENT_MESSAGES.advanceNone,
    });
    expect(
      paymentSummary(
        2000,
        [pay("advance", "10", "a1"), pay("advance", "10", "a2")],
        named({ advance: 5000 }),
      ).errors,
    ).toEqual({ payments: PAYMENT_MESSAGES.advanceOnce });
  });
});

describe("the request the screen sends", () => {
  it("is what the sale endpoint accepts, as typed", () => {
    const newKey = keys();
    let cart = addProduct(emptyCart(named()), product(1), newKey).cart;
    cart = updateLine(cart, "k1", {
      unitId: ID(501),
      quantity: " 2 ",
      price: " 9.50 ",
      discountType: "percent",
      discountValue: " 10 ",
    });
    cart = addProduct(cart, product(2), newKey).cart;
    cart = { ...cart, discountType: "fixed", discountValue: "1.50", agentId: ID(700) };
    const body = saleBody(
      cart,
      [
        { key: "p", method: "bkash", amount: " 50 ", reference: " TX1 ", note: " from Rahim " },
        pay("cash", "500"),
      ],
      { note: "  thanks  ", staffNote: " checked Rx " },
      2305,
    );
    expect(body).toEqual({
      expectedTotal: "23.05",
      draftId: null,
      customerId: ID(901),
      agentId: ID(700),
      lines: [
        {
          productId: ID(1),
          unitId: ID(501),
          quantity: "2",
          unitPrice: "9.50",
          discount: { type: "percent", value: "10" },
        },
        {
          productId: ID(2),
          unitId: null,
          quantity: "1",
          unitPrice: null,
          discount: { type: "none", value: "" },
        },
      ],
      discount: { type: "fixed", value: "1.50" },
      payments: [
        { method: "bkash", amount: "50", reference: "TX1", note: "from Rahim" },
        { method: "cash", amount: "500", reference: undefined, note: undefined },
      ],
      note: "thanks",
      staffNote: "checked Rx",
    });
    const parsed = SaleInput.parse(body);
    expect(parsed.lines[0]).toMatchObject({ quantity: 2, unitPrice: 950 });
    expect(parsed.discount).toEqual({ type: "fixed", value: 150 });
    expect(parsed.agentId).toBe(ID(700));
    expect(parsed.expectedTotal).toBe(2305);
    expect(parsed.staffNote).toBe("checked Rx");
    expect(parsed.payments[0]!.note).toBe("from Rahim");
    expect(parsed.payments[1]!.note).toBeNull();
    expect(parsed.draftId).toBeNull();
  });

  it("a discount type without a value is no discount; no note and no agent are left out", () => {
    let cart = cartOf(product(1));
    cart = updateLine(cart, "k1", { discountType: "fixed", discountValue: " " });
    cart = { ...cart, discountType: "percent", discountValue: "" };
    const body = saleBody(cart, [], { note: " ", staffNote: "  " }, 1000);
    expect(body.lines[0]!.discount).toEqual({ type: "none", value: "" });
    expect(body.discount).toEqual({ type: "none", value: "" });
    expect(body.note).toBeUndefined();
    expect(body.staffNote).toBeUndefined();
    expect(body.agentId).toBeNull();
    expect(body.payments).toEqual([]);
    expect(body.expectedTotal).toBe("10.00");
    expect(SaleInput.safeParse(body).success).toBe(true);
    expect(saleBody(cart, [], NO_NOTES, 5).expectedTotal).toBe("0.05");
    expect(saleBody(cart, [], NO_NOTES, 0).expectedTotal).toBe("0.00");
  });

  it("a shown total that is not money is refused; none at all is allowed", () => {
    const body = saleBody(cartOf(product(1)), [], NO_NOTES, 1000);
    expect(SaleInput.parse({ ...body, expectedTotal: undefined }).expectedTotal).toBeNull();
    expect(SaleInput.parse({ ...body, expectedTotal: null }).expectedTotal).toBeNull();
    expect(SaleInput.parse({ ...body, expectedTotal: "0" }).expectedTotal).toBe(0);
    for (const expectedTotal of ["abc", "-1", "1.234", "1000000000.00"]) {
      expect(SaleInput.safeParse({ ...body, expectedTotal }).success).toBe(false);
    }
  });
});

describe("a cart brought up to date", () => {
  it("takes price, stock and pack sizes as they are now and keeps what was typed", () => {
    const newKey = keys();
    let cart = addProduct(emptyCart(walkIn), product(1), newKey).cart;
    cart = updateLine(cart, "k1", {
      unitId: ID(501),
      quantity: "2",
      price: "9",
      discountValue: "1",
    });
    cart = addProduct(cart, product(2), newKey).cart;
    cart = addProduct(cart, product(1), newKey).cart;
    const now = product(1, { sellingPrice: 1200, sellable: 3, nextExpiry: null });
    const out = refreshProducts(cart, [now]);
    expect(out.lines.map((l) => l.product)).toEqual([now, product(2), now]);
    expect(out.lines[0]).toMatchObject({
      key: "k1",
      unitId: ID(501),
      quantity: "2",
      price: "9",
      discountValue: "1",
    });
    expect(out.lines[2]).toMatchObject({ key: "k3", unitId: ID(500), quantity: "1" });
    expect(out.customer).toBe(cart.customer);
    // The new price counts where none was typed.
    expect(cartFigures(out).totals!.lines.map((l) => l.lineTotal)).toEqual([18000, 1000, 1200]);
    expect(refreshProducts(cart, [])).toEqual(cart);
  });

  it("a line sold in a pack size that no longer exists goes back to the stock unit", () => {
    let cart = cartOf(product(1));
    cart = updateLine(cart, "k1", { unitId: ID(502), quantity: "1" });
    const now = product(1, { packs: [{ unitId: ID(501), unitName: "Strip", quantity: 10 }] });
    expect(refreshProducts(cart, [now]).lines[0]).toMatchObject({ unitId: ID(500), product: now });
    const kept = refreshProducts(updateLine(cart, "k1", { unitId: ID(501) }), [now]);
    expect(kept.lines[0]!.unitId).toBe(ID(501));
  });
});

describe("saved carts (D79, D80)", () => {
  it("a cart saves with its lines, discounts and notes, and opens again the same", () => {
    const newKey = keys();
    let cart = addProduct(emptyCart(named()), product(1), newKey).cart;
    cart = updateLine(cart, "k1", {
      unitId: ID(501),
      quantity: "3",
      price: "9.50",
      discountType: "percent",
      discountValue: "12.5",
    });
    cart = addProduct(cart, product(2), newKey).cart;
    cart = {
      ...cart,
      discountType: "fixed",
      discountValue: "1.50",
      agentId: ID(700),
      note: " deliver ",
      staffNote: " regular ",
    };
    const body = draftBody(cart, "quotation");
    expect(body).toMatchObject({
      kind: "quotation",
      customerId: ID(901),
      agentId: ID(700),
      note: "deliver",
      staffNote: "regular",
      discount: { type: "fixed", value: "1.50" },
    });
    const parsed = SaleDraftInput.parse(body);
    const reopened = cartFromDraft(
      {
        draft: {
          id: ID(800),
          kind: "quotation",
          refNo: "QT2026/0001",
          total: 0,
          note: parsed.note,
          staffNote: parsed.staffNote,
          agentId: parsed.agentId,
          discountType: parsed.discount.type,
          discountValue: parsed.discount.value,
          lines: parsed.lines,
        },
        customer: named(),
        products: [product(1), product(2)],
      },
      walkIn,
      keys(),
    );
    expect(reopened.missing).toBe(0);
    expect(reopened.cart.draft).toEqual({ id: ID(800), kind: "quotation", refNo: "QT2026/0001" });
    expect(draftBody(reopened.cart, "quotation")).toEqual(body);
    expect(reopened.cart.lines.map((l) => [l.quantity, l.price, l.discountValue])).toEqual([
      ["3", "9.50", "12.5"],
      ["1", null, ""],
    ]);
    // Selling it names the saved cart.
    expect(saleBody(reopened.cart, [], NO_NOTES, 100).draftId).toBe(ID(800));
  });

  it("a product no longer sold is left out; a pack size that went back to the stock unit; no customer = walk-in", () => {
    const out = cartFromDraft(
      {
        draft: {
          id: ID(801),
          kind: "draft",
          refNo: "DR2026/0001",
          total: 0,
          note: null,
          staffNote: null,
          agentId: null,
          discountType: "percent",
          discountValue: 500,
          lines: [
            {
              productId: ID(1),
              unitId: ID(999),
              quantity: 2,
              unitPrice: null,
              discount: { type: "fixed", value: 150 },
            },
            {
              productId: ID(3),
              unitId: null,
              quantity: 1,
              unitPrice: null,
              discount: { type: "none", value: 0 },
            },
          ],
        },
        customer: null,
        products: [product(1)],
      },
      walkIn,
      keys(),
    );
    expect(out.missing).toBe(1);
    expect(out.cart.customer).toBe(walkIn);
    expect(out.cart.lines).toHaveLength(1);
    expect(out.cart.lines[0]).toMatchObject({ unitId: product(1).unitId, discountValue: "1.50" });
    expect(out.cart.discountValue).toBe("5");
    expect(out.cart.note).toBe("");
  });
});

describe("a chosen lot on a cart line (D91, D93)", () => {
  const lot = {
    batchId: ID(900),
    lotNumber: "B",
    expiryDate: "2027-03-01",
    available: 3,
    reason: " Long expiry ",
  };

  it("goes with the sale, never with a saved cart", () => {
    const cart = updateLine(cartOf(product(1), product(2)), "k1", { lot });
    const body = saleBody(cart, [], NO_NOTES, 2000);
    expect(body.lines[0]).toMatchObject({ batchId: ID(900), lotReason: " Long expiry " });
    expect(body.lines[1]).not.toHaveProperty("batchId");
    const parsed = SaleInput.parse(body);
    expect(parsed.lines[0]).toMatchObject({ batchId: ID(900), lotReason: "Long expiry" });
    expect(parsed.lines[1]).toMatchObject({ batchId: null, lotReason: null });
    const draft = draftBody(cart, "draft");
    expect(draft.lines[0]).not.toHaveProperty("batchId");
    expect(SaleDraftInput.parse(draft).lines[0]).not.toHaveProperty("batchId");
  });

  it("a scan adds a new line instead of taking from the chosen lot", () => {
    const newKey = keys();
    let cart = addProduct(emptyCart(walkIn), product(1), newKey).cart;
    cart = updateLine(cart, "k1", { lot });
    const out = addProduct(cart, product(1), newKey);
    expect(out.cart.lines.map((l) => [l.key, l.quantity, l.lot?.batchId ?? null])).toEqual([
      ["k1", "1", ID(900)],
      ["k2", "1", null],
    ]);
  });

  it("flags a line asking for more than its lot held", () => {
    let cart = updateLine(cartOf(product(1)), "k1", { lot, quantity: "3" });
    expect(stockShortfalls(cart)).toEqual({});
    cart = updateLine(cart, "k1", { quantity: "4" });
    expect(stockShortfalls(cart)).toEqual({ k1: 3 });
  });

  it("a lot needs a reason of 3 characters; a reason without a lot is dropped", () => {
    const body = saleBody(cartOf(product(1)), [], NO_NOTES, 1000);
    const withLot = (over: Record<string, unknown>) => ({
      ...body,
      lines: [{ ...body.lines[0], ...over }],
    });
    for (const lotReason of [undefined, null, "", " ab "]) {
      const r = SaleInput.safeParse(withLot({ batchId: ID(900), lotReason }));
      expect(r.success).toBe(false);
      expect(r.error!.issues.map((i) => i.path.join("."))).toEqual(["lines.0.lotReason"]);
    }
    expect(
      SaleInput.parse(withLot({ batchId: ID(900), lotReason: "abc" })).lines[0]!.lotReason,
    ).toBe("abc");
    expect(SaleInput.parse(withLot({ lotReason: "why" })).lines[0]).toMatchObject({
      batchId: null,
      lotReason: null,
    });
    expect(SaleInput.safeParse(withLot({ batchId: "x", lotReason: "abc" })).success).toBe(false);
    expect(
      SaleInput.safeParse(withLot({ batchId: ID(900), lotReason: "a".repeat(201) })).success,
    ).toBe(false);
  });
});
