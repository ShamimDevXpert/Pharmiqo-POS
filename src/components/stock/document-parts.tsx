import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { PrintButton } from "@/components/ui/print-button";
import { ExpiryBadge } from "@/components/stock/stock-pages";
import { formatDisplayDate } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import type { AdjustmentStatus, TransferStatus } from "@/lib/stock-documents";
import type { ExpiryState } from "@/lib/stock";

const TONES = {
  wait: "bg-amber-100 text-amber-950",
  way: "bg-blue-100 text-blue-900",
  done: "bg-emerald-100 text-emerald-900",
  off: "bg-slate-200 text-slate-800",
  no: "bg-red-100 text-red-900",
};
const Badge = ({ tone, children }: { tone: keyof typeof TONES; children: React.ReactNode }) => (
  <span
    className={`inline-block rounded px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${TONES[tone]}`}
  >
    {children}
  </span>
);
const TRANSFER_TONE = {
  pending: "wait",
  in_transit: "way",
  received: "done",
  cancelled: "off",
} as const;
const ADJUSTMENT_TONE = {
  pending: "wait",
  applied: "done",
  rejected: "no",
  withdrawn: "off",
} as const;
export const TransferBadge = ({ status }: { status: TransferStatus }) => (
  <Badge tone={TRANSFER_TONE[status]}>{t(`transfers.status.${status}`)}</Badge>
);
export const AdjustmentBadge = ({ status }: { status: AdjustmentStatus }) => (
  <Badge tone={ADJUSTMENT_TONE[status]}>{t(`adjustments.status.${status}`)}</Badge>
);

export function BackTo({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="flex w-fit items-center gap-1.5 text-sm text-blue-700 hover:underline print:hidden"
    >
      <ArrowLeft aria-hidden className="size-4" />
      {label}
    </Link>
  );
}

export type DocumentRow = {
  id: string;
  productName: string;
  sku: string;
  unitName: string;
  lotNumber: string | null;
  expiryDate: string | null;
  expiry: ExpiryState;
  /** After the lot: numbers and texts of the extra columns. */
  cells: React.ReactNode[];
};

/** A saved transfer or adjustment: what it is, its lines and what can be done with it. */
export function DocumentView(props: {
  business: string;
  kind: string;
  refNo: string;
  back: { href: string; label: string };
  notice: string | null;
  badge: React.ReactNode;
  actions: React.ReactNode;
  facts: [MessageKey, React.ReactNode][];
  columns: { labelKey: MessageKey; right?: boolean }[];
  rows: DocumentRow[];
  footer: React.ReactNode;
  /** Lines for signatures under a printed one. */
  signatures?: string[];
}) {
  const th = "px-3 py-2.5 font-semibold";
  const card =
    "rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6 print:border-0 print:p-0 print:shadow-none";
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <BackTo {...props.back} />
      {props.notice && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 print:hidden"
        >
          {props.notice}
        </p>
      )}
      <div className="hidden print:block">
        <p className="text-xl font-semibold">{props.business}</p>
        <p className="text-sm">{props.kind}</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold text-navy">
          <span className="sr-only">{props.kind}: </span>
          {props.refNo}
          {props.badge}
        </h1>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <PrintButton />
          {props.actions}
        </div>
      </div>
      <section className={card}>
        <h2 className="sr-only">{t("stockDoc.details")}</h2>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 print:grid-cols-2">
          {props.facts.map(([k, val]) => (
            <div key={k} className="min-w-0">
              <dt className="text-xs font-semibold tracking-wide text-muted uppercase">{t(k)}</dt>
              <dd className="mt-0.5 text-sm break-words text-ink">{val || "—"}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section aria-labelledby="document-lines" className={card}>
        <h2 id="document-lines" className="text-lg font-semibold text-navy">
          {t("stockDoc.medicines")}
        </h2>
        <div
          role="group"
          tabIndex={0}
          aria-label={t("stockDoc.medicines")}
          className="mt-3 overflow-x-auto"
        >
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <th scope="col" className={th}>
                  {t("held.col.product")}
                </th>
                <th scope="col" className={th}>
                  {t("held.col.lot")}
                </th>
                {props.columns.map((c) => (
                  <th
                    key={c.labelKey}
                    scope="col"
                    className={`${th} ${c.right ? "text-right" : ""}`}
                  >
                    {t(c.labelKey)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {props.rows.map((r) => (
                <tr key={r.id} className="border-b border-line/70 odd:bg-slate-50/60">
                  <td className="px-3 py-2.5 align-top font-medium">
                    {r.productName}
                    <span className="block text-xs font-normal text-muted">{r.sku}</span>
                  </td>
                  <td className="px-3 py-2.5 align-top whitespace-nowrap">
                    {r.lotNumber ?? "—"}
                    <span className="flex items-center gap-2 text-xs text-muted tabular-nums">
                      {r.expiryDate
                        ? `${t("held.exp")} ${formatDisplayDate(r.expiryDate)}`
                        : t("stock.noExpiry")}
                      <ExpiryBadge state={r.expiry} />
                    </span>
                  </td>
                  {props.columns.map((c, i) => (
                    <td
                      key={c.labelKey}
                      className={`px-3 py-2.5 align-top ${c.right ? "text-right whitespace-nowrap tabular-nums" : ""}`}
                    >
                      {r.cells[i]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {props.footer}
      </section>
      {props.signatures && (
        <div className="mt-12 hidden justify-between gap-8 text-sm print:flex">
          {props.signatures.map((s) => (
            <p key={s} className="w-56 border-t border-ink pt-1 text-center">
              {s}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/** "12-01-2026 · Rahim", or nothing. */
export const dayAndName = (day: string | null, name: string | null) =>
  day ? [formatDisplayDate(day), name].filter(Boolean).join(" · ") : null;

export const addLinkCls =
  "h-10 rounded-md bg-blue-700 px-4 text-sm leading-10 font-semibold text-white hover:bg-blue-800";
export const plainLinkCls =
  "h-10 rounded-md border border-line bg-white px-4 text-sm leading-10 font-semibold hover:bg-slate-50";
export const noteCls =
  "rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950";
