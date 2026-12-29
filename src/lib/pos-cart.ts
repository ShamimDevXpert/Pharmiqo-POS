/**
 * The POS cart (D66): pure functions, shared by the screen and its tests. Money and totals come
 * from `@/lib/sales`, the same arithmetic the server posts with.
 */
import { MAX_SHIPPING } from "@/lib/charges";
import { formatTaka, parseTaka, type Poisha } from "@/lib/money";
import type { PaymentMethod } from "@/lib/payments";
import { formatPercentBp, parsePercentBp } from "@/lib/percent";
import type { Discount } from "@/lib/purchases";
import {
  MAX_SALE_LINE_QUANTITY,
  MAX_SALE_LINES,
  MAX_SALE_PAYMENTS,
  MAX_SALE_UNIT_PRICE,
  saleTotals,
  settle,
  type SaleTotals,
} from "@/lib/sales";

export type CartProduct = {
  id: string;
  name: string;
  strength: string | null;
  sku: string;
  unitId: string;
  unitName: string;
  sellingPrice: Poisha;
  packs: { unitId: string; unitName: string; quantity: number }[];
  sellable: number;
  expired: number;
  nextExpiry: string | null;
};
export type DiscountType = "none" | "fixed" | "percent";
export type CartLine = {
  key: string;
  product: CartProduct;
  /** The product's stock unit or one of its pack sizes. */
  unitId: string;
  /** As typed; a whole number of 1 or more to be valid. */
  quantity: string;
  /** Taka per stock unit as typed; null = the product's own price. */
  price: string | null;
  discountType: DiscountType;
  discountValue: string;
  /** D91: the lot chosen for the whole line, with the reason; absent = first expiry first. */
  lot?: CartLot | null;
};
export type CartLot = {
  batchId: string;
  lotNumber: string | null;
  expiryDate: string | null;
  /** Stock units of the lot when it was chosen (a guide). */
  available: number;
  reason: string;
};
export type CartCustomer = {
  id: string;
  name: string;
  code: string;
  mobile: string | null;
  isDefault: boolean;
  groupName: string | null;
  groupDiscountBp: number;
  creditLimit: number | null;
  due: number;
  /** D90: advance balance when the customer was chosen. Absent in carts kept before. */
  advance?: number;
};
export type DraftKind = "draft" | "quotation" | "suspended";
/** D80: the saved cart the POS opened; saving again updates it, selling marks it sold. */
export type OpenedDraft = { id: string; kind: DraftKind; refNo: string };
export type Cart = {
  lines: CartLine[];
  discountType: DiscountType;
  discountValue: string;
  customer: CartCustomer;
  agentId: string | null;
  /** D100: null = no tax; absent = the business's default tax. */
  taxRateId?: string | null;
  /** Taka as typed. Absent in carts kept before. */
  shipping?: string;
  shippingNote?: string;
  /** D84: sell note (printed) and staff note (never printed). Absent in carts kept before. */
  note?: string;
  staffNote?: string;
  draft?: OpenedDraft | null;
};

export const emptyCart = (customer: CartCustomer): Cart => ({
  lines: [],
  discountType: "none",
  discountValue: "",
  customer,
  agentId: null,
  note: "",
  staffNote: "",
  draft: null,
});

/** Stock units in one unit of the line. */
export function packQuantity(line: Pick<CartLine, "product" | "unitId">): number {
  return line.product.packs.find((p) => p.unitId === line.unitId)?.quantity ?? 1;
}

/**
 * A product picked or scanned. A repeated pick adds one to the product's line in its stock unit
 * (master prompt §5: intentional repeated scans add up); otherwise a new line of one.
 */
export function addProduct(
  cart: Cart,
  product: CartProduct,
  newKey: () => string,
): { cart: Cart; key: string; added: boolean } {
  // A line with a chosen lot (D91) is left alone: a scan never takes from that lot unasked.
  const existing = cart.lines.find(
    (l) => l.product.id === product.id && l.unitId === product.unitId && !l.lot,
  );
  if (existing) {
    const n = /^\d+$/.test(existing.quantity) ? Number(existing.quantity) : 0;
    const quantity = String(Math.min(n + 1, MAX_SALE_LINE_QUANTITY));
    return {
      cart: {
        ...cart,
        // The line also takes the product as it is now: price and stock may have changed.
        lines: cart.lines.map((l) => (l === existing ? { ...l, product, quantity } : l)),
      },
      key: existing.key,
      added: true,
    };
  }
  if (cart.lines.length >= MAX_SALE_LINES) return { cart, key: "", added: false };
  const key = newKey();
  const line: CartLine = {
    key,
    product,
    unitId: product.unitId,
    quantity: "1",
    price: null,
    discountType: "none",
    discountValue: "",
  };
  return { cart: { ...cart, lines: [...cart.lines, line] }, key, added: true };
}

