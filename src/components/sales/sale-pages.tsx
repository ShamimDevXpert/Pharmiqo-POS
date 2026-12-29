import { CustomerPaymentDialog } from "@/components/sales/customer-payment-dialog";
import { canReceivePayments } from "@/server/domain/customer-payments";
import { canReturnSales } from "@/server/domain/sale-returns";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { chargeRows } from "@/components/sales/charge-rows";
import { Receipt } from "@/components/sales/receipt";
import { ReceiptAutoPrint } from "@/components/sales/receipt-print";
import { PrintButton } from "@/components/ui/print-button";
import { formatDisplayDate, formatDisplayDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { formatPercentBp } from "@/lib/percent";
import type { Paper } from "@/lib/receipt-layout";
import { requireStaff } from "@/server/auth/page-guard";
import { DomainError } from "@/server/domain/errors";
import {
  canSeeSales,
  getSale,
  registerPayments,
  registerSales,
  type SaleView,
} from "@/server/domain/sales";
import { receiptSetup } from "@/server/domain/receipt-setup";
import { idOr404 } from "@/server/http/ids";

const card =
  "rounded-xl border border-line border-t-4 border-t-brand-blue bg-white p-4 shadow-sm sm:p-5 print:border-0 print:shadow-none";
const badge = "rounded px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap";
const th = "px-2 py-2 text-left font-semibold";
const td = "px-2 py-2 align-top";

type Discounted = { discountType: "none" | "fixed" | "percent"; discountValue: number };
const percentOf = (d: Discounted) =>
  d.discountType === "percent" ? ` (${formatPercentBp(d.discountValue)}%)` : "";

export function SaleStatusBadge({ paid, due }: { paid: number; due: number }) {
  const status = due === 0 ? "paid" : paid === 0 ? "due" : "partial";
  const tone =
    status === "paid"
      ? "bg-emerald-50 text-emerald-800"
      : status === "due"
        ? "bg-red-50 text-red-800"
        : "bg-amber-50 text-amber-900";
  return <span className={`${badge} ${tone}`}>{t(`sales.status.${status}`)}</span>;
}

function Lots({ line }: { line: SaleView["lines"][number] }) {
  return (
    <ul className="space-y-0.5">
      {line.lots.map((lot) => (
        <li key={lot.batchId}>
          {t("sales.lot", {
            quantity: String(lot.quantity),
            lot: lot.lotNumber ?? t("sales.lot.noNumber"),
          })}
          {", "}
          {lot.expiryDate
            ? t("sales.lot.expiry", { date: formatDisplayDate(lot.expiryDate) })
            : t("sales.lot.noExpiry")}
        </li>
      ))}
      {line.lotReason ? (
        <li className="text-muted" data-sale-line="lot-reason">
          {t("sales.lot.chosen", { reason: line.lotReason })}
        </li>
      ) : null}
    </ul>
  );
}

function SaleNotFound() {
  return (
    <section className="mx-auto mt-16 max-w-md rounded-xl border border-line bg-white p-8 text-center">
      <h1 className="text-lg font-semibold text-navy">{t("sales.notFound")}</h1>
    </section>
  );
}

const toolLink =
  "flex h-9 items-center rounded-md border border-line bg-white px-3 text-sm font-semibold text-blue-700 hover:bg-slate-50";

/**
 * The receipt of a sale (D73), on 80 mm or A4. Reading it again changes nothing, so a reprint
 * can never make a second sale. With `autoprint` the print dialog opens once it has loaded (D75).
 */
export async function SaleReceiptPage(props: {
  id: string;
  /** Left out: the paper of the location's default printer. */
  paper: Paper | null;
  autoprint: boolean;
}) {
  const ctx = await requireStaff();
  if (!canSeeSales(ctx)) return <Forbidden />;
  let s: SaleView;
  try {
    s = await getSale(ctx, idOr404(props.id, t("sales.notFound")));
  } catch (err) {
    if (err instanceof DomainError && err.status === 404) return <SaleNotFound />;
    throw err;
  }
  const setup = await receiptSetup(ctx.organization.id, s.branchId);
  const chosen = props.paper ?? setup.printer?.paper ?? "80mm";
  const thermal = chosen === "80mm";
  const paperLink = (paper: Paper) => `/sales/${s.id}/receipt?paper=${paper}`;
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      {/* In print only the receipt remains, on the paper it was laid out for. */}
      <style>{`
        @page { ${thermal ? "margin: 0;" : "size: A4; margin: 12mm;"} }
        @media print {
          html, body { background: #fff !important; }
          footer.app-footer { display: none !important; }
          .receipt-sheet { padding: 0 !important; background: #fff !important; border: 0 !important; box-shadow: none !important; overflow: visible !important; }
        }
      `}</style>
      <div className="flex flex-col gap-3 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold text-navy">
            {t("sales.receipt.title", { invoice: s.invoiceNo })}
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/sales/${s.id}`} className={toolLink}>
              {t("sales.receipt.back")}
            </Link>
            <PrintButton />
          </div>
        </div>
        <nav aria-label={t("sales.receipt.paper")} className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">{t("sales.receipt.paper")}</span>
          {(["80mm", "a4"] as const).map((paper) => (
            <Link
              key={paper}
              href={paperLink(paper)}
              aria-current={paper === chosen ? "page" : undefined}
              className={`h-9 rounded-md border px-3 text-sm leading-9 font-semibold ${
                paper === chosen
                  ? "border-navy bg-navy text-white"
                  : "border-line bg-white text-blue-700 hover:bg-slate-50"
              }`}
            >
              {paper === "80mm" ? t("sales.receipt.paper80") : t("sales.receipt.paperA4")}
            </Link>
          ))}
        </nav>
        <p className="text-sm text-muted">{t("sales.receipt.hint")}</p>
      </div>
      <div className="receipt-sheet flex justify-center overflow-x-auto rounded-xl border border-line bg-slate-100 p-4 print:block">
        <div
          className={
            thermal
              ? "shadow-md print:shadow-none"
              : "w-full max-w-[186mm] shadow-md print:shadow-none"
          }
        >
          <Receipt sale={s} paper={chosen} setup={setup} />
        </div>
      </div>
      {props.autoprint && <ReceiptAutoPrint />}
    </div>
  );
}

/** A posted sale, read-only: what was sold from which lots, the discounts and the payments. */
export async function ViewSalePage(props: { id: string }) {
  const ctx = await requireStaff();
  if (!canSeeSales(ctx)) return <Forbidden />;
  let s: SaleView;
  try {
    s = await getSale(ctx, idOr404(props.id, t("sales.notFound")));
  } catch (err) {
    if (err instanceof DomainError && err.status === 404) {
      return <SaleNotFound />;
    }
    throw err;
  }
  const facts: [MessageKey, React.ReactNode][] = [
    ["sales.col.time", formatDisplayDateTime(new Date(s.soldAt))],
    ["sales.field.location", s.branchName],
    ["sales.field.soldBy", s.soldByName],
    ["sales.col.customer", `${s.customerName} (${s.customerCode})`],
    ...(s.customerMobile
      ? ([["sales.field.mobile", s.customerMobile]] as [MessageKey, React.ReactNode][])
      : []),
    ...(s.agentName
      ? ([
          ["sales.field.agent", `${s.agentName} (${formatPercentBp(s.agentCommissionBp ?? 0)}%)`],
        ] as [MessageKey, React.ReactNode][])
      : []),
    ...(s.note ? ([["sales.field.note", s.note]] as [MessageKey, React.ReactNode][]) : []),
    ...(s.staffNote
      ? ([["sales.field.staffNote", s.staffNote]] as [MessageKey, React.ReactNode][])
      : []),
    ...(s.draftRef
      ? ([["sales.field.fromDraft", s.draftRef]] as [MessageKey, React.ReactNode][])
      : []),
  ];
  const totals: [string, string, string][] = [
    ["gross", t("sales.gross"), formatTaka(s.gross)],
    ...(s.lineDiscounts > 0
      ? ([["lineDiscounts", t("sales.lineDiscounts"), `- ${formatTaka(s.lineDiscounts)}`]] as [
          string,
          string,
          string,
        ][])
      : []),
    ["subtotal", t("sales.subtotal"), formatTaka(s.subtotal)],
    ...(s.discountAmount > 0
      ? ([
          [
            "discount",
            s.discountType === "percent"
              ? t("sales.discountPercent", { percent: formatPercentBp(s.discountValue) })
              : t("sales.discount"),
            `- ${formatTaka(s.discountAmount)}`,
          ],
        ] as [string, string, string][])
      : []),
    ...chargeRows(s),
    ["total", t("sales.total"), formatTaka(s.total)],
    ["paid", t("sales.paid"), formatTaka(s.paid)],
    ["due", t("sales.due"), formatTaka(s.due)],
    ...(s.cashTendered !== null
      ? ([
          ["cashTendered", t("sales.cashTendered"), formatTaka(s.cashTendered)],
          ["change", t("sales.change"), formatTaka(s.change)],
        ] as [string, string, string][])
      : []),
  ];
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h1 className="text-2xl font-semibold text-navy">
          {t("sales.title", { invoice: s.invoiceNo })} <SaleStatusBadge paid={s.paid} due={s.due} />
        </h1>
        <div className="flex flex-wrap items-center gap-3 print:hidden">
          <Link
            href={`/registers/${s.registerId}`}
            className="text-sm font-semibold text-blue-700 hover:underline"
          >
            {t("sales.registerLink")}
          </Link>
          <Link href={`/sales/${s.id}/receipt?paper=80mm`} className={toolLink}>
            {t("sales.receipt.print")}
          </Link>
          <Link href={`/sales/${s.id}/receipt?paper=a4`} className={toolLink}>
            {t("sales.receipt.printA4")}
          </Link>
          <PrintButton />
          {canReturnSales(ctx) && s.unitsReturned < s.unitsSold && (
            <Link href={`/sales/${s.id}/return`} className={toolLink} data-action="sell-return">
              {t("saleReturns.action")}
            </Link>
          )}
          {s.due > 0 && canReceivePayments(ctx) && (
            <CustomerPaymentDialog
              customer={{ id: s.customerId, name: s.customerName, due: 0, advance: 0 }}
              sale={{ id: s.id, invoiceNo: s.invoiceNo, due: s.due }}
            />
          )}
        </div>
      </div>
      <section className={card} aria-label={t("sales.title", { invoice: s.invoiceNo })}>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {facts.map(([key, value]) => (
            <div key={key}>
              <dt className="text-muted">{t(key)}</dt>
              <dd className="font-medium break-words">{value}</dd>
            </div>
          ))}
        </dl>
        <div
          className="mt-5 overflow-x-auto focus-visible:outline-2 focus-visible:outline-blue-700"
          role="group"
          aria-label={t("sales.lines")}
          tabIndex={0}
        >
          <table id="sale-lines" className="w-full min-w-[42rem] border-collapse text-sm">
            <caption className="mb-2 text-left text-base font-semibold text-navy">
              {t("sales.lines")}
            </caption>
            <thead>
              <tr className="border-b border-line bg-slate-50 text-navy">
                <th scope="col" className={th}>
                  #
                </th>
                <th scope="col" className={th}>
                  {t("sales.line.product")}
                </th>
                <th scope="col" className={th}>
                  {t("sales.line.quantity")}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {t("sales.line.price")}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {t("sales.line.discount")}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {t("sales.line.total")}
                </th>
                <th scope="col" className={th}>
                  {t("sales.line.lots")}
                </th>
              </tr>
            </thead>
            <tbody>
              {s.lines.map((l) => (
                <tr key={l.id} className="border-b border-line/70">
                  <td className={td}>{l.lineNo}</td>
                  <th scope="row" className={`${td} text-left font-medium`}>
                    {l.productName}
                  </th>
                  <td className={td}>
                    {l.enteredQuantity} {l.unitName}
                    {l.packQuantity > 1 && (
                      <span className="block text-xs text-muted">
                        {t("sales.line.units", { quantity: String(l.quantity) })}
                      </span>
                    )}
                  </td>
                  <td className={`${td} text-right tabular-nums`}>
                    {formatTaka(l.unitPrice)}
                    {l.packQuantity > 1 && (
                      <span className="block text-xs text-muted">
                        {t("sales.line.packPrice", {
                          price: formatTaka(l.unitPrice * l.packQuantity),
                          unit: l.unitName,
                        })}
                      </span>
                    )}
                    {l.unitPrice !== l.listPrice && (
                      <span className="block text-xs text-muted">
                        {t("sales.line.listPrice", { price: formatTaka(l.listPrice) })}
                      </span>
                    )}
                  </td>
                  <td className={`${td} text-right tabular-nums`}>
                    {l.discountAmount > 0 ? `${formatTaka(l.discountAmount)}${percentOf(l)}` : "—"}
                  </td>
                  <td className={`${td} text-right font-semibold tabular-nums`}>
                    {formatTaka(l.lineTotal)}
                  </td>
                  <td className={`${td} text-xs`}>
                    <Lots line={l} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-5 grid gap-6 md:grid-cols-2">
          <div>
            <h2 className="mb-2 text-base font-semibold text-navy">{t("sales.payments")}</h2>
            {s.payments.length === 0 ? (
              <p className="text-sm text-muted">{t("sales.payments.none")}</p>
            ) : (
              <table id="sale-payments" className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-line bg-slate-50 text-navy">
                    <th scope="col" className={th}>
                      {t("sales.payment.method")}
                    </th>
                    <th scope="col" className={th}>
                      {t("sales.payment.reference")}
                    </th>
                    <th scope="col" className={`${th} text-right`}>
                      {t("sales.payment.amount")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {s.payments.map((p) => (
                    <tr key={p.id} className="border-b border-line/70">
                      <th scope="row" className={`${td} text-left font-normal`}>
                        {p.method === "return_credit"
                          ? t("saleReturns.creditMethod")
                          : t(`payments.method.${p.method}`)}
                        {p.returnRef && (
                          <span className="block text-xs text-muted" data-payment="return">
                            {t("saleReturns.creditFrom", {
                              ref: p.returnRef,
                              date: formatDisplayDate(p.paidOn),
                            })}
                          </span>
                        )}
                        {p.receiptRef && (
                          <span className="block text-xs text-muted" data-payment="receipt">
                            {t(p.atSale ? "sales.payment.fromAdvance" : "sales.payment.later", {
                              ref: p.receiptRef,
                              date: formatDisplayDate(p.paidOn),
                            })}
                          </span>
                        )}
                      </th>
                      <td className={`${td} break-all`}>
                        {p.reference ?? "—"}
                        {p.note && (
                          <span className="block text-xs break-words text-muted">{p.note}</span>
                        )}
                      </td>
                      <td className={`${td} text-right font-semibold tabular-nums`}>
                        {formatTaka(p.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <table id="sale-totals" className="w-full border-collapse self-start text-sm">
            <caption className="mb-2 text-left text-base font-semibold text-navy">
              {t("sales.totals")}
            </caption>
            <tbody>
              {totals.map(([key, label, value]) => (
                <tr key={key} className="border-b border-line/70">
                  <th scope="row" className="py-2 pr-3 text-left font-normal text-muted">
                    {label}
                  </th>
                  <td
                    data-figure={key}
                    className={`py-2 text-right tabular-nums ${key === "total" || key === "due" ? "font-bold" : "font-semibold"}`}
                  >
                    {value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {s.returns.length > 0 && (
          <div className="mt-5">
            <div
              className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-blue-700"
              role="group"
              aria-label={t("saleReturns.section")}
              tabIndex={0}
            >
              <table id="sale-returns" className="w-full min-w-[32rem] border-collapse text-sm">
                <caption className="mb-2 text-left text-base font-semibold text-navy">
                  {t("saleReturns.section")}
                </caption>
                <thead>
                  <tr className="border-b border-line bg-slate-50 text-navy">
                    <th scope="col" className={th}>
                      {t("saleReturns.col.ref")}
                    </th>
                    <th scope="col" className={th}>
                      {t("saleReturns.col.date")}
                    </th>
                    <th scope="col" className={`${th} text-right`}>
                      {t("saleReturns.total")}
                    </th>
                    <th scope="col" className={`${th} text-right`}>
                      {t("saleReturns.credit")}
                    </th>
                    <th scope="col" className={`${th} text-right`}>
                      {t("saleReturns.refund")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {s.returns.map((r) => (
                    <tr key={r.id} className="border-b border-line/70">
                      <th scope="row" className={`${td} text-left font-normal`}>
                        <Link
                          href={`/sales/returns/${r.id}`}
                          className="text-blue-700 hover:underline"
                        >
                          {r.refNo}
                        </Link>
                      </th>
                      <td className={td}>{formatDisplayDate(r.businessDate)}</td>
                      <td className={`${td} text-right tabular-nums`}>{formatTaka(r.total)}</td>
                      <td className={`${td} text-right tabular-nums`}>
                        {formatTaka(r.creditAmount)}
                      </td>
                      <td className={`${td} text-right tabular-nums`}>
                        {formatTaka(r.refundAmount)}
                        {r.refundMethod && r.refundAmount > 0 && (
                          <span className="block text-xs text-muted">
                            {t(`payments.method.${r.refundMethod}`)}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-sm" data-figure="netAfterReturns">
              {t("saleReturns.netAfter", { amount: formatTaka(s.total - s.returnedTotal) })}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

/** The invoices of one shift on Register Details, latest first. */
export async function RegisterSales(props: { register: { id: string; branchId: string } }) {
  const ctx = await requireStaff();
  const { total, items } = await registerSales(ctx, props.register);
  return (
    <section className={card} aria-labelledby="register-sales">
      <h2 id="register-sales" className="text-lg font-semibold text-navy">
        {t("registers.sales")}
      </h2>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-muted">{t("registers.salesNone")}</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[36rem] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line bg-slate-50 text-navy">
                <th scope="col" className={th}>
                  {t("sales.col.invoice")}
                </th>
                <th scope="col" className={th}>
                  {t("sales.col.time")}
                </th>
                <th scope="col" className={th}>
                  {t("sales.col.customer")}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {t("sales.col.total")}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {t("sales.col.paid")}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {t("sales.col.due")}
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((s) => (
                <tr key={s.id} className="border-b border-line/70">
                  <th scope="row" className={`${td} text-left font-medium whitespace-nowrap`}>
                    {s.canOpen ? (
                      <Link href={`/sales/${s.id}`} className="text-blue-700 underline">
                        {s.invoiceNo}
                      </Link>
                    ) : (
                      s.invoiceNo
                    )}
                  </th>
                  <td className={`${td} whitespace-nowrap`}>
                    {formatDisplayDateTime(new Date(s.soldAt))}
                  </td>
                  <td className={td}>{s.customerName}</td>
                  <td className={`${td} text-right tabular-nums`}>{formatTaka(s.total)}</td>
                  <td className={`${td} text-right tabular-nums`}>{formatTaka(s.paid)}</td>
                  <td className={`${td} text-right tabular-nums`}>{formatTaka(s.due)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {total > items.length && (
        <p className="mt-2 text-xs text-muted">
          {t("registers.salesShown", { shown: String(items.length), total: String(total) })}
        </p>
      )}
    </section>
  );
}

/** D78: Register Details by payment method, with the shift's sales and credit (S22). */
export async function RegisterPaymentsPanel(props: { register: { id: string } }) {
  const ctx = await requireStaff();
  const p = await registerPayments(ctx, props.register.id);
  const totals: [string, MessageKey, number][] = [
    ["totalSales", "registers.pay.totalSales", p.totalSales],
    ["paid", "registers.pay.paid", p.paid],
    ["creditSales", "registers.pay.creditSales", p.creditSales],
    ["received", "registers.pay.received", p.received],
    ["refunded", "registers.pay.refunded", p.refunded],
    ["advancesPaid", "registers.pay.advances", p.advancesPaid],
    ["suppliersPaid", "registers.pay.suppliers", p.suppliersPaid],
  ];
  const receipts = new Map(p.receipts.map((r) => [r.method as string, r.amount]));
  const refunds = new Map(p.refunds.map((r) => [r.method as string, r.amount]));
  const advances = new Map(p.advances.map((r) => [r.method as string, r.amount]));
  const suppliers = new Map(p.suppliers.map((r) => [r.method as string, r.amount]));
  return (
    <section className={card} aria-labelledby="register-payments">
      <h2 id="register-payments" className="text-lg font-semibold text-navy">
        {t("registers.pay.title")}
      </h2>
      <p className="mt-0.5 text-sm text-muted">
        {t("registers.pay.hint", { count: String(p.sales) })}
      </p>
      <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div
          role="group"
          tabIndex={0}
          aria-labelledby="register-payments"
          className="min-w-0 overflow-x-auto lg:col-span-2"
        >
          <table id="register-methods" className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line bg-slate-50 text-navy">
                <th scope="col" className={th}>
                  {t("registers.pay.method")}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {t("registers.pay.sell")}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {t("registers.pay.collected")}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {t("registers.pay.refunds")}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {t("registers.pay.advances")}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {t("registers.pay.suppliers")}
                </th>
              </tr>
            </thead>
            <tbody>
              {p.methods.map((m) => (
                <tr key={m.method} className="border-b border-line/70">
                  <th scope="row" className={`${td} text-left font-normal`}>
                    {t(`payments.method.${m.method}`)}
                  </th>
                  <td data-method={m.method} className={`${td} text-right tabular-nums`}>
                    {formatTaka(m.amount)}
                  </td>
                  <td data-received={m.method} className={`${td} text-right tabular-nums`}>
                    {receipts.has(m.method) ? formatTaka(receipts.get(m.method)!) : "—"}
                  </td>
                  <td data-refunded={m.method} className={`${td} text-right tabular-nums`}>
                    {refunds.get(m.method) ? formatTaka(refunds.get(m.method)!) : "—"}
                  </td>
                  <td data-advances={m.method} className={`${td} text-right tabular-nums`}>
                    {advances.get(m.method) ? formatTaka(advances.get(m.method)!) : "—"}
                  </td>
                  <td data-suppliers={m.method} className={`${td} text-right tabular-nums`}>
                    {suppliers.get(m.method) ? formatTaka(suppliers.get(m.method)!) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <table id="register-totals" className="h-fit w-full border-collapse text-sm">
          <tbody>
            {totals.map(([key, label, value]) => (
              <tr key={key} className="border-b border-line/70">
                <th scope="row" className={`${td} text-left font-semibold`}>
                  {t(label)}
                </th>
                <td data-figure={key} className={`${td} text-right font-semibold tabular-nums`}>
                  {formatTaka(value)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
