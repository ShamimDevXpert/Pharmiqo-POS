import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { PaymentDialog, ReversePaymentButton } from "@/components/purchases/payment-dialog";
import { ReturnForm } from "@/components/purchases/return-form";
import { PrintButton } from "@/components/ui/print-button";
import { businessDate, formatDisplayDate } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import type { ReturnPaymentStatus } from "@/lib/purchase-returns";
import { requireStaff } from "@/server/auth/page-guard";
import { DomainError } from "@/server/domain/errors";
import {
  canReturnPurchases,
  getReturn,
  purchasesToReturn,
  returnable,
  type Returnable,
} from "@/server/domain/purchase-returns";
import { canViewPurchases, purchaseFilterOptions } from "@/server/domain/purchases";
import { canPaySuppliers } from "@/server/domain/supplier-payments";

const UUID = /^[0-9a-f-]{36}$/i;
const card =
  "rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6 print:border-0 print:p-0 print:shadow-none";
const note = "rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900";

const TONE: Record<ReturnPaymentStatus, string> = {
  paid: "bg-emerald-50 text-emerald-800",
  partial: "bg-sky-100 text-sky-900",
  due: "bg-amber-100 text-amber-900",
};

/** Refund status of a return: what the supplier still owes for it. */
export function ReturnStatusBadge({ status }: { status: ReturnPaymentStatus }) {
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap ${TONE[status]}`}
    >
      {t(`returns.status.${status}`)}
    </span>
  );
}

function Back({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="inline-flex w-fit items-center gap-1 text-sm text-blue-700 hover:underline print:hidden"
    >
      <ArrowLeft aria-hidden className="size-4" />
      {label}
    </Link>
  );
}

/**
 * D01 §5.6 "Add purchase return": choose the supplier, then one of their received purchases,
 * then the quantities. The two choices are plain links and a GET form.
 */
export async function NewReturnPage(props: { supplier?: string; purchase?: string }) {
  const ctx = await requireStaff();
  if (!canReturnPurchases(ctx) || !canViewPurchases(ctx)) return <Forbidden />;

  let chosen: Returnable | null = null;
  let problem: string | null = null;
  if (props.purchase) {
    if (!UUID.test(props.purchase)) notFound();
    try {
      chosen = await returnable(ctx, props.purchase);
    } catch (err) {
      if (!(err instanceof DomainError)) throw err;
      if (err.status === 404) notFound();
      problem = err.message;
    }
  }
  const title = <h1 className="text-2xl font-semibold text-navy">{t("returns.addTitle")}</h1>;

  if (chosen) {
    const nothing = chosen.lines.every((l) => l.returnable === 0);
    return (
      <div className="mx-auto flex max-w-5xl flex-col gap-4">
        <Back
          href={`/purchase-returns/new?supplier=${chosen.supplierId}`}
          label={t("returns.otherPurchase")}
        />
        {title}
        <section className={card}>
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
            {(
              [
                ["returns.col.parent", chosen.referenceNo],
                ["purchases.view.supplier", chosen.supplierName],
                ["purchases.view.location", chosen.branchName],
                ["returns.purchaseDate", formatDisplayDate(chosen.purchaseDate)],
              ] as [MessageKey, string][]
            ).map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className="text-xs font-semibold tracking-wide text-muted uppercase">{t(k)}</dt>
                <dd className="mt-0.5 text-sm break-words text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        </section>
        {nothing ? (
          <p className={note}>{t("returns.nothingLeft")}</p>
        ) : (
          <ReturnForm
            purchaseId={chosen.purchaseId}
            purchaseReference={chosen.referenceNo}
            today={formatDisplayDate(businessDate(new Date()))}
            lines={chosen.lines.map((l) => ({
              purchaseLineId: l.purchaseLineId,
              lineNo: l.lineNo,
              productName: l.productName,
              sku: l.sku,
              unitShortName: l.unitShortName,
              lotNumber: l.lotNumber,
              expiryDate: l.expiryDate,
              quantity: l.quantity,
              returned: l.returned,
              inStock: l.inStock,
              returnable: l.returnable,
              net: l.net,
            }))}
          />
        )}
      </div>
    );
  }

  const { suppliers } = await purchaseFilterOptions(ctx);
  const supplierId =
    props.supplier && suppliers.some((s) => s.id === props.supplier) ? props.supplier : "";
  const purchases = supplierId ? await purchasesToReturn(ctx, supplierId) : [];
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <Back href="/purchase-returns" label={t("returns.title")} />
      {title}
      {problem && (
        <p role="alert" className={note}>
          {problem}
        </p>
      )}
      <section className={card}>
        <form action="/purchase-returns/new" className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-64">
            <label htmlFor="nr-supplier" className="mb-1 block text-sm font-semibold">
              {t("purchases.filter.supplier")}
            </label>
            <select
              id="nr-supplier"
              name="supplier"
              defaultValue={supplierId}
              required
              className="h-10 w-full rounded-md border border-line bg-white px-3 text-sm"
            >
              <option value="">{t("returns.chooseSupplier")}</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            className="h-10 rounded-md bg-navy px-4 text-sm font-semibold text-white"
          >
            {t("returns.showPurchases")}
          </button>
        </form>
      </section>
      {supplierId && (
        <section aria-labelledby="nr-purchases" className={card}>
          <h2 id="nr-purchases" className="text-lg font-semibold text-navy">
            {t("returns.choosePurchase")}
          </h2>
          {purchases.length === 0 ? (
            <p className="mt-3 text-sm text-muted">{t("returns.noPurchases")}</p>
          ) : (
            <table id="return-purchases-table" className="mt-3 w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-line text-left">
                  <th scope="col" className="px-2 py-2.5 font-semibold sm:px-3">
                    {t("purchases.col.reference")}
                  </th>
                  <th scope="col" className="px-2 py-2.5 font-semibold sm:px-3">
                    {t("purchases.col.date")}
                  </th>
                  <th scope="col" className="hidden px-3 py-2.5 font-semibold sm:table-cell">
                    {t("purchases.col.location")}
                  </th>
                  <th scope="col" className="px-2 py-2.5 text-right font-semibold sm:px-3">
                    {t("purchases.col.total")}
                  </th>
                  <th scope="col" className="px-2 py-2.5 sm:px-3">
                    <span className="sr-only">{t("common.actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {purchases.map((p) => (
                  <tr key={p.id} className="border-b border-line/70">
                    <td className="px-2 py-2.5 font-medium sm:px-3">{p.referenceNo}</td>
                    <td className="px-2 py-2.5 tabular-nums sm:px-3">
                      {formatDisplayDate(p.purchaseDate)}
                    </td>
                    <td className="hidden px-3 py-2.5 sm:table-cell">{p.branchName}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums sm:px-3">
                      {formatTaka(p.total)}
                    </td>
                    <td className="px-2 py-2 text-right sm:px-3">
                      <Link
                        href={`/purchase-returns/new?purchase=${p.id}`}
                        aria-label={`${t("returns.return")}: ${p.referenceNo}`}
                        className="inline-block h-8 rounded-md bg-blue-700 px-2.5 text-xs leading-8 font-semibold text-white hover:bg-blue-800"
                      >
                        {t("returns.return")}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
}

/** A posted return; printed, it is the return note that goes back with the goods. */
export async function ViewReturnPage(props: { id: string; saved?: string }) {
  const ctx = await requireStaff();
  if (!canViewPurchases(ctx)) return <Forbidden />;
  if (!UUID.test(props.id)) notFound();
  const r = await getReturn(ctx, props.id).catch((err: unknown) => {
    if (err instanceof DomainError && err.status === 404) notFound();
    throw err;
  });
  const mayPay = canPaySuppliers(ctx);
  const today = formatDisplayDate(businessDate(new Date()));
  const adjustable = Math.min(r.due, r.purchaseDue);
  const facts: [MessageKey, React.ReactNode][] = [
    [
      "purchases.view.supplier",
      <>
        {r.supplierName}
        <span className="block text-xs text-muted">
          {[r.supplierCode, r.supplierMobile, r.supplierAddress].filter(Boolean).join(" · ")}
        </span>
      </>,
    ],
    ["purchases.view.location", r.branchName],
    ["returns.field.date", formatDisplayDate(r.returnDate)],
    [
      "returns.col.parent",
      <Link key="p" href={`/purchases/${r.purchaseId}`} className="text-blue-700 hover:underline">
        {r.purchaseReferenceNo}
      </Link>,
    ],
    ["purchases.col.paymentStatus", <ReturnStatusBadge key="s" status={r.paymentStatus} />],
    ["purchases.view.addedBy", r.addedBy],
    ["purchases.view.note", r.note],
  ];
  const th = "px-2 py-2.5 font-semibold sm:px-3";
  const td = "px-2 py-2.5 align-top sm:px-3";
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <Back href="/purchase-returns" label={t("returns.title")} />
      {props.saved === "created" && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 print:hidden"
        >
          {t("returns.created")}
        </p>
      )}
      <div className="hidden print:block">
        <p className="text-xl font-semibold">{ctx.organization.name}</p>
        <p className="text-sm">{t("returns.printTitle")}</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-navy">
          <span className="sr-only">{t("returns.viewTitle")}: </span>
          {r.referenceNo}
        </h1>
        <div className="print:hidden">
          <PrintButton />
        </div>
      </div>
      <section className={card}>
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
      <section aria-labelledby="return-lines" className={card}>
        <h2 id="return-lines" className="text-lg font-semibold text-navy">
          {t("returns.view.lines")}
        </h2>
        <table id="return-view-lines" className="mt-3 w-full border-collapse text-sm">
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
              <th scope="col" className={`${th} text-right`}>
                {t("returns.col.amount")}
              </th>
            </tr>
          </thead>
          <tbody>
            {r.lines.map((l) => {
              const expiry = l.expiryDate ? formatDisplayDate(l.expiryDate) : t("stock.noExpiry");
              return (
                <tr key={l.id} className="border-b border-line/70">
                  <td className={`${td} hidden tabular-nums sm:table-cell print:table-cell`}>
                    {l.lineNo}
                  </td>
                  <td data-col="product" className={td}>
                    <span className="font-medium">{l.productName}</span>
                    <span className="block text-xs text-muted tabular-nums">{l.sku}</span>
                    <span className="block text-xs text-muted md:hidden print:hidden">
                      {l.lotNumber ?? t("stock.noLot")} · {expiry}
                    </span>
                  </td>
                  <td className={`${td} hidden md:table-cell print:table-cell`}>
                    {l.lotNumber ?? t("stock.noLot")}
                  </td>
                  <td className={`${td} hidden tabular-nums md:table-cell print:table-cell`}>
                    {expiry}
                  </td>
                  <td data-col="quantity" className={`${td} text-right tabular-nums`}>
                    {l.quantity} {l.unitShortName}
                  </td>
                  <td data-col="amount" className={`${td} text-right tabular-nums`}>
                    {formatTaka(l.amount)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <dl
          id="return-totals"
          className="mt-4 ml-auto grid w-full max-w-xs grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm tabular-nums"
        >
          <dt className="text-base font-semibold text-navy">{t("returns.total")}</dt>
          <dd data-total="total" className="text-right text-base font-semibold text-navy">
            {formatTaka(r.total)}
          </dd>
          <dt className="text-muted">{t("returns.settled")}</dt>
          <dd data-total="settled" className="text-right">
            {formatTaka(r.settled)}
          </dd>
          <dt className="font-semibold">{t("returns.due")}</dt>
          <dd data-total="due" className="text-right font-semibold">
            {formatTaka(r.due)}
          </dd>
        </dl>
      </section>
      <section aria-labelledby="return-settlements" className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="return-settlements" className="text-lg font-semibold text-navy">
            {t("returns.settlements")}
          </h2>
          {mayPay && r.due > 0 && (
            <div className="flex flex-wrap gap-2 print:hidden">
              <PaymentDialog
                endpoint={`/api/v1/purchase-returns/${r.id}/settlements`}
                name={r.referenceNo}
                kind="refund"
                due={r.due}
                today={today}
              />
              {adjustable > 0 && (
                <PaymentDialog
                  endpoint={`/api/v1/purchase-returns/${r.id}/settlements`}
                  name={r.referenceNo}
                  kind="adjustment"
                  due={adjustable}
                  today={today}
                />
              )}
            </div>
          )}
        </div>
        {r.due > 0 && (
          <p className="mt-2 text-sm text-muted print:hidden">
            {t(r.purchaseDue > 0 ? "returns.settleHintBoth" : "returns.settleHintRefund", {
              purchase: r.purchaseReferenceNo,
              due: formatTaka(r.purchaseDue),
            })}
          </p>
        )}
        {r.settlements.length === 0 ? (
          <p className="mt-3 text-sm text-muted">{t("returns.noSettlements")}</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table id="return-settlements-table" className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-line text-left">
                  <th scope="col" className={`${th} hidden sm:table-cell print:table-cell`}>
                    {t("payments.col.paidOn")}
                  </th>
                  <th scope="col" className={th}>
                    {t("returns.col.how")}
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
                {r.settlements.map((s) => (
                  <tr key={s.id} className="border-b border-line/70">
                    <td
                      className={`${td} hidden tabular-nums whitespace-nowrap sm:table-cell print:table-cell`}
                    >
                      {formatDisplayDate(s.paidOn)}
                    </td>
                    <td className={td}>
                      {/* Folded in where the date column is hidden. */}
                      <span className="block text-xs text-muted tabular-nums sm:hidden print:hidden">
                        {formatDisplayDate(s.paidOn)}
                      </span>
                      {s.method === "return_credit"
                        ? t("returns.how.adjustment")
                        : t("returns.how.refund", { method: t(`payments.method.${s.method}`) })}
                      {(s.reversesId || s.reversed) && (
                        <span className="mt-0.5 block w-fit rounded bg-slate-200 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                          {t(s.reversesId ? "payments.reversal" : "payments.reversed")}
                        </span>
                      )}
                      <span className="block text-xs break-words text-muted md:hidden print:hidden">
                        {[s.reference, s.note].filter(Boolean).join(" · ")}
                      </span>
                    </td>
                    <td className={`${td} hidden break-words md:table-cell print:table-cell`}>
                      {s.reference}
                    </td>
                    <td className={`${td} hidden break-words md:table-cell print:table-cell`}>
                      {s.note}
                    </td>
                    <td className={`${td} hidden lg:table-cell print:hidden`}>{s.addedBy}</td>
                    <td
                      data-col="amount"
                      className={`${td} text-right tabular-nums whitespace-nowrap`}
                    >
                      <span data-amount>{formatTaka(s.amount)}</span>
                      {mayPay && !s.reversesId && !s.reversed && (
                        <span className="mt-1.5 block print:hidden">
                          <ReversePaymentButton
                            id={s.id}
                            amount={s.amount}
                            paidOn={formatDisplayDate(s.paidOn)}
                            endpoint={`/api/v1/purchase-return-settlements/${s.id}/reverse`}
                            whatKey={
                              s.method === "return_credit"
                                ? "returns.reverseWhatAdjustment"
                                : "returns.reverseWhatRefund"
                            }
                            titleKey="returns.reverseTitle"
                            confirmKey="returns.reverseConfirm"
                          />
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
      <p className="hidden text-center text-xs print:block">{t("app.attribution")}</p>
    </div>
  );
}
