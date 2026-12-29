import "server-only";
import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { businessDate } from "@/lib/dates";
import { allocateOldestFirst } from "@/lib/customer-payments";
import { formatTaka } from "@/lib/money";
import type { PaymentMethod } from "@/lib/payments";
import {
  allocateFefo,
  allocateFromBatch,
  type Allocation,
  saleReference,
  saleTotals,
  sellableQuantity,
  settle,
  withinDiscountLimit,
  type SellableBatch,
  type Settlement,
} from "@/lib/sales";
import type { SaleDraftInput, SaleInput } from "@/lib/validation/sales";
import { AuthError, type StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import {
  advanceRefund,
  auditEvent,
  batch,
  branch,
  cashRegister,
  commissionAgent,
  contact,
  customerGroup,
  customerPayment,
  documentSequence,
  product,
  productPack,
  sale,
  saleAllocation,
  saleDraft,
  saleLine,
  salePayment,
  saleReturn,
  saleReturnLine,
  stockBalance,
  supplierPayment,
  unit,
  user,
} from "@/server/db/schema";
import { saleCharges } from "@/server/domain/charges";
import { DomainError } from "@/server/domain/errors";
import { advanceSources, contactDueSql } from "@/server/domain/advance";
import { idempotent, postStock, type StockEntry, type Tx } from "@/server/domain/stock";

/** D65: sell at the counter. */
export const canSell = (ctx: StaffContext) => ctx.permissions.has("pos.sell");
/** D65: see every sale at one's locations (otherwise only one's own). */
export const canViewAllSales = (ctx: StaffContext) => ctx.permissions.has("sales.view");
export const canSeeSales = (ctx: StaffContext) => canSell(ctx) || canViewAllSales(ctx);
export const canChangePrice = (ctx: StaffContext) => ctx.permissions.has("sales.price");
export const canDiscount = (ctx: StaffContext) => ctx.permissions.has("sales.discount");
/** D91: choosing the lot of a line at the counter. */
export const canChooseLot = (ctx: StaffContext) => ctx.permissions.has("sales.lot");

const forbidden = (code = "FORBIDDEN", message = "You do not have permission to do that.") =>
  new AuthError(403, code, message);
const notFound = () => new DomainError(404, "NOT_FOUND", "Sale not found.");
type Issue = { path: string; message: string };
const invalid = (issues: Issue[]) =>
  new DomainError(422, "VALIDATION", "Some fields are invalid.", issues);

const customerName = sql<string>`case when ${contact.kind} = 'business' and coalesce(${contact.businessName}, '') <> '' then ${contact.businessName} else concat_ws(' ', ${contact.prefix}, ${contact.firstName}, ${contact.middleName}, ${contact.lastName}) end`;

/** Next INV<year>/<number>; the sequence row serializes the business's sales, so no gaps. */
async function nextInvoiceNo(tx: Tx, org: string, today: string): Promise<string> {
  const year = Number(today.slice(0, 4));
  const [r] = await tx
    .insert(documentSequence)
    .values({ organizationId: org, kind: "sale", year, lastNumber: 1 })
    .onConflictDoUpdate({
      target: [documentSequence.organizationId, documentSequence.kind, documentSequence.year],
      set: { lastNumber: sql`${documentSequence.lastNumber} + 1` },
    })
    .returning({ n: documentSequence.lastNumber });
  return saleReference(year, r!.n);
}

/**
 * What a customer owes over all their sales and opening balances, poisha (D90, D110).
 */
async function customerDue(tx: Tx, org: string, customerId: string): Promise<number> {
  const [r] = await tx
    .select({ due: contactDueSql.mapWith(Number) })
    .from(contact)
    .where(and(eq(contact.organizationId, org), eq(contact.id, customerId)));
  return r?.due ?? 0;
}

export type SaleResult = {
  id: string;
  invoiceNo: string;
  total: number;
  paid: number;
  due: number;
  change: number;
};

type CartCheckInput = Pick<
  SaleInput,
  "customerId" | "agentId" | "discount" | "taxRateId" | "shippingAmount" | "shippingNote"
> & {
  /** Lot choices (D91) are not part of what a cart is checked for; drafts never carry them. */
  lines: SaleDraftInput["lines"];
  expectedTotal?: number | null;
};

/**
 * What selling a cart is subject to (D59, D60, D69, D70, D72), shared by posting a sale and by
 * saving a cart (D79): the customer, the agent, the lines priced as they are now, the totals.
 * Refuses inactive products, unknown units, price changes and discounts without permission.
 */
export async function checkCart(tx: Tx, ctx: StaffContext, input: CartCheckInput) {
  const org = ctx.organization.id;
  // Customer: the Walk-in Customer unless one is named.
  const [customer] = await tx
    .select({
      id: contact.id,
      isDefault: contact.isDefault,
      isActive: contact.isActive,
      creditLimit: contact.creditLimit,
      groupDiscountBp: customerGroup.discountBp,
    })
    .from(contact)
    .leftJoin(customerGroup, eq(customerGroup.id, contact.customerGroupId))
    .where(
      and(
        eq(contact.organizationId, org),
        inArray(contact.type, ["customer", "both"]),
        input.customerId ? eq(contact.id, input.customerId) : eq(contact.isDefault, true),
      ),
    );
  if (!customer || !customer.isActive) {
    throw invalid([{ path: "customerId", message: "Choose an active customer" }]);
  }

  // D69: the agent and the agent's percentage as it is now.
  let agent: { id: string; commissionBp: number } | null = null;
  if (input.agentId) {
    const [found] = await tx
      .select({ id: commissionAgent.id, commissionBp: commissionAgent.commissionBp })
      .from(commissionAgent)
      .where(and(eq(commissionAgent.organizationId, org), eq(commissionAgent.id, input.agentId)))
      .for("share");
    if (!found) throw invalid([{ path: "agentId", message: "Choose a commission agent" }]);
    agent = found;
  }

  // Products and pack sizes as they are now.
  const productIds = [...new Set(input.lines.map((l) => l.productId))];
  const products = await tx
    .select({
      id: product.id,
      name: product.name,
      isActive: product.isActive,
      sellingPrice: product.sellingPrice,
      unitId: product.unitId,
      unitName: unit.name,
    })
    .from(product)
    .innerJoin(unit, eq(unit.id, product.unitId))
    .where(and(eq(product.organizationId, org), inArray(product.id, productIds)));
  const productById = new Map(products.map((p) => [p.id, p]));
  const packs = await tx
    .select({
      productId: productPack.productId,
      unitId: productPack.unitId,
      quantity: productPack.quantity,
      unitName: unit.name,
    })
    .from(productPack)
    .innerJoin(unit, eq(unit.id, productPack.unitId))
    .where(and(eq(productPack.organizationId, org), inArray(productPack.productId, productIds)));
  const packOf = (productId: string, unitId: string) =>
    packs.find((p) => p.productId === productId && p.unitId === unitId);

  const issues: Issue[] = [];
  const priced = input.lines.map((l, i) => {
    const p = productById.get(l.productId);
    if (!p || !p.isActive) {
      issues.push({
        path: `lines.${i}.productId`,
        message: p ? `${p.name} is no longer sold` : "Product not found",
      });
      return null;
    }
    // The product's own stock unit may be named; it is the same as naming none.
    const unitId = l.unitId === p.unitId ? null : l.unitId;
    const pack = unitId ? packOf(l.productId, unitId) : null;
    if (unitId && !pack) {
      issues.push({
        path: `lines.${i}.unitId`,
        message: `${p.name} is not sold in this unit`,
      });
      return null;
    }
    return {
      line: l,
      product: p,
      packQuantity: pack?.quantity ?? 1,
      unitName: pack?.unitName ?? p.unitName,
      unitPrice: l.unitPrice ?? p.sellingPrice,
    };
  });
  if (issues.length) throw invalid(issues);
  const lines = priced.map((l) => l!);

  // D59: another price than the product's own needs the permission.
  if (!canChangePrice(ctx) && lines.some((l) => l.unitPrice !== l.product.sellingPrice)) {
    throw forbidden("PRICE_OVERRIDE", "You are not allowed to change the selling price.");
  }

  const { charges, snapshot } = await saleCharges(tx, ctx, input);
  let totals;
  try {
    totals = saleTotals(
      lines.map((l) => ({
        enteredQuantity: l.line.quantity,
        packQuantity: l.packQuantity,
        unitPrice: l.unitPrice,
        discount: l.line.discount,
      })),
      input.discount,
      charges,
    );
  } catch (err) {
    if (err instanceof RangeError) throw invalid([{ path: "lines", message: err.message }]);
    throw err;
  }
  // D72: never post at another total than the one the seller was shown.
  if (
    input.expectedTotal !== null &&
    input.expectedTotal !== undefined &&
    input.expectedTotal !== totals.total
  ) {
    throw new DomainError(
      409,
      "TOTAL_CHANGED",
      `The total is now ${formatTaka(totals.total)}, not ${formatTaka(input.expectedTotal)}: a price, the tax or the rounding has changed. Check the cart and take the payment again.`,
      { total: totals.total, expectedTotal: input.expectedTotal },
    );
  }

  // D70: a percentage on the invoice up to the customer's group discount is the business's
  // own rate for that customer: no permission and no personal maximum apply to it.
  const groupRate =
    input.discount.type === "percent" && input.discount.value <= (customer.groupDiscountBp ?? 0);
  // D60: other discounts need the permission and stay within the personal maximum.
  const discounted = totals.lineDiscounts > 0 || (totals.discountAmount > 0 && !groupRate);
  if (discounted && !canDiscount(ctx)) {
    throw forbidden("DISCOUNT_NOT_ALLOWED", "You are not allowed to give discounts.");
  }
  const overLimit =
    totals.lines.some(
      (l, i) => !withinDiscountLimit(lines[i]!.line.discount, l.gross, ctx.maxDiscountBp),
    ) ||
    (!groupRate && !withinDiscountLimit(input.discount, totals.subtotal, ctx.maxDiscountBp));
  if (overLimit) {
    throw forbidden(
      "DISCOUNT_LIMIT",
      "This discount is above the maximum you are allowed to give.",
    );
  }

  /** The charges as every document keeps them. */
  const chargeValues = {
    ...snapshot,
    taxAmount: totals.taxAmount,
    shippingAmount: totals.shippingAmount,
    roundOff: totals.roundOff,
  };
  return { customer, agent, lines, totals, groupRate, productIds, chargeValues };
}

/**
 * D58: post a sale in the caller's open register. Everything is recalculated here from the
 * products, the stock and the payments; the request only says what, how many and how it is paid.
 * One transaction: a failure anywhere leaves nothing behind, not even the request key.
 */
export async function postSale(
  ctx: StaffContext,
  input: SaleInput,
  key: string,
): Promise<{ result: SaleResult; replayed: boolean }> {
  if (!canSell(ctx)) throw forbidden();
  const org = ctx.organization.id;
  return getDb().transaction((tx) =>
    idempotent(tx, ctx, "sale", key, input, async () => {
      // The register is held against closing until this sale is committed (D64).
      const [register] = await tx
        .select({ id: cashRegister.id, branchId: cashRegister.branchId })
        .from(cashRegister)
        .where(
          and(
            eq(cashRegister.organizationId, org),
            eq(cashRegister.openedBy, ctx.user.id),
            eq(cashRegister.status, "open"),
          ),
        )
        .for("share");
      if (!register) {
        throw new DomainError(409, "REGISTER_REQUIRED", "Open your cash register before selling.");
      }
      if (!ctx.branches.some((b) => b.id === register.branchId)) {
        throw forbidden(
          "BRANCH_ACCESS",
          "You no longer work at the business location of your open register. Ask a manager to close it.",
        );
      }
      const branchId = register.branchId;
      const today = businessDate(new Date());

      const { customer, agent, lines, totals, groupRate, productIds, chargeValues } =
        await checkCart(tx, ctx, input);

      // D91: a chosen lot needs the permission; the reason is checked by the input schema.
      if (input.lines.some((l) => l.batchId) && !canChooseLot(ctx)) {
        throw forbidden("LOT_NOT_ALLOWED", "You are not allowed to choose the lot.");
      }

      // D80: the saved cart this sale comes from is held until it is marked sold below, so
      // two checkouts of one draft cannot both succeed.
      let draft: { id: string; refNo: string } | null = null;
      if (input.draftId) {
        const [found] = await tx
          .select({
            id: saleDraft.id,
            refNo: saleDraft.refNo,
            status: saleDraft.status,
            branchId: saleDraft.branchId,
            createdBy: saleDraft.createdBy,
          })
          .from(saleDraft)
          .where(and(eq(saleDraft.organizationId, org), eq(saleDraft.id, input.draftId)))
          .for("update");
        if (!found || found.createdBy !== ctx.user.id) {
          throw new DomainError(404, "DRAFT_NOT_FOUND", "Saved cart not found.");
        }
        if (found.status !== "open") {
          throw new DomainError(
            409,
            "DRAFT_SOLD",
            `${found.refNo} has already been sold. Start a new sale.`,
          );
        }
        if (found.branchId !== branchId) {
          throw new DomainError(
            409,
            "DRAFT_OTHER_BRANCH",
            `${found.refNo} belongs to another business location.`,
          );
        }
        draft = { id: found.id, refNo: found.refNo };
      }

      // D63: payments, change and what stays due.
      let settlement: Settlement;
      try {
        settlement = settle(
          totals.total,
          input.payments.map((p) => ({ method: p.method, amount: p.amount })),
        );
      } catch (err) {
        if (err instanceof RangeError) throw invalid([{ path: "payments", message: err.message }]);
        throw err;
      }
      // D87: the customer's advance balance, taken from the oldest payments first with the
      // customer row locked, so two sales cannot spend the same advance.
      const advanceAt = settlement.payments.findIndex((p) => p.method === "advance");
      let advanceParts: { id: string; amount: number }[] = [];
      if (advanceAt >= 0) {
        const wanted = settlement.payments[advanceAt]!;
        const path = `payments.${wanted.index}.amount`;
        if (customer.isDefault) {
          throw invalid([
            { path, message: "Advance needs a named customer, not the Walk-in Customer" },
          ]);
        }
        await tx
          .select({ id: contact.id })
          .from(contact)
          .where(eq(contact.id, customer.id))
          .for("update");
        const sources = await advanceSources(tx, org, customer.id);
        const { parts, rest } = allocateOldestFirst(sources, wanted.amount);
        if (rest > 0) {
          const balance = sources.reduce((a, x) => a + x.open, 0);
          throw invalid([
            { path, message: `The customer has only ${formatTaka(balance)} advance balance` },
          ]);
        }
        advanceParts = parts;
      }
      if (settlement.due > 0) {
        if (customer.isDefault) {
          throw invalid([
            {
              path: "payments",
              message: "The sale is not fully paid. A credit sale needs a named customer.",
            },
          ]);
        }
        // The customer row is locked so that two credit sales cannot both use the last room.
        await tx
          .select({ id: contact.id })
          .from(contact)
          .where(eq(contact.id, customer.id))
          .for("update");
        if (customer.creditLimit !== null) {
          const owed = await customerDue(tx, org, customer.id);
          if (owed + settlement.due > customer.creditLimit) {
            throw new DomainError(
              409,
              "CREDIT_LIMIT",
              "This sale would take the customer above their credit limit.",
              { creditLimit: customer.creditLimit, due: owed, wanted: settlement.due },
            );
          }
        }
      }

      // D61: first-expiry-first-out. The balances are locked in batch order (the order
      // postStock uses), read once, and eligibility is decided on what is locked.
      const held = await tx
        .select({
          batchId: stockBalance.batchId,
          productId: stockBalance.productId,
          quantity: stockBalance.quantity,
          expiryDate: batch.expiryDate,
          unitCost: batch.unitCost,
          createdAt: batch.createdAt,
        })
        .from(stockBalance)
        .innerJoin(batch, eq(batch.id, stockBalance.batchId))
        .where(
          and(
            eq(stockBalance.organizationId, org),
            eq(stockBalance.branchId, branchId),
            inArray(stockBalance.productId, productIds),
            gt(stockBalance.quantity, 0),
          ),
        )
        .orderBy(asc(stockBalance.batchId))
        .for("update", { of: stockBalance });
      const costOf = new Map(held.map((h) => [h.batchId, h.unitCost]));
      const shelf = new Map<string, SellableBatch[]>();
      for (const h of held) {
        const list = shelf.get(h.productId) ?? [];
        list.push({
          batchId: h.batchId,
          expiryDate: h.expiryDate,
          createdAt: h.createdAt.toISOString(),
          quantity: h.quantity,
        });
        shelf.set(h.productId, list);
      }
      const short: Issue[] = [];
      // D91: lines with a chosen lot are served first, so that a FEFO line of the same product
      // cannot use that lot up before them.
      const chosen = new Map<number, Allocation[]>();
      input.lines.forEach((l, i) => {
        if (!l.batchId) return;
        const product = lines[i]!.product;
        const got = allocateFromBatch(
          shelf.get(product.id) ?? [],
          l.batchId,
          totals.lines[i]!.quantity,
          today,
        );
        if (got.ok) {
          chosen.set(i, [got.allocation]);
          return;
        }
        short.push({
          path: `lines.${i}.batchId`,
          message:
            got.reason === "expired"
              ? `This lot of ${product.name} is expired and can never be sold`
              : got.reason === "short"
                ? `This lot holds only ${got.available} ${product.unitName} of ${product.name}`
                : `This lot of ${product.name} has no stock at this location`,
        });
      });
      const allocations = lines.map((l, i) => {
        if (input.lines[i]!.batchId) return chosen.get(i) ?? [];
        const batches = shelf.get(l.product.id) ?? [];
        const taken = allocateFefo(batches, totals.lines[i]!.quantity, today);
        if (!taken) {
          const { sellable, expired } = sellableQuantity(batches, today);
          short.push({
            path: `lines.${i}.quantity`,
            message:
              `Only ${sellable} ${l.product.unitName} of ${l.product.name} can be sold` +
              (expired > 0 ? ` (${expired} more are expired)` : ""),
          });
        }
        return taken ?? [];
      });
      if (short.length) {
        throw new DomainError(
          409,
          "INSUFFICIENT_STOCK",
          "There is not enough stock for this sale.",
          short,
        );
      }

      const invoiceNo = await nextInvoiceNo(tx, org, today);
      const [header] = await tx
        .insert(sale)
        .values({
          organizationId: org,
          branchId,
          registerId: register.id,
          invoiceNo,
          businessDate: today,
          customerId: customer.id,
          soldBy: ctx.user.id,
          subtotal: totals.subtotal,
          discountType: input.discount.type,
          discountValue: input.discount.value,
          discountAmount: totals.discountAmount,
          ...chargeValues,
          total: totals.total,
          cashTendered: settlement.cashTendered,
          changeGiven: settlement.change,
          note: input.note,
          staffNote: input.staffNote,
          agentId: agent?.id ?? null,
          agentCommissionBp: agent?.commissionBp ?? null,
        })
        .returning({ id: sale.id });
      if (!header) throw new Error("Sale insert failed");
      const lineRows = await tx
        .insert(saleLine)
        .values(
          lines.map((l, i) => ({
            organizationId: org,
            saleId: header.id,
            lineNo: i + 1,
            productId: l.product.id,
            productName: l.product.name,
            unitName: l.unitName,
            enteredQuantity: l.line.quantity,
            packQuantity: l.packQuantity,
            quantity: totals.lines[i]!.quantity,
            listPrice: l.product.sellingPrice,
            unitPrice: l.unitPrice,
            discountType: l.line.discount.type,
            discountValue: l.line.discount.value,
            discountAmount: totals.lines[i]!.discountAmount,
            lineTotal: totals.lines[i]!.lineTotal,
            chosenBatchId: input.lines[i]!.batchId,
            lotReason: input.lines[i]!.lotReason,
          })),
        )
        .returning({ id: saleLine.id, lineNo: saleLine.lineNo });
      const lineId = new Map(lineRows.map((r) => [r.lineNo, r.id]));
      const stock: StockEntry[] = [];
      await tx.insert(saleAllocation).values(
        allocations.flatMap((taken, i) =>
          taken.map((a) => {
            const unitCost = costOf.get(a.batchId)!;
            stock.push({
              branchId,
              productId: lines[i]!.product.id,
              batchId: a.batchId,
              type: "sale",
              quantity: -a.quantity,
              unitCost,
              note: invoiceNo,
            });
            return {
              organizationId: org,
              saleId: header.id,
              saleLineId: lineId.get(i + 1)!,
              productId: lines[i]!.product.id,
              batchId: a.batchId,
              quantity: a.quantity,
              unitCost,
            };
          }),
        ),
      );
      await postStock(tx, ctx, mergeByBatch(stock));
      if (settlement.payments.length) {
        await tx.insert(salePayment).values(
          settlement.payments.flatMap((p) => {
            const row = {
              organizationId: org,
              saleId: header.id,
              registerId: register.id,
              method: p.method,
              amount: p.amount,
              paidOn: today,
              reference: input.payments[p.index]!.reference,
              note: input.payments[p.index]!.note,
              createdBy: ctx.user.id,
            };
            // One row per customer payment the advance comes from (D87).
            if (p.method !== "advance") return [row];
            return advanceParts.map((a) => ({ ...row, amount: a.amount, customerPaymentId: a.id }));
          }),
        );
      }
      if (draft) {
        await tx
          .update(saleDraft)
          .set({ status: "sold", saleId: header.id })
          .where(eq(saleDraft.id, draft.id));
      }
      await tx.insert(auditEvent).values({
        organizationId: org,
        branchId,
        actorUserId: ctx.user.id,
        action: "sale.posted",
        entityType: "sale",
        entityId: header.id,
        data: {
          invoiceNo,
          registerId: register.id,
          customerId: customer.id,
          agentId: agent?.id ?? null,
          agentCommissionBp: agent?.commissionBp ?? null,
          groupDiscount: groupRate && totals.discountAmount > 0,
          total: totals.total,
          paid: settlement.paid,
          due: settlement.due,
          lineDiscounts: totals.lineDiscounts,
          discountAmount: totals.discountAmount,
          priceChanged: lines.some((l) => l.unitPrice !== l.product.sellingPrice),
          draftId: draft?.id ?? null,
          draftRef: draft?.refNo ?? null,
          chosenLots: input.lines.flatMap((l, i) =>
            l.batchId ? [{ lineNo: i + 1, batchId: l.batchId, reason: l.lotReason }] : [],
          ),
        },
      });
      return {
        id: header.id,
        invoiceNo,
        total: totals.total,
        paid: settlement.paid,
        due: settlement.due,
        change: settlement.change,
      };
    }),
  );
}

/** One stock movement per batch: two lines of one product can take from the same batch. */
function mergeByBatch(entries: StockEntry[]): StockEntry[] {
  const byBatch = new Map<string, StockEntry>();
  for (const e of entries) {
    const seen = byBatch.get(e.batchId);
    if (seen) seen.quantity += e.quantity;
    else byBatch.set(e.batchId, { ...e });
  }
  return [...byBatch.values()];
}

export type SaleView = {
  id: string;
  invoiceNo: string;
  businessDate: string;
  soldAt: string;
  branchId: string;
  branchName: string;
  /** For the receipt (D73): the business and the location as they are now. */
  branchNameBn: string | null;
  branchAddress: string | null;
  branchPhone: string | null;
  organizationName: string;
  organizationNameBn: string | null;
  registerId: string;
  customerId: string;
  customerName: string;
  customerCode: string;
  customerMobile: string | null;
  soldByName: string;
  /** D69: the commission agent and the percentage (basis points) stored with the sale. */
  agentName: string | null;
  agentCommissionBp: number | null;
  gross: number;
  lineDiscounts: number;
  subtotal: number;
  discountType: "none" | "fixed" | "percent";
  discountValue: number;
  discountAmount: number;
  taxName: string | null;
  taxRateBp: number;
  taxAmount: number;
  shippingAmount: number;
  shippingNote: string | null;
  roundOff: number;
  total: number;
  cashTendered: number | null;
  change: number;
  paid: number;
  due: number;
  note: string | null;
  /** D84: never printed. */
  staffNote: string | null;
  /** D80: the draft, quotation or suspended sale this sale was made from. */
  draftRef: string | null;
  lines: {
    id: string;
    lineNo: number;
    productId: string;
    productName: string;
    unitName: string;
    enteredQuantity: number;
    packQuantity: number;
    quantity: number;
    listPrice: number;
    unitPrice: number;
    discountType: "none" | "fixed" | "percent";
    discountValue: number;
    discountAmount: number;
    lineTotal: number;
    /** D92: why the seller chose the lot of this line; null when it was first-expiry-first-out. Never printed. */
    lotReason: string | null;
    lots: {
      batchId: string;
      lotNumber: string | null;
      expiryDate: string | null;
      quantity: number;
    }[];
  }[];
  payments: {
    id: string;
    method: PaymentMethod | "advance" | "return_credit";
    amount: number;
    paidOn: string;
    reference: string | null;
    note: string | null;
    /** D86: the customer payment (CP…) that paid it later; null when paid at the sale. */
    receiptRef: string | null;
    /** D96: the sale return (SR…) set against the due; null otherwise. */
    returnRef: string | null;
    /** Paid when the sale was posted (receipts print only these, D73). */
    atSale: boolean;
  }[];
  /** D98: the returns of this sale, oldest first. */
  returns: {
    id: string;
    refNo: string;
    businessDate: string;
    total: number;
    creditAmount: number;
    refundAmount: number;
    refundMethod: PaymentMethod | null;
  }[];
  /** Sum of the returns' values. */
  returnedTotal: number;
  /** Stock units sold on all lines, and how many of them have come back (D94). */
  unitsSold: number;
  unitsReturned: number;
};

/**
 * A posted sale. Seen by the user who sold it (`pos.sell`) and, with `sales.view`, by everyone
 * who works at its location; to all others it does not exist.
 */
export async function getSale(ctx: StaffContext, id: string): Promise<SaleView> {
  if (!canSeeSales(ctx)) throw forbidden();
  const db = getDb();
  const [s] = await db
    .select({
      id: sale.id,
      invoiceNo: sale.invoiceNo,
      businessDate: sale.businessDate,
      soldAt: sale.soldAt,
      branchId: sale.branchId,
      branchName: branch.name,
      branchNameBn: branch.nameBn,
      branchAddress: branch.address,
      branchPhone: branch.phone,
      registerId: sale.registerId,
      customerId: sale.customerId,
      customerName,
      customerCode: contact.code,
      customerMobile: contact.mobile,
      soldBy: sale.soldBy,
      soldByName: user.name,
      agentName: sql<
        string | null
      >`(select concat_ws(' ', a.prefix, a.first_name, a.last_name) from commission_agent a where a.id = "sale"."agent_id")`,
      agentCommissionBp: sale.agentCommissionBp,
      subtotal: sale.subtotal,
      discountType: sale.discountType,
      discountValue: sale.discountValue,
      discountAmount: sale.discountAmount,
      taxName: sale.taxName,
      taxRateBp: sale.taxRateBp,
      taxAmount: sale.taxAmount,
      shippingAmount: sale.shippingAmount,
      shippingNote: sale.shippingNote,
      roundOff: sale.roundOff,
      total: sale.total,
      cashTendered: sale.cashTendered,
      change: sale.changeGiven,
      note: sale.note,
      staffNote: sale.staffNote,
      draftRef: sql<
        string | null
      >`(select d.ref_no from sale_draft d where d.sale_id = "sale"."id")`,
    })
    .from(sale)
    .innerJoin(branch, eq(branch.id, sale.branchId))
    .innerJoin(contact, eq(contact.id, sale.customerId))
    .innerJoin(user, eq(user.id, sale.soldBy))
    .where(and(eq(sale.id, id), eq(sale.organizationId, ctx.organization.id)));
  if (!s) throw notFound();
  const own = canSell(ctx) && s.soldBy === ctx.user.id;
  const atMyLocation = canViewAllSales(ctx) && ctx.branches.some((b) => b.id === s.branchId);
  if (!own && !atMyLocation) throw notFound();

  const [lines, lots, payments, returns, [back]] = await Promise.all([
    db.select().from(saleLine).where(eq(saleLine.saleId, id)).orderBy(asc(saleLine.lineNo)),
    db
      .select({
        saleLineId: saleAllocation.saleLineId,
        batchId: saleAllocation.batchId,
        lotNumber: batch.lotNumber,
        expiryDate: batch.expiryDate,
        quantity: saleAllocation.quantity,
      })
      .from(saleAllocation)
      .innerJoin(batch, eq(batch.id, saleAllocation.batchId))
      .where(eq(saleAllocation.saleId, id))
      .orderBy(asc(saleAllocation.id)),
    db
      .select({
        id: salePayment.id,
        method: salePayment.method,
        amount: salePayment.amount,
        paidOn: salePayment.paidOn,
        reference: salePayment.reference,
        note: salePayment.note,
        receiptRef: customerPayment.refNo,
        returnRef: saleReturn.refNo,
      })
      .from(salePayment)
      .leftJoin(customerPayment, eq(customerPayment.id, salePayment.customerPaymentId))
      .leftJoin(saleReturn, eq(saleReturn.id, salePayment.saleReturnId))
      .where(eq(salePayment.saleId, id))
      .orderBy(asc(salePayment.createdAt), asc(salePayment.id)),
    db
      .select({
        id: saleReturn.id,
        refNo: saleReturn.refNo,
        businessDate: saleReturn.businessDate,
        total: saleReturn.total,
        creditAmount: saleReturn.creditAmount,
        refundAmount: saleReturn.refundAmount,
        refundMethod: saleReturn.refundMethod,
      })
      .from(saleReturn)
      .where(eq(saleReturn.saleId, id))
      .orderBy(asc(saleReturn.createdAt), asc(saleReturn.refNo)),
    db
      .select({
        units: sql<number>`coalesce(sum(${saleReturnLine.quantity}), 0)::int`.mapWith(Number),
      })
      .from(saleReturnLine)
      .where(eq(saleReturnLine.saleId, id)),
  ]);
  const paid = payments.reduce((a, p) => a + p.amount, 0);
  const gross = lines.reduce((a, l) => a + l.quantity * l.unitPrice, 0);
  const { soldBy: _soldBy, soldAt, ...rest } = s;
  void _soldBy;
  return {
    ...rest,
    organizationName: ctx.organization.name,
    organizationNameBn: ctx.organization.nameBn,
    soldAt: soldAt.toISOString(),
    gross,
    lineDiscounts: gross - s.subtotal,
    paid,
    due: s.total - paid,
    lines: lines.map((l) => ({
      id: l.id,
      lineNo: l.lineNo,
      productId: l.productId,
      productName: l.productName,
      unitName: l.unitName,
      enteredQuantity: l.enteredQuantity,
      packQuantity: l.packQuantity,
      quantity: l.quantity,
      listPrice: l.listPrice,
      unitPrice: l.unitPrice,
      discountType: l.discountType,
      discountValue: l.discountValue,
      discountAmount: l.discountAmount,
      lineTotal: l.lineTotal,
      lotReason: l.lotReason,
      lots: lots
        .filter((a) => a.saleLineId === l.id)
        .map(({ saleLineId: _line, ...a }) => {
          void _line;
          return a;
        }),
    })),
    payments: payments.map((p) => ({
      ...p,
      method: p.method as PaymentMethod | "advance" | "return_credit",
      atSale: (p.receiptRef === null && p.returnRef === null) || p.method === "advance",
    })),
    returns: returns.map((r) => ({ ...r, refundMethod: r.refundMethod as PaymentMethod | null })),
    returnedTotal: returns.reduce((a, r) => a + r.total, 0),
    unitsSold: lines.reduce((a, l) => a + l.quantity, 0),
    unitsReturned: back?.units ?? 0,
  };
}

export type RegisterSale = {
  id: string;
  invoiceNo: string;
  soldAt: string;
  customerName: string;
  total: number;
  paid: number;
  due: number;
  /** The caller may open the sale itself (their own, or `sales.view`). */
  canOpen: boolean;
};

/**
 * The sales of one shift, latest first. The caller has already been shown the register (the
 * register's own rule), so its invoices are listed; opening one follows `getSale`'s rule.
 */
export async function registerSales(
  ctx: StaffContext,
  register: { id: string; branchId: string },
  limit = 50,
): Promise<{ total: number; items: RegisterSale[] }> {
  const db = getDb();
  const where = and(eq(sale.organizationId, ctx.organization.id), eq(sale.registerId, register.id));
  const paid =
    sql<number>`coalesce((select sum(p.amount) from sale_payment p where p.sale_id = "sale"."id"), 0)::bigint`.mapWith(
      Number,
    );
  const [rows, [n]] = await Promise.all([
    db
      .select({
        id: sale.id,
        invoiceNo: sale.invoiceNo,
        soldAt: sale.soldAt,
        soldBy: sale.soldBy,
        customerName,
        total: sale.total,
        paid,
      })
      .from(sale)
      .innerJoin(contact, eq(contact.id, sale.customerId))
      .where(where)
      .orderBy(desc(sale.soldAt), desc(sale.invoiceNo))
      .limit(limit),
    db
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(sale)
      .where(where),
  ]);
  const all = canViewAllSales(ctx) && ctx.branches.some((b) => b.id === register.branchId);
  return {
    total: n?.n ?? 0,
    items: rows.map(({ soldBy, soldAt, ...r }) => ({
      ...r,
      soldAt: soldAt.toISOString(),
      due: r.total - r.paid,
      canOpen: all || (canSell(ctx) && soldBy === ctx.user.id),
    })),
  };
}

export type RegisterPayments = {
  /** Paid at the sales of this register, every method in a fixed order (0 when not used). */
  methods: { method: PaymentMethod | "advance"; amount: number }[];
  /** D88: money received from customers in this register (dues and advances), by method. */
  receipts: { method: PaymentMethod; amount: number }[];
  /** Sum of `receipts`. */
  received: number;
  sales: number;
  totalSales: number;
  /** Paid at the moment of sale (including advance spent). */
  paid: number;
  /** Credit given in this shift: what the sales of the shift did not have paid when made. */
  creditSales: number;
  /** D96: money paid back for sale returns in this register, by method. */
  refunds: { method: PaymentMethod; amount: number }[];
  /** Sum of `refunds`. */
  refunded: number;
  /** D112: paid to suppliers out of this register, less what was reversed, in METHODS order. */
  suppliers: { method: PaymentMethod; amount: number }[];
  suppliersPaid: number;
  /** D111: advance balance paid back to customers, in METHODS order. */
  advances: { method: PaymentMethod; amount: number }[];
  advancesPaid: number;
};

const METHODS: PaymentMethod[] = ["cash", "card", "bkash", "nagad", "bank", "cheque", "other"];
/** A sale payment written when the sale was posted (D86): not a later collection. */
/** Paid when the sale was posted: not a later receipt (D88) and not a return credit (D96). */
const atSaleSql = sql`((${salePayment.customerPaymentId} is null and ${salePayment.saleReturnId} is null) or ${salePayment.method} = 'advance')`;

/**
 * D78/D88: Register Details by payment method (S22). Only for a register the caller may see: call
 * it after `getRegister`. Cash is what was kept (net of change), as in "cash expected". A due paid
 * later is counted where it was received (`receipts`), never again with its sale.
 */
export async function registerPayments(
  ctx: StaffContext,
  registerId: string,
): Promise<RegisterPayments> {
  const db = getDb();
  const org = ctx.organization.id;
  const [byMethod, byReceipt, [totals], byRefund, bySupplier, byAdvance] = await Promise.all([
    db
      .select({
        method: salePayment.method,
        amount: sql<string>`sum(${salePayment.amount})::text`,
      })
      .from(salePayment)
      .innerJoin(sale, eq(sale.id, salePayment.saleId))
      .where(and(eq(sale.organizationId, org), eq(salePayment.registerId, registerId), atSaleSql))
      .groupBy(salePayment.method),
    db
      .select({
        method: customerPayment.method,
        amount: sql<string>`sum(${customerPayment.amount})::text`,
      })
      .from(customerPayment)
      .where(
        and(eq(customerPayment.organizationId, org), eq(customerPayment.registerId, registerId)),
      )
      .groupBy(customerPayment.method),
    db
      .select({
        n: sql<string>`count(*)::text`,
        total: sql<string>`coalesce(sum(${sale.total}), 0)::text`,
        paid: sql<string>`coalesce(sum((select coalesce(sum(p.amount), 0) from sale_payment p where p.sale_id = "sale"."id" and ((p.customer_payment_id is null and p.sale_return_id is null) or p.method = 'advance'))), 0)::text`,
      })
      .from(sale)
      .where(and(eq(sale.organizationId, org), eq(sale.registerId, registerId))),
    db
      .select({
        method: saleReturn.refundMethod,
        amount: sql<string>`sum(${saleReturn.refundAmount})::text`,
      })
      .from(saleReturn)
      .where(
        and(
          eq(saleReturn.organizationId, org),
          eq(saleReturn.registerId, registerId),
          gt(saleReturn.refundAmount, 0),
        ),
      )
      .groupBy(saleReturn.refundMethod),
    db
      .select({
        method: supplierPayment.method,
        amount: sql<string>`sum(${supplierPayment.amount})::text`,
      })
      .from(supplierPayment)
      .where(
        and(eq(supplierPayment.organizationId, org), eq(supplierPayment.registerId, registerId)),
      )
      .groupBy(supplierPayment.method),
    db
      .select({
        method: advanceRefund.method,
        amount: sql<string>`sum(${advanceRefund.amount})::text`,
      })
      .from(advanceRefund)
      .where(and(eq(advanceRefund.organizationId, org), eq(advanceRefund.registerId, registerId)))
      .groupBy(advanceRefund.method),
  ]);
  const perMethod = (rows: { method: string | null; amount: string }[]) => {
    const got = new Map(rows.map((r) => [r.method, Number(r.amount)]));
    return METHODS.map((method) => ({ method, amount: got.get(method) ?? 0 }));
  };
  const suppliers = perMethod(bySupplier);
  const advances = perMethod(byAdvance);
  const gotRefunds = new Map(byRefund.map((r) => [r.method as string, Number(r.amount)]));
  const refunds = METHODS.map((method) => ({ method, amount: gotRefunds.get(method) ?? 0 }));
  const got = new Map(byMethod.map((r) => [r.method as string, Number(r.amount)]));
  const gotReceipts = new Map(byReceipt.map((r) => [r.method as string, Number(r.amount)]));
  const totalSales = Number(totals?.total ?? 0);
  const paid = Number(totals?.paid ?? 0);
  const receipts = METHODS.map((method) => ({ method, amount: gotReceipts.get(method) ?? 0 }));
  return {
    methods: [...METHODS, "advance" as const].map((method) => ({
      method,
      amount: got.get(method) ?? 0,
    })),
    receipts,
    received: receipts.reduce((a, r) => a + r.amount, 0),
    sales: Number(totals?.n ?? 0),
    totalSales,
    paid,
    creditSales: totalSales - paid,
    refunds,
    refunded: refunds.reduce((a, r) => a + r.amount, 0),
    suppliers,
    suppliersPaid: suppliers.reduce((a, r) => a + r.amount, 0),
    advances,
    advancesPaid: advances.reduce((a, r) => a + r.amount, 0),
  };
}
