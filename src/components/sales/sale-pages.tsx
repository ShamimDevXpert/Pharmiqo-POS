import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { PrintButton } from "@/components/ui/print-button";
import { formatDisplayDate, formatDisplayDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { formatPercentBp } from "@/lib/percent";
import { requireStaff } from "@/server/auth/page-guard";
import { DomainError } from "@/server/domain/errors";
import { canSeeSales, getSale, registerSales, type SaleView } from "@/server/domain/sales";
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
    </ul>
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
      return (
        <section className="mx-auto mt-16 max-w-md rounded-xl border border-line bg-white p-8 text-center">
          <h1 className="text-lg font-semibold text-navy">{t("sales.notFound")}</h1>
        </section>
      );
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
          <PrintButton />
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
                        {t(`payments.method.${p.method}`)}
                      </th>
                      <td className={`${td} break-all`}>{p.reference ?? "—"}</td>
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
