import { ArrowLeft, Barcode, Undo2 } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { PurchaseForm, type PurchaseFormValues } from "@/components/purchases/purchase-form";
import { PaymentDialog, ReversePaymentButton } from "@/components/purchases/payment-dialog";
import { DEFAULT_LABEL_FIELDS, DEFAULT_LABEL_LAYOUT, labelRequestQuery } from "@/lib/labels";
import { canViewProducts } from "@/server/domain/products";
import { ReceiveButton } from "@/components/purchases/receive-button";
import { ReturnStatusBadge } from "@/components/purchases/return-pages";
import { chargeRows } from "@/components/sales/charge-rows";
import { DeleteButton } from "@/components/ui/delete-button";
import { PrintButton } from "@/components/ui/print-button";
import { payTermText } from "@/lib/contacts";
import { businessDate, formatDisplayDate, formatDisplayDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import type { PaymentStatus } from "@/lib/payments";
import { formatPercentBp } from "@/lib/percent";
import type { StaffContext } from "@/server/auth/context";
import { canPaySuppliers, purchasePayments } from "@/server/domain/supplier-payments";
import { requireStaff } from "@/server/auth/page-guard";
import { DomainError } from "@/server/domain/errors";
import { canReturnPurchases, returnsOfPurchase } from "@/server/domain/purchase-returns";
import {
  canManagePurchases,
  canViewPurchases,
  getPurchase,
  purchaseFormOptions,
  purchaseProductsOf,
  type Purchase,
} from "@/server/domain/purchases";

async function loadPurchase(ctx: StaffContext, id: string): Promise<Purchase> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  try {
    return await getPurchase(ctx, id);
  } catch (err) {
    if (err instanceof DomainError && err.status === 404) notFound();
    throw err;
  }
}

function Back({ to }: { to?: Purchase }) {
  return (
    <Link
      href={to ? `/purchases/${to.id}` : "/purchases"}
      className="inline-flex w-fit items-center gap-1 text-sm text-blue-700 hover:underline print:hidden"
    >
      <ArrowLeft aria-hidden className="size-4" />
      {to ? to.referenceNo : t("purchases.title")}
    </Link>
  );
}

const note = "rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900";
const plain = (poisha: number) => formatTaka(poisha, { symbol: false }).replaceAll(",", "");

export async function NewPurchasePage() {
  const ctx = await requireStaff();
  if (!canManagePurchases(ctx)) return <Forbidden />;
  const options = await purchaseFormOptions(ctx);
  const initial: PurchaseFormValues = {
    branchId: (ctx.currentBranch ?? ctx.branches[0])?.id ?? "",
    supplierId: "",
    referenceNo: "",
    purchaseDate: formatDisplayDate(businessDate(new Date())),
    status: "received",
    payTermValue: "",
    payTermUnit: "",
    discountType: "none",
    discountValue: "",
    taxRateId: "",
    shippingAmount: "",
    shippingNote: "",
    roundOff: "",
    note: "",
    paymentAmount: "",
    paymentMethod: "cash",
    lines: [],
  };
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <Back />
      <h1 className="text-2xl font-semibold text-navy">{t("purchases.addTitle")}</h1>
      {options.branches.length === 0 ? (
        <p className={note}>{t("purchases.noBranch")}</p>
      ) : options.suppliers.length === 0 ? (
        <p className={note}>
          {t("purchases.noSuppliers")}{" "}
          {ctx.permissions.has("suppliers.manage") && (
            <Link href="/suppliers/new" className="font-semibold underline">
              {t("nav.suppliers")}
            </Link>
          )}
        </p>
      ) : (
        <PurchaseForm mode="create" {...options} canPay={canPaySuppliers(ctx)} initial={initial} />
      )}
    </div>
  );
}

