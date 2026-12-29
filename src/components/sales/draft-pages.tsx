import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { chargeRows } from "@/components/sales/charge-rows";
import { ReceiptAutoPrint } from "@/components/sales/receipt-print";
import { PrintButton } from "@/components/ui/print-button";
import { formatDisplayDateTime } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { formatPercentBp } from "@/lib/percent";
import { amountInWords } from "@/lib/words";
import { requireStaff } from "@/server/auth/page-guard";
import { DomainError } from "@/server/domain/errors";
import { getDraft, type SaleDraftView } from "@/server/domain/sale-drafts";
import { canSeeSales, canSell } from "@/server/domain/sales";
import { idOr404 } from "@/server/http/ids";

type Paper = "80mm" | "a4";
const card =
  "rounded-xl border border-line border-t-4 border-t-brand-blue bg-white p-4 shadow-sm sm:p-5 print:border-0 print:shadow-none";
const th = "px-2 py-2 text-left font-semibold";
const td = "px-2 py-2 align-top";
const toolLink =
  "flex h-9 items-center rounded-md border border-line bg-white px-3 text-sm font-semibold text-blue-700 hover:bg-slate-50";

function NotFound() {
  return (
    <section className="mx-auto mt-16 max-w-md rounded-xl border border-line bg-white p-8 text-center">
      <h1 className="text-lg font-semibold text-navy">{t("drafts.notFound")}</h1>
    </section>
  );
}

async function load(id: string): Promise<SaleDraftView | "forbidden" | null> {
  const ctx = await requireStaff();
  if (!canSeeSales(ctx)) return "forbidden";
  try {
    return await getDraft(ctx, idOr404(id, t("drafts.notFound")));
  } catch (err) {
    if (err instanceof DomainError && err.status === 404) return null;
    throw err;
  }
}

const gross = (d: SaleDraftView) =>
  d.lines.reduce((a, l) => a + l.quantity * l.packQuantity * l.price, 0);

/** Every discount together: what the goods lost before tax, shipping and rounding were added. */
const discountsOf = (d: SaleDraftView) =>
  gross(d) - (d.total - d.taxAmount - d.shippingAmount - d.roundOff);