export function updateLine(cart: Cart, key: string, change: Partial<CartLine>): Cart {
  return { ...cart, lines: cart.lines.map((l) => (l.key === key ? { ...l, ...change } : l)) };
}

export function removeLine(cart: Cart, key: string): Cart {
  return { ...cart, lines: cart.lines.filter((l) => l.key !== key) };
}

/** − / + on a line: never below 1 or above the limit; a quantity that is not a number becomes 1. */
export function stepQuantity(cart: Cart, key: string, by: 1 | -1): Cart {
  return {
    ...cart,
    lines: cart.lines.map((l) => {
      if (l.key !== key) return l;
      const n = /^\d+$/.test(l.quantity.trim()) ? Number(l.quantity.trim()) : 0;
      return { ...l, quantity: String(Math.min(Math.max(n + by, 1), MAX_SALE_LINE_QUANTITY)) };
    }),
  };
}

function parseDiscount(type: DiscountType, value: string): Discount {
  if (type === "none" || value.trim() === "") return { type: "none", value: 0 };
  const parsed = type === "percent" ? parsePercentBp(value) : parseTaka(value);
  if (parsed < 0) throw new RangeError("negative");
  return parsed === 0 ? { type: "none", value: 0 } : { type, value: parsed };
}

export type CartFigures = {
  /** Null while something in the cart cannot be calculated. */
  totals: SaleTotals | null;
  /** Units as entered, added up (S15 "Items"). */
  items: number;
  /** Messages by line key, with field; "discount" for the invoice discount. */
  errors: Record<string, string>;
};

export const CART_MESSAGES = {
  quantity: "Enter a whole number of 1 or more",
  price: "Enter a price of 0 or more, at most 2 decimals",
  percent: "Enter a percentage from 0 to 100, at most 2 decimals",
  fixed: "Enter an amount of 0 or more, at most 2 decimals",
  tooMuch: "The discount cannot be more than the amount",
  tooLarge: "The sale is too large",
} as const;

/** The business's taxes in use, its default and its rounding (Settings). */
export type CartCharges = {
  taxRates: { id: string; name: string; rateBp: number }[];
  defaultTaxId: string | null;
  roundTo: number;
};
const NO_CART_CHARGES: CartCharges = { taxRates: [], defaultTaxId: null, roundTo: 0 };

/** The tax of the cart: its own choice, else the default; one no longer in use is no choice. */
export function cartTax(cart: Cart, charges: CartCharges) {
  const find = (id: string | null) => charges.taxRates.find((x) => x.id === id) ?? null;
  if (cart.taxRateId === null) return null;
  return (cart.taxRateId && find(cart.taxRateId)) || find(charges.defaultTaxId);
}

