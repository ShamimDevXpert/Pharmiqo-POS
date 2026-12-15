import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { SaleReturnForm } from "@/components/sales/sale-return-form";
import { PrintButton } from "@/components/ui/print-button";
import { formatDisplayDate, formatDisplayDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { requireStaff } from "@/server/auth/page-guard";
import { DomainError } from "@/server/domain/errors";
import { currentRegister } from "@/server/domain/registers";
import { canReturnSales, getSaleReturn, saleReturnForm } from "@/server/domain/sale-returns";
import { canSeeSales } from "@/server/domain/sales";

const card =
  "rounded-xl border border-line border-t-4 border-t-brand-blue bg-white p-4 shadow-sm sm:p-5 print:border-0 print:shadow-none";
const UUID = /^[0-9a-f-]{36}$/i;
const th = "px-2 py-2.5 font-semibold sm:px-3";
const td = "px-2 py-2.5 align-top sm:px-3";

function BackTo(props: { href: string; label: string }) {
  return (
    <Link
      href={props.href}
      className="flex w-fit items-center gap-1 text-sm font-semibold text-blue-700 hover:underline print:hidden"
    >
      <ArrowLeft aria-hidden className="size-4" />
      {props.label}
    </Link>
  );
}

function Notice(props: { children: React.ReactNode }) {
  return (
    <p
      role="status"
      data-return-blocked
      className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
    >
      {props.children}
    </p>
  );
}

/** D01 §6.4: take goods of one sale back, in one's own open register at the sale's location. */
export async function NewSaleReturnPage(props: { saleId: string }) {
  const ctx = await requireStaff();
  if (!canReturnSales(ctx)) return <Forbidden />;
  if (!UUID.test(props.saleId)) notFound();
  const form = await saleReturnForm(ctx, props.saleId).catch((err: unknown) => {
    if (err instanceof DomainError && err.status === 404) notFound();
    throw err;
  });
  const register = await currentRegister(ctx);
  const left = form.lots.reduce((a, l) => a + l.sold - l.returned, 0);
  const s = form.sale;
  const facts: [MessageKey, string][] = [
    ["sales.col.customer", s.customerName],
    ["saleReturns.field.soldOn", formatDisplayDate(s.businessDate)],
    ["sales.total", formatTaka(s.total)],
    ["sales.paid", formatTaka(s.paid)],
    ["sales.due", formatTaka(s.due)],
    ["saleReturns.returnedBefore", formatTaka(s.returnedTotal)],
  ];
  let blocked: React.ReactNode = null;
  if (left === 0) blocked = t("saleReturns.allBack");
  else if (!register)
    blocked = (
      <>
        {t("saleReturns.noRegister")}{" "}
        <Link href="/registers" className="font-semibold underline">
          {t("saleReturns.openRegister")}
        </Link>
      </>
    );
  else if (register.branchId !== s.branchId) blocked = t("saleReturns.otherBranch");
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <BackTo href={`/sales/${s.id}`} label={t("sales.title", { invoice: s.invoiceNo })} />
      <h1 className="text-2xl font-semibold text-navy">
        {t("saleReturns.newTitle", { invoice: s.invoiceNo })}
      </h1>
      <section className={card} aria-label={t("saleReturns.saleFacts")}>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt className="text-muted">{t(k)}</dt>
              <dd data-fact={k} className="font-medium tabular-nums">
                {v}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      {blocked ? (
        <Notice>{blocked}</Notice>
      ) : (
        <SaleReturnForm
          saleId={s.id}
          invoiceNo={s.invoiceNo}
          due={s.due}
          lines={form.lines}
          lots={form.lots}
        />
      )}
    </div>
  );
}