export async function EditPurchasePage({ id }: { id: string }) {
  const ctx = await requireStaff();
  if (!canManagePurchases(ctx) || !canViewPurchases(ctx)) return <Forbidden />;
  const p = await loadPurchase(ctx, id);
  // A received purchase is never edited: show it instead.
  if (p.status === "received") return <ViewPurchasePage id={id} />;
  const [options, products] = await Promise.all([
    purchaseFormOptions(ctx),
    purchaseProductsOf(ctx, p),
  ]);
  const suppliers = options.suppliers.some((s) => s.id === p.supplierId)
    ? options.suppliers
    : [
        ...options.suppliers,
        {
          id: p.supplierId,
          name: p.supplierName,
          payTermValue: null,
          payTermUnit: null,
          isActive: false,
        },
      ];
  const initial: PurchaseFormValues = {
    branchId: p.branchId,
    supplierId: p.supplierId,
    referenceNo: p.referenceNo,
    purchaseDate: formatDisplayDate(p.purchaseDate),
    status: "ordered",
    payTermValue: p.payTermValue === null ? "" : String(p.payTermValue),
    payTermUnit: p.payTermUnit ?? "",
    discountType: p.discountType,
    discountValue:
      p.discountType === "fixed"
        ? plain(p.discountValue)
        : p.discountType === "percent"
          ? formatPercentBp(p.discountValue)
          : "",
    // A tax taken out of use since has to be chosen again.
    taxRateId: options.taxRates.some((x) => x.id === p.taxRateId) ? p.taxRateId! : "",
    shippingAmount: p.shippingAmount ? plain(p.shippingAmount) : "",
    shippingNote: p.shippingNote ?? "",
    roundOff: p.roundOff ? plain(p.roundOff) : "",
    note: p.note ?? "",
    paymentAmount: "",
    paymentMethod: "cash",
    lines: p.lines.flatMap((l) => {
      const product = products[l.productId];
      return product
        ? [
            {
              product,
              unitId: l.unitId,
              quantity: String(l.enteredQuantity),
              unitCost: plain(l.unitCost),
              lotNumber: l.lotNumber ?? "",
              expiry: l.expiryDate ? formatDisplayDate(l.expiryDate) : "",
              noExpiry: l.noExpiry,
            },
          ]
        : [];
    }),
  };
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <Back to={p} />
      <h1 className="text-2xl font-semibold text-navy">
        {t("purchases.editTitle")}: {p.referenceNo}
      </h1>
      <PurchaseForm
        mode="edit"
        id={p.id}
        expectedUpdatedAt={p.updatedAt}
        branches={options.branches}
        suppliers={suppliers}
        taxRates={options.taxRates}
        canPay={canPaySuppliers(ctx)}
        initial={initial}
      />
    </div>
  );
}

export function StatusBadge({ status }: { status: Purchase["status"] }) {
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap ${status === "received" ? "bg-emerald-50 text-emerald-800" : "bg-amber-100 text-amber-900"}`}
    >
      {t(status === "received" ? "purchases.status.received" : "purchases.status.ordered")}
    </span>
  );
}

const PAYMENT_TONE: Record<PaymentStatus, string> = {
  none: "bg-slate-100 text-slate-700",
  paid: "bg-emerald-50 text-emerald-800",
  due: "bg-amber-100 text-amber-900",
  partial: "bg-sky-100 text-sky-900",
  overdue: "bg-red-100 text-red-900",
  partial_overdue: "bg-red-100 text-red-900",
};

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  if (status === "none") return <span className="text-muted">—</span>;
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap ${PAYMENT_TONE[status]}`}
    >
      {t(`payments.status.${status}`)}
    </span>
  );
}