/** What the cart comes to, or what is wrong with it. */
export function cartFigures(cart: Cart, charges: CartCharges = NO_CART_CHARGES): CartFigures {
  const errors: Record<string, string> = {};
  const lines = cart.lines.map((l) => {
    const q = l.quantity.trim();
    let enteredQuantity = 0;
    if (/^\d{1,6}$/.test(q) && Number(q) >= 1 && Number(q) <= MAX_SALE_LINE_QUANTITY) {
      enteredQuantity = Number(q);
    } else errors[`${l.key}.quantity`] = CART_MESSAGES.quantity;
    let unitPrice = l.product.sellingPrice;
    if (l.price !== null) {
      try {
        unitPrice = parseTaka(l.price);
        if (unitPrice < 0 || unitPrice > MAX_SALE_UNIT_PRICE) throw new RangeError();
      } catch {
        errors[`${l.key}.price`] = CART_MESSAGES.price;
      }
    }
    let discount: Discount = { type: "none", value: 0 };
    try {
      discount = parseDiscount(l.discountType, l.discountValue);
    } catch {
      errors[`${l.key}.discount`] =
        l.discountType === "percent" ? CART_MESSAGES.percent : CART_MESSAGES.fixed;
    }
    return { key: l.key, enteredQuantity, packQuantity: packQuantity(l), unitPrice, discount };
  });
  let discount: Discount = { type: "none", value: 0 };
  try {
    discount = parseDiscount(cart.discountType, cart.discountValue);
  } catch {
    errors.discount = cart.discountType === "percent" ? CART_MESSAGES.percent : CART_MESSAGES.fixed;
  }
  let shippingAmount = 0;
  if (cart.shipping?.trim()) {
    try {
      shippingAmount = parseTaka(cart.shipping);
      if (shippingAmount < 0 || shippingAmount > MAX_SHIPPING) throw new RangeError();
    } catch {
      errors.shipping = CART_MESSAGES.fixed;
    }
  }
  const items = lines.reduce((a, l) => a + l.enteredQuantity, 0);
  if (Object.keys(errors).length || !lines.length) return { totals: null, items, errors };
  // A discount above its amount is reported on the line (or the invoice) it belongs to.
  for (const l of lines) {
    try {
      saleTotals([l], { type: "none", value: 0 });
    } catch (err) {
      errors[`${l.key}.discount`] =
        err instanceof RangeError && /Discount/.test(err.message)
          ? CART_MESSAGES.tooMuch
          : CART_MESSAGES.tooLarge;
    }
  }
  if (Object.keys(errors).length) return { totals: null, items, errors };
  try {
    const totals = saleTotals(lines, discount, {
      taxRateBp: cartTax(cart, charges)?.rateBp ?? 0,
      shippingAmount,
      roundTo: charges.roundTo,
    });
    return { totals, items, errors };
  } catch (err) {
    errors.discount =
      err instanceof RangeError && /Discount/.test(err.message)
        ? CART_MESSAGES.tooMuch
        : CART_MESSAGES.tooLarge;
    return { totals: null, items, errors };
  }
}

/**
 * Lines that ask for more than the screen last saw as sellable, by line key: the stock units
 * that can be sold. Several lines of one product share its stock. A guide only: the server
 * decides when the sale is posted.
 */
export function stockShortfalls(cart: Cart): Record<string, number> {
  const wanted = new Map<string, number>();
  for (const l of cart.lines) {
    const n = /^\d{1,6}$/.test(l.quantity.trim()) ? Number(l.quantity.trim()) : 0;
    wanted.set(l.product.id, (wanted.get(l.product.id) ?? 0) + n * packQuantity(l));
  }
  const out: Record<string, number> = {};
  for (const l of cart.lines) {
    if ((wanted.get(l.product.id) ?? 0) > l.product.sellable) out[l.key] = l.product.sellable;
    if (l.lot) {
      const n = /^\d{1,6}$/.test(l.quantity.trim()) ? Number(l.quantity.trim()) : 0;
      if (n * packQuantity(l) > l.lot.available) {
        out[l.key] = Math.min(out[l.key] ?? l.lot.available, l.lot.available);
      }
    }
  }
  return out;
}

export type PaymentRow = {
  key: string;
  /** D87: "advance" spends the customer's advance balance. */
  method: PaymentMethod | "advance";
  amount: string;
  reference: string;
  /** D84: the payment note of the row. Absent in rows kept before. */
  note?: string;
};
export type PayMode = "cash" | "card" | "credit" | "multiple";

const takaText = (p: Poisha) => `${Math.floor(p / 100)}.${String(p % 100).padStart(2, "0")}`;

/** D67: the rows the Payment dialog opens with for each pay button. */
export function presetPayments(mode: PayMode, total: Poisha, newKey: () => string): PaymentRow[] {
  if (mode === "credit" || total === 0) return [];
  return [
    {
      key: newKey(),
      method: mode === "card" ? "card" : "cash",
      amount: takaText(total),
      reference: "",
      note: "",
    },
  ];
}

export type PaymentSummary = {
  paying: Poisha;
  change: Poisha;
  /** What stays due after these payments. */
  balance: Poisha;
  /** By row key; "payments" for the rows as a whole. */
  errors: Record<string, string>;
};

export const PAYMENT_MESSAGES = {
  amount: "Enter an amount above 0, at most 2 decimals",
  cashOnce: "Enter the cash once",
  tooMuch: "The payments are more than the total. Only cash gives change.",
  tooMany: `At most ${MAX_SALE_PAYMENTS} payments on one sale`,
  credit: "The sale is not fully paid. Choose a customer for a credit sale.",
  limit: "This would take the customer above their credit limit.",
  advanceOnce: "Enter the advance once",
  advanceNone: "Only a named customer with an advance balance can pay by advance.",
} as const;

