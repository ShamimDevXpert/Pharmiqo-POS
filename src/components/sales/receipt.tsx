import { chargeRows } from "@/components/sales/charge-rows";
import { formatDisplayDate, formatDisplayDateTime } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { formatPercentBp } from "@/lib/percent";
import type { Paper, ReceiptSetup } from "@/lib/receipt-layout";
import { amountInWords } from "@/lib/words";
import type { SaleView } from "@/server/domain/sales";

/**
 * The customer's receipt (D73, S24). Built from the stored sale only, so printing it again is
 * always the same sale and never touches it; the layout and the details of the business around it
 * come from Settings.
 */
export function Receipt({
  sale: s,
  paper,
  setup: { layout, business },
}: {
  sale: SaleView;
  paper: Paper;
  setup: Pick<ReceiptSetup, "layout" | "business">;
}) {
  const address = s.branchAddress ?? business.address;
  const phone = s.branchPhone ?? business.phone;
  const web = [business.email, business.website].filter(Boolean).join(" · ");
  const thermal = paper === "80mm";
  const rule = "my-2 border-t border-dashed border-black";
  const row = "flex items-baseline justify-between gap-3";
  const items = s.lines.reduce((a, l) => a + l.enteredQuantity, 0);
  // Only what was paid at the sale: a reprint after a due is collected stays the same receipt
  // (D73, D86). An advance spent from several customer payments is one line.
  const atSale = s.payments.filter((p) => p.atSale);
  const payments: { key: string; label: string; amount: number }[] = [];
  for (const p of atSale) {
    const same = p.method === "advance" ? payments.find((x) => x.key === "advance") : undefined;
    if (same) {
      same.amount += p.amount;
      continue;
    }
    payments.push({
      key: p.method === "advance" ? "advance" : p.id,
      label: t("sales.receipt.paidBy", { method: t(`payments.method.${p.method}`) }),
      // The cash row stores what was kept; the customer handed over the tendered amount.
      amount: p.method === "cash" && s.cashTendered !== null ? s.cashTendered : p.amount,
    });
  }
  const dueAtSale = s.total - atSale.reduce((a, p) => a + p.amount, 0);
  return (
    <article
      id="receipt"
      data-paper={paper}
      aria-label={t("sales.receipt.title", { invoice: s.invoiceNo })}
      className={`receipt bg-white text-black ${
        thermal ? "w-[72mm] p-[2mm] text-[11px] leading-snug" : "w-full p-6 text-sm"
      }`}
    >
      <header className="text-center">
        <p className={`font-bold ${thermal ? "text-[15px]" : "text-xl"}`} data-receipt="business">
          {s.organizationName}
        </p>
        {layout.showBangla && s.organizationNameBn && (
          <p
            lang="bn"
            className={`font-semibold ${thermal ? "text-[14px]" : "text-lg"}`}
            data-receipt="businessBn"
          >
            {s.organizationNameBn}
          </p>
        )}
        <p data-receipt="branch">
          {s.branchName}
          {layout.showBangla && s.branchNameBn ? (
            <>
              {" · "}
              <span lang="bn">{s.branchNameBn}</span>
            </>
          ) : null}
        </p>
        {address && <p>{address}</p>}
        {phone && (
          <p>
            {t("sales.receipt.phone")}: {phone}
          </p>
        )}
        {web && <p className="break-words">{web}</p>}
        {layout.showTaxNumber && business.taxNumber && (
          <p data-receipt="taxNumber">
            {t("sales.receipt.taxNumber")}: {business.taxNumber}
          </p>
        )}
        {layout.showLicense && business.licenseNo && (
          <p data-receipt="license">
            {t("sales.receipt.license")}: {business.licenseNo}
          </p>
        )}
        {layout.headerText && (
          <p className="mt-1 break-words whitespace-pre-line" data-receipt="header">
            {layout.headerText}
          </p>
        )}
      </header>
      <div className={rule} />
      <dl className={thermal ? "space-y-0.5" : "grid grid-cols-2 gap-x-8 gap-y-1"}>
        <div className={row}>
          <dt>{t("sales.receipt.invoice")}</dt>
          <dd className="font-bold" data-receipt="invoice">
            {s.invoiceNo}
          </dd>
        </div>
        <div className={row}>
          <dt>{t("sales.receipt.date")}</dt>
          <dd data-receipt="date">{formatDisplayDateTime(new Date(s.soldAt))}</dd>
        </div>
        <div className={row}>
          <dt>{t("sales.receipt.customer")}</dt>
          <dd className="text-right" data-receipt="customer">
            {s.customerName}
          </dd>
        </div>
        {layout.showCustomerMobile && s.customerMobile && (
          <div className={row}>
            <dt>{t("sales.receipt.mobile")}</dt>
            <dd>{s.customerMobile}</dd>
          </div>
        )}
        {layout.showSeller && (
          <div className={row}>
            <dt>{t("sales.receipt.servedBy")}</dt>
            <dd className="text-right">{s.soldByName}</dd>
          </div>
        )}
      </dl>
      <div className={rule} />
      <div className={`${row} font-bold`} aria-hidden>
        <span>{t("sales.receipt.item")}</span>
        <span>{t("sales.receipt.amount")}</span>
      </div>
      <ol className="mt-1 space-y-1.5" data-receipt="lines">
        {s.lines.map((l) => {
          // The customer bought packs, so the price shown is the price of one pack (stored per
          // stock unit, and the pack size is fixed at posting).
          const unit =
            l.packQuantity > 1
              ? t("sales.receipt.pack", { unit: l.unitName, pack: String(l.packQuantity) })
              : l.unitName;
          return (
            <li key={l.id} data-line={l.lineNo} className="break-inside-avoid">
              <p className="font-semibold break-words">
                {l.lineNo}. {l.productName}
              </p>
              <div className={row}>
                <span data-receipt="qty">
                  {t("sales.receipt.qty", {
                    quantity: String(l.enteredQuantity),
                    unit,
                    price: formatTaka(l.unitPrice * l.packQuantity),
                  })}
                </span>
                <span className="tabular-nums">{formatTaka(l.quantity * l.unitPrice)}</span>
              </div>
              {l.discountAmount > 0 && (
                <div className={row}>
                  <span>
                    {t("sales.receipt.lineDiscount", {
                      percent:
                        l.discountType === "percent" ? ` ${formatPercentBp(l.discountValue)}%` : "",
                    })}
                  </span>
                  <span className="tabular-nums">- {formatTaka(l.discountAmount)}</span>
                </div>
              )}
              {(layout.showLots ? l.lots : []).map((a) => (
                <p key={a.batchId} className="text-[0.9em]" data-receipt="lot">
                  {a.expiryDate
                    ? t("sales.receipt.lot", {
                        lot: a.lotNumber ?? "—",
                        date: formatDisplayDate(a.expiryDate),
                      })
                    : t("sales.receipt.lotNoExpiry", { lot: a.lotNumber ?? "—" })}
                  {l.lots.length > 1 ? ` (${a.quantity})` : ""}
                </p>
              ))}
            </li>
          );
        })}
      </ol>
      <div className={rule} />
      <dl className="space-y-0.5" data-receipt="totals">
        <div className={row}>
          <dt>
            {t("sales.receipt.gross")} ({t("sales.receipt.items", { count: String(items) })})
          </dt>
          <dd className="tabular-nums" data-figure="gross">
            {formatTaka(s.gross)}
          </dd>
        </div>
        {s.lineDiscounts + s.discountAmount > 0 && (
          <div className={row}>
            <dt>
              {t("sales.receipt.discounts")}
              {s.discountType === "percent" && s.discountAmount > 0
                ? ` (${formatPercentBp(s.discountValue)}%)`
                : ""}
            </dt>
            <dd className="tabular-nums" data-figure="discount">
              - {formatTaka(s.lineDiscounts + s.discountAmount)}
            </dd>
          </div>
        )}
        {chargeRows(s).map(([key, name, value]) => (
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
            {formatTaka(s.total)}
          </dd>
        </div>
        {payments.map((p) => (
          <div key={p.key} className={row}>
            <dt>{p.label}</dt>
            <dd className="tabular-nums" data-figure="payment">
              {formatTaka(p.amount)}
            </dd>
          </div>
        ))}
        {s.cashTendered !== null && s.change > 0 && (
          <div className={`${row} font-semibold`}>
            <dt>{t("sales.receipt.change")}</dt>
            <dd className="tabular-nums" data-figure="change">
              {formatTaka(s.change)}
            </dd>
          </div>
        )}
        {dueAtSale > 0 && (
          <div className={`${row} font-bold`}>
            <dt>{t("sales.receipt.due")}</dt>
            <dd className="tabular-nums" data-figure="due">
              {formatTaka(dueAtSale)}
            </dd>
          </div>
        )}
      </dl>
      {layout.showWords && (
        <p className="mt-2 italic" data-receipt="words">
          {t("sales.receipt.inWords", { words: amountInWords(s.total) })}
        </p>
      )}
      {s.note && (
        <p className="mt-1 break-words" data-receipt="note">
          {t("sales.receipt.note", { note: s.note })}
        </p>
      )}
      <div className={rule} />
      <footer className="text-center">
        <p className="break-words whitespace-pre-line" data-receipt="footer">
          {layout.footerText ?? t("sales.receipt.thanks")}
        </p>
        <p className="mt-1 text-[0.85em]">{t("app.attribution")}</p>
      </footer>
    </article>
  );
}