/** A posted sale return: what came back, from which lots, and how it was settled. */
export async function ViewSaleReturnPage(props: { id: string; saved?: string }) {
  const ctx = await requireStaff();
  if (!canSeeSales(ctx)) return <Forbidden />;
  if (!UUID.test(props.id)) notFound();
  const r = await getSaleReturn(ctx, props.id).catch((err: unknown) => {
    if (err instanceof DomainError && err.status === 404) notFound();
    throw err;
  });
  const facts: [MessageKey, React.ReactNode][] = [
    ["sales.col.customer", r.customerName],
    [
      "saleReturns.field.sale",
      <Link key="s" href={`/sales/${r.saleId}`} className="text-blue-700 hover:underline">
        {r.invoiceNo}
      </Link>,
    ],
    ["sales.field.location", r.branchName],
    ["saleReturns.field.date", formatDisplayDateTime(new Date(r.createdAt))],
    ["saleReturns.field.by", r.createdByName],
    ...(r.refundReference
      ? ([["payments.field.reference", r.refundReference]] as [MessageKey, React.ReactNode][])
      : []),
    ...(r.note ? ([["saleReturns.field.note", r.note]] as [MessageKey, React.ReactNode][]) : []),
  ];
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <BackTo href={`/sales/${r.saleId}`} label={t("sales.title", { invoice: r.invoiceNo })} />
      {props.saved === "created" && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 print:hidden"
        >
          {t("saleReturns.created")}
        </p>
      )}
      <div className="hidden print:block">
        <p className="text-xl font-semibold">{ctx.organization.name}</p>
        <p className="text-sm">{t("saleReturns.printTitle")}</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-navy">
          <span className="sr-only">{t("saleReturns.viewTitle")}: </span>
          {r.refNo}
        </h1>
        <div className="print:hidden">
          <PrintButton />
        </div>
      </div>
      <section className={card}>
        <h2 className="sr-only">{t("saleReturns.viewTitle")}</h2>
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3 print:grid-cols-2">
          {facts.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-muted">{t(k)}</dt>
              <dd className="font-medium break-words">{v}</dd>
            </div>
          ))}
        </dl>
        <table id="sale-return-view-lines" className="mt-5 w-full border-collapse text-sm">
          <caption className="mb-2 text-left text-base font-semibold text-navy">
            {t("saleReturns.lines")}
          </caption>
          <thead>
            <tr className="border-b border-line bg-slate-50 text-left text-navy">
              <th scope="col" className={th}>
                {t("sales.line.product")}
              </th>
              <th scope="col" className={th}>
                {t("saleReturns.col.lot")}
              </th>
              <th scope="col" className={`${th} text-right`}>
                {t("saleReturns.col.quantity")}
              </th>
              <th scope="col" className={`${th} text-right`}>
                {t("saleReturns.col.amount")}
              </th>
            </tr>
          </thead>
          <tbody>
            {r.lines.map((l, i) => (
              <tr key={i} className="border-b border-line/70">
                <th scope="row" className={`${td} text-left font-medium`}>
                  {l.productName}
                </th>
                <td className={`${td} text-xs`}>
                  {l.lotNumber ?? t("stock.noLot")} ·{" "}
                  {l.expiryDate ? formatDisplayDate(l.expiryDate) : t("stock.noExpiry")}
                </td>
                <td className={`${td} text-right tabular-nums`}>
                  {l.quantity} {l.unitName}
                </td>
                <td className={`${td} text-right tabular-nums`}>{formatTaka(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="mt-4 ml-auto grid max-w-sm grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm">
          <dt className="font-semibold text-navy">{t("saleReturns.total")}</dt>
          <dd data-figure="total" className="text-right font-semibold text-navy tabular-nums">
            {formatTaka(r.total)}
          </dd>
          <dt className="text-muted">{t("saleReturns.credit")}</dt>
          <dd data-figure="credit" className="text-right tabular-nums">
            {formatTaka(r.creditAmount)}
          </dd>
          <dt className="text-muted">
            {r.refundMethod
              ? t("saleReturns.refundBy", { method: t(`payments.method.${r.refundMethod}`) })
              : t("saleReturns.refund")}
          </dt>
          <dd data-figure="refund" className="text-right font-semibold tabular-nums">
            {formatTaka(r.refundAmount)}
          </dd>
        </dl>
        <p className="mt-3 text-xs text-muted">{t("saleReturns.quarantined")}</p>
      </section>
    </div>
  );
}