/** D81: a saved cart, read-only, with what it can still become. */
export async function DraftViewPage(props: { id: string }) {
  const d = await load(props.id);
  if (d === "forbidden") return <Forbidden />;
  if (!d) return <NotFound />;
  const ctx = await requireStaff();
  const kind = t(`drafts.kind.${d.kind}`);
  const discounts = discountsOf(d);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h1 className="text-2xl font-semibold text-navy">
          {t("drafts.view.title", { kind, ref: d.refNo })}{" "}
          <span
            className={`rounded px-1.5 py-0.5 align-middle text-xs font-semibold ${
              d.status === "sold"
                ? "bg-emerald-100 text-emerald-800"
                : "bg-slate-100 text-slate-700"
            }`}
          >
            {d.status === "sold"
              ? t("drafts.soldAs", { invoice: d.invoiceNo ?? "" })
              : t("drafts.status.open")}
          </span>
        </h1>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {d.status === "open" && d.mine && canSell(ctx) && (
            <Link
              href={`/pos?open=${d.id}`}
              className="flex h-9 items-center rounded-md bg-blue-700 px-3 text-sm font-semibold text-white hover:bg-blue-800"
            >
              {t("drafts.openInPos")}
            </Link>
          )}
          {d.saleId && (
            <Link href={`/sales/${d.saleId}`} className={toolLink}>
              {t("drafts.viewSale")}
            </Link>
          )}
          {d.kind === "quotation" && (
            <>
              <Link href={`/sales/drafts/${d.id}/print?paper=80mm`} className={toolLink}>
                {t("sales.receipt.print")}
              </Link>
              <Link href={`/sales/drafts/${d.id}/print?paper=a4`} className={toolLink}>
                {t("sales.receipt.printA4")}
              </Link>
            </>
          )}
          <PrintButton />
        </div>
      </div>
      <section className={card} aria-label={t("drafts.view.title", { kind, ref: d.refNo })}>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <dt className="text-muted">{t("sales.col.customer")}</dt>
            <dd className="font-medium">
              {d.customerName} ({d.customerCode})
            </dd>
          </div>
          <div>
            <dt className="text-muted">{t("sales.field.location")}</dt>
            <dd className="font-medium">{d.branchName}</dd>
          </div>
          <div>
            <dt className="text-muted">{t("drafts.col.status")}</dt>
            <dd className="font-medium">
              {t("drafts.view.savedBy", {
                name: d.createdByName,
                date: formatDisplayDateTime(new Date(d.updatedAt)),
              })}
            </dd>
          </div>
          {d.agentName && (
            <div>
              <dt className="text-muted">{t("sales.field.agent")}</dt>
              <dd className="font-medium">{d.agentName}</dd>
            </div>
          )}
          {d.note && (
            <div>
              <dt className="text-muted">{t("sales.field.note")}</dt>
              <dd className="font-medium break-words">{d.note}</dd>
            </div>
          )}
          {d.staffNote && (
            <div>
              <dt className="text-muted">{t("sales.field.staffNote")}</dt>
              <dd className="font-medium break-words">{d.staffNote}</dd>
            </div>
          )}
        </dl>
        <div
          className="mt-5 overflow-x-auto focus-visible:outline-2 focus-visible:outline-blue-700"
          role="group"
          aria-label={t("drafts.view.lines")}
          tabIndex={0}
        >
          <table id="draft-lines" className="w-full min-w-[36rem] border-collapse text-sm">
            <caption className="mb-2 text-left text-base font-semibold text-navy">
              {t("drafts.view.lines")}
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
              </tr>
            </thead>
            <tbody>
              {d.lines.map((l, i) => (
                <tr key={i} className="border-b border-line/70">
                  <td className={td}>{i + 1}</td>
                  <th scope="row" className={`${td} text-left font-medium`}>
                    {l.productName}
                  </th>
                  <td className={td}>
                    {l.quantity} {l.unitName}
                  </td>
                  <td className={`${td} text-right tabular-nums`}>
                    {formatTaka(l.price * l.packQuantity)}
                    {l.unitPrice !== null && (
                      <span className="block text-xs text-muted">{t("drafts.view.ownPrice")}</span>
                    )}
                  </td>
                  <td className={`${td} text-right tabular-nums`}>
                    {l.discountAmount > 0
                      ? `${formatTaka(l.discountAmount)}${
                          l.discount.type === "percent"
                            ? ` (${formatPercentBp(l.discount.value)}%)`
                            : ""
                        }`
                      : "—"}
                  </td>
                  <td className={`${td} text-right font-semibold tabular-nums`}>
                    {formatTaka(l.lineTotal)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <dl id="draft-totals" className="mt-4 ml-auto max-w-xs space-y-1 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t("sales.gross")}</dt>
            <dd className="tabular-nums" data-figure="gross">
              {formatTaka(gross(d))}
            </dd>
          </div>
          {discounts > 0 && (
            <div className="flex justify-between gap-3">
              <dt className="text-muted">{t("sales.receipt.discounts")}</dt>
              <dd className="tabular-nums" data-figure="discount">
                - {formatTaka(discounts)}
              </dd>
            </div>
          )}
          {chargeRows(d).map(([key, name, value]) => (
            <div key={key} className="flex justify-between gap-3">
              <dt className="text-muted">{name}</dt>
              <dd className="tabular-nums" data-figure={key}>
                {value}
              </dd>
            </div>
          ))}
          <div className="flex justify-between gap-3 font-bold">
            <dt>{t("sales.total")}</dt>
            <dd className="tabular-nums" data-figure="total">
              {formatTaka(d.total)}
            </dd>
          </div>
        </dl>
        {d.status === "open" && (
          <p className="mt-3 text-xs text-muted">{t("drafts.view.priceNow")}</p>
        )}
      </section>
    </div>
  );
}

/** D83: a quotation on 80 mm or A4, from what was saved. */
export async function QuotationPrintPage(props: { id: string; paper: Paper; autoprint: boolean }) {
  const d = await load(props.id);
  if (d === "forbidden") return <Forbidden />;
  if (!d || d.kind !== "quotation") return <NotFound />;
  const thermal = props.paper === "80mm";
  const rule = "my-2 border-t border-dashed border-black";
  const row = "flex items-baseline justify-between gap-3";
  const discounts = discountsOf(d);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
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
            {t("drafts.view.title", { kind: t("drafts.kind.quotation"), ref: d.refNo })}
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/sales/drafts/${d.id}`} className={toolLink}>
              {t("drafts.back")}
            </Link>
            <PrintButton />
          </div>
        </div>
        <nav aria-label={t("sales.receipt.paper")} className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">{t("sales.receipt.paper")}</span>
          {(["80mm", "a4"] as const).map((paper) => (
            <Link
              key={paper}
              href={`/sales/drafts/${d.id}/print?paper=${paper}`}
              aria-current={paper === props.paper ? "page" : undefined}
              className={`h-9 rounded-md border px-3 text-sm leading-9 font-semibold ${
                paper === props.paper
                  ? "border-navy bg-navy text-white"
                  : "border-line bg-white text-blue-700 hover:bg-slate-50"
              }`}
            >
              {paper === "80mm" ? t("sales.receipt.paper80") : t("sales.receipt.paperA4")}
            </Link>
          ))}
        </nav>
      </div>
      <div className="receipt-sheet flex justify-center overflow-x-auto rounded-xl border border-line bg-slate-100 p-4 print:block">
        <div
          className={
            thermal
              ? "shadow-md print:shadow-none"
              : "w-full max-w-[186mm] shadow-md print:shadow-none"
          }
        >
          <article
            id="quotation"
            data-paper={props.paper}
            aria-label={t("drafts.view.title", { kind: t("drafts.kind.quotation"), ref: d.refNo })}
            className={`receipt bg-white text-black ${
              thermal ? "w-[72mm] p-[2mm] text-[11px] leading-snug" : "w-full p-6 text-sm"
            }`}
          >
            <header className="text-center">
              <p className={`font-bold ${thermal ? "text-[15px]" : "text-xl"}`}>
                {d.organizationName}
              </p>
              {d.organizationNameBn && (
                <p lang="bn" className={`font-semibold ${thermal ? "text-[14px]" : "text-lg"}`}>
                  {d.organizationNameBn}
                </p>
              )}
              <p>
                {d.branchName}
                {d.branchNameBn ? (
                  <>
                    {" · "}
                    <span lang="bn">{d.branchNameBn}</span>
                  </>
                ) : null}
              </p>
              {d.branchAddress && <p>{d.branchAddress}</p>}
              {d.branchPhone && (
                <p>
                  {t("sales.receipt.phone")}: {d.branchPhone}
                </p>
              )}
              <p className={`mt-1 font-bold tracking-wide uppercase ${thermal ? "" : "text-base"}`}>
                {t("drafts.quote.title")}
              </p>
            </header>
            <div className={rule} />
            <dl className={thermal ? "space-y-0.5" : "grid grid-cols-2 gap-x-8 gap-y-1"}>
              <div className={row}>
                <dt>{t("drafts.quote.no")}</dt>
                <dd className="font-bold" data-quote="ref">
                  {d.refNo}
                </dd>
              </div>
              <div className={row}>
                <dt>{t("sales.receipt.date")}</dt>
                <dd>{formatDisplayDateTime(new Date(d.updatedAt))}</dd>
              </div>
              <div className={row}>
                <dt>{t("sales.receipt.customer")}</dt>
                <dd className="text-right">{d.customerName}</dd>
              </div>
              {d.customerMobile && (
                <div className={row}>
                  <dt>{t("sales.receipt.mobile")}</dt>
                  <dd>{d.customerMobile}</dd>
                </div>
              )}
              <div className={row}>
                <dt>{t("sales.receipt.servedBy")}</dt>
                <dd className="text-right">{d.createdByName}</dd>
              </div>
            </dl>
            <div className={rule} />
            <ol className="mt-1 space-y-1.5" data-quote="lines">
              {d.lines.map((l, i) => {
                const unit =
                  l.packQuantity > 1
                    ? t("sales.receipt.pack", { unit: l.unitName, pack: String(l.packQuantity) })
                    : l.unitName;
                return (
                  <li key={i} className="break-inside-avoid">
                    <p className="font-semibold break-words">
                      {i + 1}. {l.productName}
                    </p>
                    <div className={row}>
                      <span>
                        {t("sales.receipt.qty", {
                          quantity: String(l.quantity),
                          unit,
                          price: formatTaka(l.price * l.packQuantity),
                        })}
                      </span>
                      <span className="tabular-nums">
                        {formatTaka(l.quantity * l.packQuantity * l.price)}
                      </span>
                    </div>
                    {l.discountAmount > 0 && (
                      <div className={row}>
                        <span>
                          {t("sales.receipt.lineDiscount", {
                            percent:
                              l.discount.type === "percent"
                                ? ` ${formatPercentBp(l.discount.value)}%`
                                : "",
                          })}
                        </span>
                        <span className="tabular-nums">- {formatTaka(l.discountAmount)}</span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
            <div className={rule} />
            <dl className="space-y-0.5">
              <div className={row}>
                <dt>{t("sales.receipt.gross")}</dt>
                <dd className="tabular-nums" data-figure="gross">
                  {formatTaka(gross(d))}
                </dd>
              </div>
              {discounts > 0 && (
                <div className={row}>
                  <dt>{t("sales.receipt.discounts")}</dt>
                  <dd className="tabular-nums" data-figure="discount">
                    - {formatTaka(discounts)}
                  </dd>
                </div>
              )}
              {chargeRows(d).map(([key, name, value]) => (
                <div key={key} className={row}>
                  <dt>{name}</dt>
                  <dd className="tabular-nums" data-figure={key}>
                    {value}
                  </dd>
                </div>
              ))}
              <div className={`${row} font-bold ${thermal ? "text-[14px]" : "text-base"}`}>
                <dt>{t("sales.receipt.total")}</dt>
                <dd className="tabular-nums" data-figure="total">
                  {formatTaka(d.total)}
                </dd>
              </div>
            </dl>
            <p className="mt-2 italic">
              {t("sales.receipt.inWords", { words: amountInWords(d.total) })}
            </p>
            {d.note && (
              <p className="mt-1 break-words">{t("sales.receipt.note", { note: d.note })}</p>
            )}
            <div className={rule} />
            <footer className="text-center">
              <p data-quote="validity">{t("drafts.quote.validity")}</p>
              <p className="mt-1 text-[0.85em]">{t("app.attribution")}</p>
            </footer>
          </article>
        </div>
      </div>
      {props.autoprint && <ReceiptAutoPrint />}
    </div>
  );
}