/** D87: the message for an advance above the customer's balance. */
export const advanceTooMuch = (balance: Poisha) =>
  `The customer has only ${formatTaka(balance)} advance balance`;

/** S17 summary: paying, change and balance for the rows as typed; and what stops the posting. */
export function paymentSummary(
  total: Poisha,
  rows: PaymentRow[],
  customer: Pick<CartCustomer, "isDefault" | "creditLimit" | "due" | "advance">,
): PaymentSummary {
  const errors: Record<string, string> = {};
  const tenders = rows.map((r) => {
    let amount = 0;
    try {
      amount = parseTaka(r.amount);
      if (amount <= 0) throw new RangeError();
    } catch {
      amount = 0;
      errors[r.key] = PAYMENT_MESSAGES.amount;
    }
    return { method: r.method, amount };
  });
  const paying = tenders.reduce((a, x) => a + x.amount, 0);
  if (rows.length > MAX_SALE_PAYMENTS) errors.payments = PAYMENT_MESSAGES.tooMany;
  else if (tenders.filter((x) => x.method === "cash").length > 1) {
    errors.payments = PAYMENT_MESSAGES.cashOnce;
  } else if (tenders.filter((x) => x.method === "advance").length > 1) {
    errors.payments = PAYMENT_MESSAGES.advanceOnce;
  }
  const advanceRow = rows.find((r) => r.method === "advance");
  if (advanceRow && !errors[advanceRow.key]) {
    const balance = customer.isDefault ? 0 : (customer.advance ?? 0);
    const wanted = tenders[rows.indexOf(advanceRow)]!.amount;
    if (balance <= 0) errors[advanceRow.key] = PAYMENT_MESSAGES.advanceNone;
    else if (wanted > balance) errors[advanceRow.key] = advanceTooMuch(balance);
  }
  if (Object.keys(errors).length) {
    return { paying, change: 0, balance: Math.max(total - paying, 0), errors };
  }
  try {
    const s = settle(total, tenders);
    if (s.due > 0 && customer.isDefault) errors.payments = PAYMENT_MESSAGES.credit;
    else if (
      s.due > 0 &&
      customer.creditLimit !== null &&
      customer.due + s.due > customer.creditLimit
    ) {
      errors.payments = PAYMENT_MESSAGES.limit;
    }
    return { paying, change: s.change, balance: s.due, errors };
  } catch {
    errors.payments = PAYMENT_MESSAGES.tooMuch;
    return { paying, change: 0, balance: Math.max(total - paying, 0), errors };
  }
}

/**
 * The cart with its products as the server has them now (price, stock, expiry, pack sizes). A
 * line whose unit is no longer one of the product's pack sizes goes back to the stock unit.
 */
export function refreshProducts(cart: Cart, fresh: CartProduct[]): Cart {
  const byId = new Map(fresh.map((p) => [p.id, p]));
  return {
    ...cart,
    lines: cart.lines.map((l) => {
      const product = byId.get(l.product.id);
      if (!product) return l;
      const unitKnown =
        l.unitId === product.unitId || product.packs.some((p) => p.unitId === l.unitId);
      return { ...l, product, unitId: unitKnown ? l.unitId : product.unitId };
    }),
  };
}

/**
 * The body of `POST /api/v1/sales` for this cart: nothing the server would not take as typed.
 * `total` is what the screen shows as payable (D72).
 */
export function saleBody(
  cart: Cart,
  payments: PaymentRow[],
  notes: { note: string; staffNote: string },
  total: Poisha,
) {
  return {
    expectedTotal: takaText(total),
    draftId: cart.draft?.id ?? null,
    ...withLots(cart, cartBody(cart)),
    payments: payments.map((p) => ({
      method: p.method,
      amount: p.amount.trim(),
      reference: p.reference.trim() || undefined,
      note: p.note?.trim() || undefined,
    })),
    note: notes.note.trim() || undefined,
    staffNote: notes.staffNote.trim() || undefined,
  };
}

