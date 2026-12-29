import { Plus } from "lucide-react";
import Link from "next/link";
import { ReverseOpeningButton } from "@/components/stock/reverse-opening-button";
import { formatDisplayDate } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import type { ExpiryState } from "@/lib/stock";
import type { ProductStock } from "@/server/domain/stock";

const EXPIRY_BADGE: Record<Exclude<ExpiryState, "ok" | "none">, [MessageKey, string]> = {
  expired: ["stock.expired", "bg-red-100 text-red-900"],
  soon: ["stock.expiresSoon", "bg-amber-100 text-amber-950"],
};

/** Stock of one product: totals per branch and the batches on hand, first to expire first. */
export function ProductStockSection(props: {
  stock: ProductStock;
  productName: string;
  /** Link to the opening stock form, when the user may add it and the product is active. */
  openingHref: string | null;
}) {
  const { stock } = props;
  const unit = stock.unitShortName;
  const th = "px-3 py-2.5 font-semibold";
  return (
    <section
      aria-labelledby="stock-heading"
      className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="stock-heading" className="text-lg font-semibold text-navy">
          {t("stock.heading")}
        </h2>
        {props.openingHref && (
          <Link
            href={props.openingHref}
            className="flex h-9 items-center gap-1.5 rounded-md bg-blue-700 px-3 text-sm font-semibold text-white hover:bg-blue-800 print:hidden"
          >
            <Plus aria-hidden className="size-4" />
            {t("stock.opening.add")}
          </Link>
        )}
      </div>
      <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
        {stock.branches.map((b) => (
          <div key={b.id}>
            <dt className="text-xs font-semibold tracking-wide text-muted uppercase">{b.name}</dt>
            <dd data-stock-branch={b.name} className="mt-0.5 text-base font-semibold tabular-nums">
              {b.quantity} {unit}
              {b.onTheWay > 0 && (
                <span className="block text-xs font-normal text-muted">
                  {t("stock.onTheWay", { quantity: String(b.onTheWay), unit })}
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {stock.batches.length === 0 ? (
        <p className="mt-4 text-sm text-muted">{t("stock.none")}</p>
      ) : (
        <div id="stock-table" className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm sm:min-w-[640px]">
            <caption className="sr-only">{t("stock.batchesCaption")}</caption>
            <thead>
              <tr className="border-b border-line text-left">
                <th scope="col" className={`${th} hidden sm:table-cell`}>
                  {t("stock.col.location")}
                </th>
                <th scope="col" className={th}>
                  {t("stock.col.lot")}
                </th>
                <th scope="col" className={`${th} hidden sm:table-cell`}>
                  {t("stock.col.expiry")}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {t("stock.col.quantity")}
                </th>
                {stock.costVisible && (
                  <th scope="col" className={`${th} hidden text-right sm:table-cell`}>
                    {t("stock.col.cost")}
                  </th>
                )}
                <th scope="col" className={`${th} hidden sm:table-cell`}>
                  {t("stock.col.received")}
                </th>
                <th scope="col" className={`${th} print:hidden`}>
                  <span className="sr-only">{t("common.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {stock.batches.map((b) => {
                const badge =
                  b.expiry === "expired" || b.expiry === "soon" ? EXPIRY_BADGE[b.expiry] : null;
                const lot = b.lotNumber ?? t("stock.noLot");
                const expiryText = b.expiryDate
                  ? formatDisplayDate(b.expiryDate)
                  : t("stock.noExpiry");
                const badgeEl = badge && (
                  <span className={`ml-2 rounded px-1.5 py-0.5 text-xs font-semibold ${badge[1]}`}>
                    {t(badge[0])}
                  </span>
                );
                return (
                  <tr
                    key={`${b.branchId}-${b.id}`}
                    data-batch={b.id}
                    className="border-b border-line/70 odd:bg-slate-50/60"
                  >
                    <td className="hidden px-3 py-2.5 align-top sm:table-cell">{b.branchName}</td>
                    <td className="px-3 py-2.5 align-top">
                      <span data-col="lot" className={b.lotNumber ? "font-medium" : "text-muted"}>
                        {lot}
                      </span>
                      {/* Phones: the hidden columns are folded under the lot. */}
                      <span className="mt-0.5 block text-xs text-muted tabular-nums sm:hidden">
                        {expiryText}
                        {badgeEl}
                        <span className="block">
                          {b.branchName}
                          {b.unitCost !== null && ` · ${formatTaka(b.unitCost)}`}
                        </span>
                      </span>
                    </td>
                    <td
                      data-col="expiry"
                      className="hidden px-3 py-2.5 align-top whitespace-nowrap tabular-nums sm:table-cell"
                    >
                      {expiryText}
                      {badgeEl}
                    </td>
                    <td
                      data-col="quantity"
                      className="px-3 py-2.5 text-right align-top whitespace-nowrap tabular-nums"
                    >
                      {b.quantity} {unit}
                    </td>
                    {stock.costVisible && (
                      <td
                        data-col="cost"
                        className="hidden px-3 py-2.5 text-right align-top tabular-nums sm:table-cell"
                      >
                        {b.unitCost === null ? "" : formatTaka(b.unitCost)}
                      </td>
                    )}
                    <td className="hidden px-3 py-2.5 align-top whitespace-nowrap tabular-nums sm:table-cell">
                      {formatDisplayDate(b.receivedOn)}
                      <span className="block text-xs text-muted">
                        {t(`stock.source.${b.source}`)}
                      </span>
                    </td>
                    <td className="px-3 py-2 align-top print:hidden">
                      {b.reversible && (
                        <ReverseOpeningButton
                          batchId={b.id}
                          label={t("stock.batchLabel", {
                            quantity: `${b.quantity} ${unit}`,
                            lot,
                            product: props.productName,
                          })}
                          afterHref={`/products/${stock.productId}?saved=reversed`}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