/** Purchase details; printed, it is the purchase invoice (D01 §5.5). */
export async function ViewPurchasePage(props: { id: string; saved?: string }) {
  const ctx = await requireStaff();
  if (!canViewPurchases(ctx)) return <Forbidden />;
  const p = await loadPurchase(ctx, props.id);
  const pay = await purchasePayments(ctx, p.id);
  const returns = p.status === "received" ? await returnsOfPurchase(ctx, p.id) : [];
  const mayPay = canPaySuppliers(ctx) && p.status === "received";
  const mayReturn = canReturnPurchases(ctx) && p.status === "received";
  // D54: stickers for what was received, one row per line with its batch.
  const labelsHref =
    p.status === "received" && canViewProducts(ctx)
      ? `/products/labels?${labelRequestQuery({
          items: p.lines.flatMap((l) =>
            l.batchId ? [{ id: l.productId, quantity: l.quantity, batchId: l.batchId }] : [],
          ),
          layout: DEFAULT_LABEL_LAYOUT,
          fields: [...DEFAULT_LABEL_FIELDS],
          start: 1,
        })}`
      : null;
  const mayChange = canManagePurchases(ctx) && p.status === "ordered";
  const notices: Record<string, MessageKey> = {
    created: "purchases.created",
    createdReceived: "purchases.createdReceived",
    updated: "purchases.saved",
    received: "purchases.received",
  };
  const noticeKey = props.saved ? notices[props.saved] : undefined;
  const facts: [MessageKey, React.ReactNode][] = [
    [
      "purchases.view.supplier",
      <>
        {p.supplierName}
        <span className="block text-xs text-muted">
          {[p.supplierCode, p.supplierMobile, p.supplierAddress].filter(Boolean).join(" · ")}
        </span>
      </>,
    ],
    ["purchases.view.location", p.branchName],
    ["purchases.col.date", formatDisplayDate(p.purchaseDate)],
    ["purchases.col.status", <StatusBadge key="s" status={p.status} />],
    ["purchases.view.payTerm", payTermText(p.payTermValue, p.payTermUnit)],
    ["payments.dueDate", p.dueDate ? formatDisplayDate(p.dueDate) : null],
    [
      "purchases.col.paymentStatus",
      p.status === "received" ? <PaymentStatusBadge key="ps" status={pay.paymentStatus} /> : null,
    ],
    ["purchases.view.addedBy", p.addedBy],
    [
      "purchases.view.receivedOn",
      p.receivedAt ? formatDisplayDateTime(new Date(p.receivedAt)) : null,
    ],
    ["purchases.view.note", p.note],
  ];
  const th = "px-2 py-2.5 font-semibold sm:px-3";
  const td = "px-2 py-2.5 align-top sm:px-3";
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <Back />
      {noticeKey && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 print:hidden"
        >
          {t(noticeKey)}
        </p>
      )}
      {/* Printed heading: whose invoice this is. */}
      <div className="hidden print:block">
        <p className="text-xl font-semibold">{ctx.organization.name}</p>
        <p className="text-sm">{t("purchases.view.invoice")}</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-navy">
          <span className="sr-only">{t("purchases.viewTitle")}: </span>
          {p.referenceNo}
        </h1>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <PrintButton />
          {labelsHref && (
            <Link
              href={labelsHref}
              className="flex h-10 items-center gap-1.5 rounded-md border border-line bg-white px-4 text-sm font-semibold hover:bg-slate-50"
            >
              <Barcode aria-hidden className="size-4" />
              {t("purchases.view.printLabels")}
            </Link>
          )}
          {mayReturn && (
            <Link
              href={`/purchase-returns/new?purchase=${p.id}`}
              className="flex h-10 items-center gap-1.5 rounded-md border border-line bg-white px-4 text-sm font-semibold hover:bg-slate-50"
            >
              <Undo2 aria-hidden className="size-4" />
              {t("returns.return")}
            </Link>
          )}
          {mayChange && (
            <Link
              href={`/purchases/${p.id}/edit`}
              className="h-10 rounded-md bg-blue-700 px-4 text-sm leading-10 font-semibold text-white hover:bg-blue-800"
            >
              {t("common.edit")}
            </Link>
          )}
          {mayChange && (
            <ReceiveButton id={p.id} reference={p.referenceNo} updatedAt={p.updatedAt} />
          )}
          {mayChange && (
            <DeleteButton
              id={p.id}
              name={p.referenceNo}
              endpoint={`/api/v1/purchases/${p.id}`}
              confirmText={t("purchases.deleteConfirm", { reference: p.referenceNo })}
              afterHref="/purchases?deleted=1"
            />
          )}
        </div>
      </div>
      <section className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6 print:border-0 print:p-0 print:shadow-none">
        <h2 className="sr-only">{t("purchases.section.details")}</h2>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 print:grid-cols-2">
          {facts.map(([k, val]) => (
            <div key={k} className="min-w-0">
              <dt className="text-xs font-semibold tracking-wide text-muted uppercase">{t(k)}</dt>
              <dd className="mt-0.5 text-sm break-words whitespace-pre-line text-ink">
                {val || "—"}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <section
        aria-labelledby="purchase-lines"
        className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6 print:border-0 print:p-0 print:shadow-none"
      >
        <h2 id="purchase-lines" className="text-lg font-semibold text-navy">
          {t("purchases.view.lines")}
        </h2>
        <table id="purchase-lines-table" className="mt-3 w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-line text-left">
              <th scope="col" className={`${th} hidden w-8 sm:table-cell print:table-cell`}>
                {t("purchases.view.col.no")}
              </th>
              <th scope="col" className={th}>
                {t("purchases.view.col.product")}
              </th>
              <th scope="col" className={`${th} hidden md:table-cell print:table-cell`}>
                {t("purchases.view.col.lot")}
              </th>
              <th scope="col" className={`${th} hidden md:table-cell print:table-cell`}>
                {t("purchases.view.col.expiry")}
              </th>
              <th scope="col" className={`${th} text-right`}>
                {t("purchases.view.col.quantity")}
              </th>
              <th scope="col" className={`${th} hidden text-right sm:table-cell print:table-cell`}>
                {t("purchases.view.col.unitCost")}
              </th>
              <th scope="col" className={`${th} text-right`}>
                {t("purchases.view.col.lineTotal")}
              </th>
            </tr>
          </thead>
          <tbody>
            {p.lines.map((l) => {
              const expiry = l.noExpiry
                ? t("stock.noExpiry")
                : l.expiryDate
                  ? formatDisplayDate(l.expiryDate)
                  : t("purchases.view.expiryPending");
              return (
                <tr key={l.id} className="border-b border-line/70">
                  <td className={`${td} hidden tabular-nums sm:table-cell print:table-cell`}>
                    {l.lineNo}
                  </td>
                  <td data-col="product" className={td}>
                    <span className="font-medium">{l.productName}</span>
                    <span className="block text-xs text-muted tabular-nums">{l.sku}</span>
                    {/* Folded under the product where the columns are hidden. */}
                    <span className="block text-xs text-muted md:hidden print:hidden">
                      {l.lotNumber ?? t("stock.noLot")} · {expiry}
                    </span>
                    <span className="block text-xs text-muted tabular-nums sm:hidden print:hidden">
                      {formatTaka(l.unitCost)} / {l.unitShortName}
                    </span>
                  </td>
                  <td data-col="lot" className={`${td} hidden md:table-cell print:table-cell`}>
                    {l.lotNumber ?? t("stock.noLot")}
                  </td>
                  <td
                    data-col="expiry"
                    className={`${td} hidden tabular-nums md:table-cell print:table-cell`}
                  >
                    {expiry}
                  </td>
                  <td data-col="quantity" className={`${td} text-right tabular-nums`}>
                    {l.enteredQuantity} {l.unitShortName}
                    {l.packQuantity > 1 && (
                      <span className="block text-xs text-muted">
                        {t("purchases.lines.stockUnits", {
                          quantity: String(l.quantity),
                          unit: l.stockUnitShortName,
                        })}
                      </span>
                    )}
                  </td>
                  <td
                    data-col="unitCost"
                    className={`${td} hidden text-right tabular-nums sm:table-cell print:table-cell`}
                  >
                    {formatTaka(l.unitCost)}
                  </td>
                  <td data-col="lineTotal" className={`${td} text-right tabular-nums`}>
                    {formatTaka(l.lineTotal)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <dl
          id="purchase-totals"
          className="mt-4 ml-auto grid w-full max-w-xs grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm tabular-nums"
        >
          <dt className="text-muted">{t("purchases.subtotal")}</dt>
          <dd data-total="subtotal" className="text-right">
            {formatTaka(p.subtotal)}
          </dd>
          <dt className="text-muted">
            {p.discountType === "percent"
              ? t("purchases.view.discountPercent", { percent: formatPercentBp(p.discountValue) })
              : t("purchases.discount")}
          </dt>
          <dd data-total="discount" className="text-right">
            {formatTaka(p.discountAmount)}
          </dd>
          {chargeRows(p).map(([key, name, value]) => (
            <div key={key} className="contents">
              <dt className="text-muted">{name}</dt>
              <dd data-total={key} className="text-right">
                {value}
              </dd>
            </div>
          ))}
          <dt className="border-t border-line pt-1.5 text-base font-semibold text-navy">
            {t("purchases.total")}
          </dt>
          <dd
            data-total="total"
            className="border-t border-line pt-1.5 text-right text-base font-semibold text-navy"
          >
            {formatTaka(p.total)}
          </dd>
          {p.status === "received" && (
            <>
              <dt className="text-muted">{t("payments.paid")}</dt>
              <dd data-total="paid" className="text-right">
                {formatTaka(pay.paid)}
              </dd>
              <dt className="font-semibold">{t("payments.due")}</dt>
              <dd data-total="due" className="text-right font-semibold">
                {formatTaka(pay.due)}
              </dd>
            </>
          )}
        </dl>
      </section>
      <section
        aria-labelledby="purchase-payments"
        className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6 print:border-0 print:p-0 print:shadow-none"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="purchase-payments" className="text-lg font-semibold text-navy">
            {t("payments.title")}
          </h2>
          {mayPay && pay.due > 0 && (
            <div className="print:hidden">
              <PaymentDialog
                endpoint={`/api/v1/purchases/${p.id}/payments`}
                name={p.referenceNo}
                kind="purchase"
                due={pay.due}
                drawer={ctx.permissions.has("pos.sell")}
                today={formatDisplayDate(businessDate(new Date()))}
              />
            </div>
          )}
        </div>
        {pay.payments.length === 0 ? (
          <p className="mt-3 text-sm text-muted">
            {t(p.status === "received" ? "payments.none" : "payments.notReceived")}
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table id="purchase-payments-table" className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-line text-left">
                  <th scope="col" className={th}>
                    {t("payments.col.paidOn")}
                  </th>
                  <th scope="col" className={th}>
                    {t("payments.col.method")}
                  </th>
                  <th scope="col" className={`${th} hidden md:table-cell print:table-cell`}>
                    {t("payments.col.reference")}
                  </th>
                  <th scope="col" className={`${th} hidden md:table-cell print:table-cell`}>
                    {t("payments.col.note")}
                  </th>
                  <th scope="col" className={`${th} hidden lg:table-cell print:hidden`}>
                    {t("payments.col.addedBy")}
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    {t("payments.col.amount")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {pay.payments.map((r) => (
                  <tr key={r.id} className="border-b border-line/70">
                    <td className={`${td} tabular-nums whitespace-nowrap`}>
                      {formatDisplayDate(r.paidOn)}
                    </td>
                    <td className={td}>
                      {t(`payments.method.${r.method}`)}
                      {(r.reversesId || r.reversed) && (
                        <span className="mt-0.5 block w-fit rounded bg-slate-200 px-1.5 py-0.5 text-xs font-semibold text-slate-700 sm:mt-0 sm:ml-2 sm:inline">
                          {t(r.reversesId ? "payments.reversal" : "payments.reversed")}
                        </span>
                      )}
                      <span className="block text-xs break-words text-muted md:hidden print:hidden">
                        {[r.reference, r.note].filter(Boolean).join(" · ")}
                      </span>
                    </td>
                    <td className={`${td} hidden break-words md:table-cell print:table-cell`}>
                      {r.reference}
                    </td>
                    <td className={`${td} hidden break-words md:table-cell print:table-cell`}>
                      {r.note}
                    </td>
                    <td className={`${td} hidden lg:table-cell print:hidden`}>{r.addedBy}</td>
                    <td
                      data-col="amount"
                      className={`${td} text-right tabular-nums whitespace-nowrap`}
                    >
                      <span data-amount>{formatTaka(r.amount)}</span>
                      {/* A return's adjustment is undone on the return, which owns it. */}
                      {mayPay && !r.reversesId && !r.reversed && r.method !== "return_credit" && (
                        <span className="mt-1.5 block print:hidden">
                          <ReversePaymentButton
                            id={r.id}
                            amount={r.amount}
                            paidOn={formatDisplayDate(r.paidOn)}
                          />
                        </span>
                      )}
                      {r.method === "return_credit" && !r.reversesId && !r.reversed && (
                        <span className="mt-1 block text-xs font-normal whitespace-normal text-muted print:hidden">
                          {t("returns.viaReturn")}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {p.status === "received" && (
        <section
          aria-labelledby="purchase-returns"
          className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6 print:hidden"
        >
          <h2 id="purchase-returns" className="text-lg font-semibold text-navy">
            {t("returns.onPurchase")}
          </h2>
          {returns.length === 0 ? (
            <p className="mt-3 text-sm text-muted">{t("returns.onPurchaseNone")}</p>
          ) : (
            <table id="purchase-returns-table" className="mt-3 w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-line text-left">
                  <th scope="col" className={th}>
                    {t("purchases.col.reference")}
                  </th>
                  <th scope="col" className={`${th} hidden sm:table-cell`}>
                    {t("purchases.col.date")}
                  </th>
                  <th scope="col" className={th}>
                    {t("purchases.col.paymentStatus")}
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    {t("purchases.col.total")}
                  </th>
                  <th scope="col" className={`${th} hidden text-right sm:table-cell`}>
                    {t("returns.due")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {returns.map((r) => (
                  <tr key={r.id} className="border-b border-line/70">
                    <td className={td}>
                      <Link
                        href={`/purchase-returns/${r.id}`}
                        className="font-medium text-blue-700 hover:underline"
                      >
                        {r.referenceNo}
                      </Link>
                      <span className="block text-xs text-muted tabular-nums sm:hidden">
                        {formatDisplayDate(r.returnDate)}
                      </span>
                    </td>
                    <td className={`${td} hidden tabular-nums sm:table-cell`}>
                      {formatDisplayDate(r.returnDate)}
                    </td>
                    <td className={td}>
                      <ReturnStatusBadge status={r.paymentStatus} />
                    </td>
                    <td className={`${td} text-right tabular-nums`}>{formatTaka(r.total)}</td>
                    <td className={`${td} hidden text-right tabular-nums sm:table-cell`}>
                      {formatTaka(r.due)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
      <p className="hidden text-center text-xs print:block">{t("app.attribution")}</p>
    </div>
  );
}