/** D91: the chosen lots go with a sale only; a saved cart never keeps them (D93). */
function withLots(cart: Cart, body: ReturnType<typeof cartBody>) {
  return {
    ...body,
    lines: body.lines.map((b, i) => {
      const lot = cart.lines[i]?.lot;
      return lot ? { ...b, batchId: lot.batchId, lotReason: lot.reason } : b;
    }),
  };
}

/** D79: the body of `POST /api/v1/sale-drafts` (or PUT for an opened one) for this cart. */
export function draftBody(cart: Cart, kind: DraftKind) {
  return {
    kind,
    ...cartBody(cart),
    note: cart.note?.trim() || undefined,
    staffNote: cart.staffNote?.trim() || undefined,
  };
}

function cartBody(cart: Cart) {
  return {
    customerId: cart.customer.id,
    agentId: cart.agentId,
    lines: cart.lines.map((l) => ({
      productId: l.product.id,
      unitId: l.unitId === l.product.unitId ? null : l.unitId,
      quantity: l.quantity.trim(),
      unitPrice: l.price === null ? null : l.price.trim(),
      discount:
        l.discountType === "none" || l.discountValue.trim() === ""
          ? { type: "none" as const, value: "" }
          : { type: l.discountType, value: l.discountValue.trim() },
    })),
    discount:
      cart.discountType === "none" || cart.discountValue.trim() === ""
        ? { type: "none" as const, value: "" }
        : { type: cart.discountType, value: cart.discountValue.trim() },
    // Left out unless chosen: then the server applies the default (D100).
    ...(cart.taxRateId === undefined ? {} : { taxRateId: cart.taxRateId }),
    shippingAmount: cart.shipping?.trim() || undefined,
    shippingNote: cart.shippingNote?.trim() || undefined,
  };
}

/** A saved cart as `GET /api/v1/sale-drafts/{id}/cart` returns it. */
export type DraftCartData = {
  draft: {
    id: string;
    kind: DraftKind;
    refNo: string;
    total: Poisha;
    note: string | null;
    staffNote: string | null;
    agentId: string | null;
    discountType: DiscountType;
    discountValue: number;
    taxRateId?: string | null;
    shippingAmount?: Poisha;
    shippingNote?: string | null;
    lines: {
      productId: string;
      unitId: string | null;
      quantity: number;
      unitPrice: Poisha | null;
      discount: { type: DiscountType; value: number };
    }[];
  };
  customer: CartCustomer | null;
  products: CartProduct[];
};

/**
 * D80: the cart of a saved cart, with the products as they are now. Lines whose product is no
 * longer sold are left out and named in `missing`.
 */
export function cartFromDraft(
  data: DraftCartData,
  walkIn: CartCustomer,
  newKey: () => string,
): { cart: Cart; missing: number } {
  const byId = new Map(data.products.map((p) => [p.id, p]));
  const discountText = (d: { type: DiscountType; value: number }) =>
    d.type === "none" ? "" : d.type === "percent" ? formatPercentBp(d.value) : takaText(d.value);
  let missing = 0;
  const lines: CartLine[] = [];
  for (const l of data.draft.lines) {
    const product = byId.get(l.productId);
    if (!product) {
      missing++;
      continue;
    }
    const unitKnown =
      l.unitId === null ||
      l.unitId === product.unitId ||
      product.packs.some((p) => p.unitId === l.unitId);
    lines.push({
      key: newKey(),
      product,
      unitId: unitKnown && l.unitId ? l.unitId : product.unitId,
      quantity: String(l.quantity),
      price: l.unitPrice === null ? null : takaText(l.unitPrice),
      discountType: l.discount.type,
      discountValue: discountText(l.discount),
    });
  }
  return {
    cart: {
      lines,
      discountType: data.draft.discountType,
      discountValue: discountText({
        type: data.draft.discountType,
        value: data.draft.discountValue,
      }),
      customer: data.customer ?? walkIn,
      agentId: data.draft.agentId,
      ...(data.draft.taxRateId === undefined ? {} : { taxRateId: data.draft.taxRateId }),
      ...(data.draft.shippingAmount ? { shipping: takaText(data.draft.shippingAmount) } : {}),
      ...(data.draft.shippingNote ? { shippingNote: data.draft.shippingNote } : {}),
      note: data.draft.note ?? "",
      staffNote: data.draft.staffNote ?? "",
      draft: { id: data.draft.id, kind: data.draft.kind, refNo: data.draft.refNo },
    },
    missing,
  };
}
