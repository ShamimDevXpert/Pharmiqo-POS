import { t } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { formatPercentBp } from "@/lib/percent";

export type ChargeDocument = {
  taxName: string | null;
  taxRateBp: number;
  taxAmount: number;
  shippingAmount: number;
  roundOff: number;
};

/** Key, label and amount of each charge a document has (D100); nothing for one without. */
export function chargeRows(d: ChargeDocument): [string, string, string][] {
  const rows: [string, string, string][] = [];
  if (d.taxName) {
    rows.push([
      "tax",
      t("charges.taxOf", { name: d.taxName, percent: formatPercentBp(d.taxRateBp) }),
      formatTaka(d.taxAmount),
    ]);
  }
  if (d.shippingAmount > 0) {
    rows.push(["shipping", t("charges.shipping"), formatTaka(d.shippingAmount)]);
  }
  if (d.roundOff !== 0) {
    rows.push([
      "roundOff",
      t("charges.roundOff"),
      `${d.roundOff < 0 ? "- " : ""}${formatTaka(Math.abs(d.roundOff))}`,
    ]);
  }
  return rows;
}
