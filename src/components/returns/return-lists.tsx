import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import type { ListColumn } from "@/components/stock/list-parts";
import { ActionDialog } from "@/components/ui/action-dialog";
import {
  BadDates,
  DataTable,
  FilterForm,
  flatten,
  linkCls,
  ListTotals,
  PageTitle,
  smallLink,
  type SearchParams,
} from "@/components/ui/data-list";
import { formatDisplayDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import type { PaymentMethod } from "@/lib/payments";
import type { ExpiryState } from "@/lib/stock";
import { QuarantineQuery, SaleReturnListQuery } from "@/lib/validation/returns";
import type { StaffContext } from "@/server/auth/context";
import { requireStaff } from "@/server/auth/page-guard";
import {
  canReleaseStock,
  canViewQuarantine,
  listHeld,
  listHoldEvents,
} from "@/server/domain/quarantine";
import { canViewSaleReturns, listSaleReturns } from "@/server/domain/sale-returns-list";

const branchFilter = (ctx: StaffContext, value: string) => ({
  name: "branch",
  label: t("purchases.filter.location"),
  value,
  options: [
    { value: "", label: t("contacts.filter.all") },
    ...ctx.branches.map((b) => ({ value: b.id, label: b.name })),
  ],
});

const RETURN_COLUMNS: ListColumn<SaleReturnListQuery["sort"]>[] = [
  { key: "date", labelKey: "purchases.col.date", sort: "date" },
  { key: "reference", labelKey: "sellReturns.col.reference", sort: "reference" },
  { key: "invoice", labelKey: "sellReturns.col.invoice", sort: "invoice" },
  { key: "customer", labelKey: "sellReturns.col.customer", sort: "customer" },
  { key: "location", labelKey: "purchases.col.location", sort: "location" },
  { key: "units", labelKey: "sellReturns.col.units", sort: null, right: true },
  { key: "total", labelKey: "sellReturns.col.total", sort: "total", right: true },
  { key: "credit", labelKey: "sellReturns.col.credit", sort: null, right: true },
  { key: "refund", labelKey: "sellReturns.col.refund", sort: "refund", right: true },
  { key: "by", labelKey: "sellReturns.col.by", sort: null },
];

/** "List Sell Return": the returns of every sale the user may open. */
export async function SaleReturnsListPage(props: { searchParams: SearchParams }) {
  const ctx = await requireStaff();
  if (!canViewSaleReturns(ctx)) return <Forbidden />;
  const parsed = SaleReturnListQuery.safeParse(flatten(await props.searchParams));
  const defaults = SaleReturnListQuery.parse({});
  const q = parsed.success ? parsed.data : defaults;
  const badDates =
    !parsed.success && parsed.error.issues.some((i) => i.path[0] === "from" || i.path[0] === "to");
  const data = await listSaleReturns(ctx, q);
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <PageTitle title={t("sellReturns.title")} intro={t("sellReturns.intro")} />
      {badDates && <BadDates />}
      <FilterForm
        id="sell-return-filters"
        action="/sales/returns"
        carry={{ q: q.q, pageSize: q.pageSize }}
        filters={[
          branchFilter(ctx, q.branch),
          { name: "from", label: t("purchases.filter.from"), value: q.from },
          { name: "to", label: t("purchases.filter.to"), value: q.to },
        ]}
      />
      <DataTable
        id="sell-returns-table"
        path="/sales/returns"
        exportPath="/api/v1/sale-returns/export"
        q={q}
        defaults={defaults}
        filterKeys={["branch", "from", "to"]}
        columns={RETURN_COLUMNS}
        hasActions
        total={data.total}
        empty={t("sellReturns.empty")}
        rows={data.items.map((r) => ({
          id: r.id,
          cells: [
            <span key="d" className="whitespace-nowrap tabular-nums">
              {formatDisplayDate(r.businessDate)}
            </span>,
            <span key="r" className="font-medium whitespace-nowrap">
              {r.refNo}
            </span>,
            <Link key="i" href={`/sales/${r.saleId}`} className={`whitespace-nowrap ${linkCls}`}>
              {r.invoiceNo}
            </Link>,
            <span key="c">
              {r.customerName}
              {r.customerMobile && (
                <span className="block text-xs text-muted tabular-nums">{r.customerMobile}</span>
              )}
            </span>,
            r.branchName,
            r.units,
            formatTaka(r.total),
            formatTaka(r.creditAmount),
            <span key="f">
              {formatTaka(r.refundAmount)}
              {r.refundMethod && (
                <span className="block text-xs text-muted">
                  {t(`payments.method.${r.refundMethod as PaymentMethod}`)}
                </span>
              )}
            </span>,
            r.createdByName,
          ],
          actions: (
            <Link
              href={`/sales/returns/${r.id}`}
              aria-label={`${t("common.view")} ${r.refNo}`}
              className={smallLink}
            >
              {t("common.view")}
            </Link>
          ),
        }))}
        footer={
          data.total > 0 && (
            <ListTotals
              items={[
                {
                  key: "total",
                  label: t("sellReturns.sum.total"),
                  value: formatTaka(data.grandTotal),
                },
                {
                  key: "refund",
                  label: t("sellReturns.sum.refund"),
                  value: formatTaka(data.refundTotal),
                },
              ]}
            />
          )
        }
      />
    </div>
  );
}

function Lot({
  lot,
  expiry,
  state,
}: {
  lot: string | null;
  expiry: string | null;
  state?: ExpiryState;
}) {
  return (
    <span className="whitespace-nowrap">
      {lot ?? "—"}
      <span
        className={`block text-xs tabular-nums ${state === "expired" ? "font-semibold text-danger" : "text-muted"}`}
      >
        {expiry
          ? `${t(state === "expired" ? "held.expired" : "held.exp")} ${formatDisplayDate(expiry)}`
          : t("held.noExpiry")}
      </span>
    </span>
  );
}

const HELD_COLUMNS: ListColumn<QuarantineQuery["sort"]>[] = [
  { key: "product", labelKey: "held.col.product", sort: "product" },
  { key: "lot", labelKey: "held.col.lot", sort: "expiry" },
  { key: "location", labelKey: "purchases.col.location", sort: "location" },
  { key: "quantity", labelKey: "held.col.quantity", sort: "quantity", right: true },
  { key: "date", labelKey: "held.col.since", sort: "date" },
  { key: "refs", labelKey: "held.col.refs", sort: null },
];
const EVENT_COLUMNS: ListColumn<QuarantineQuery["sort"]>[] = [
  { key: "date", labelKey: "purchases.col.date", sort: "date" },
  { key: "what", labelKey: "held.col.what", sort: null },
  { key: "product", labelKey: "held.col.product", sort: "product" },
  { key: "lot", labelKey: "held.col.lot", sort: "expiry" },
  { key: "location", labelKey: "purchases.col.location", sort: "location" },
  { key: "quantity", labelKey: "sellReturns.col.units", sort: "quantity", right: true },
  { key: "reason", labelKey: "held.col.reason", sort: null },
  { key: "by", labelKey: "sellReturns.col.by", sort: null },
];

const TABLE = {
  path: "/stock/quarantine",
  exportPath: "/api/v1/stock/quarantine/export",
  filterKeys: ["branch", "view", "expiry"],
};

/** D97, D108: medicine that came back from customers, held until someone decides. */
export async function QuarantinePage(props: { searchParams: SearchParams }) {
  const ctx = await requireStaff();
  if (!canViewQuarantine(ctx)) return <Forbidden />;
  const parsed = QuarantineQuery.safeParse(flatten(await props.searchParams));
  const defaults = QuarantineQuery.parse({});
  const q = parsed.success ? parsed.data : defaults;
  const tab = (view: QuarantineQuery["view"], label: string) => (
    <Link
      href={view === "held" ? TABLE.path : `${TABLE.path}?view=${view}`}
      aria-current={q.view === view ? "page" : undefined}
      className={`h-10 rounded-md px-4 text-sm leading-10 font-semibold ${
        q.view === view ? "bg-navy text-white" : "border border-line bg-white hover:bg-slate-50"
      }`}
    >
      {label}
    </Link>
  );
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <PageTitle title={t("held.title")} intro={t("held.intro")}>
        {tab("held", t("held.tab.held"))}
        {tab("history", t("held.tab.history"))}
      </PageTitle>
      <FilterForm
        id="held-filters"
        action={TABLE.path}
        carry={{ q: q.q, pageSize: q.pageSize, view: q.view === "held" ? "" : q.view }}
        filters={[
          branchFilter(ctx, q.branch),
          {
            name: "expiry",
            label: t("held.filter.expiry"),
            value: q.expiry,
            options: [
              { value: "all", label: t("contacts.filter.all") },
              { value: "ok", label: t("held.filter.ok") },
              { value: "expired", label: t("held.filter.expired") },
            ],
          },
        ]}
      />
      {q.view === "held" ? (
        <Held ctx={ctx} q={q} defaults={defaults} />
      ) : (
        <History ctx={ctx} q={q} defaults={defaults} />
      )}
    </div>
  );
}

type ViewProps = { ctx: StaffContext; q: QuarantineQuery; defaults: QuarantineQuery };

async function Held({ ctx, q, defaults }: ViewProps) {
  const data = await listHeld(ctx, q);
  const may = canReleaseStock(ctx);
  return (
    <DataTable
      {...TABLE}
      id="held-table"
      q={q}
      defaults={defaults}
      columns={HELD_COLUMNS}
      hasActions={may}
      total={data.total}
      empty={t("held.empty")}
      rows={data.items.map((r) => {
        const quantity = {
          key: "quantity",
          label: t("held.field.quantity", { unit: r.unitName }),
          required: true,
          inputMode: "numeric" as const,
          max: 7,
        };
        const reason = {
          key: "reason",
          label: t("held.field.reason"),
          required: true,
          max: 300,
          wide: true,
        };
        const what = t("held.what", {
          product: r.productName,
          lot: r.lotNumber ?? t("held.noLot"),
          held: String(r.quantity),
          unit: r.unitName,
          location: r.branchName,
        });
        const action = (kind: "release" | "write_off") => (
          <ActionDialog
            compact
            tone={kind === "release" ? "green" : "red"}
            label={t(`held.${kind}`)}
            name={`${r.productName} ${r.lotNumber ?? ""}`.trim()}
            title={t(`held.${kind}.title`)}
            hint={`${what} ${t(`held.${kind}.hint`)}`}
            submit={t(`held.${kind}`)}
            endpoint="/api/v1/stock/quarantine"
            extra={{ action: kind, branchId: r.branchId, batchId: r.batchId }}
            fields={[quantity, reason]}
            initial={{ quantity: String(r.quantity), reason: "" }}
          />
        );
        return {
          id: `${r.branchId}-${r.batchId}`,
          cells: [
            <span key="p" className="font-medium">
              {r.productName}
              <span className="block text-xs font-normal text-muted">{r.sku}</span>
            </span>,
            <Lot key="l" lot={r.lotNumber} expiry={r.expiryDate} state={r.expiry} />,
            r.branchName,
            `${r.quantity} ${r.unitName}`,
            <span key="s" className="whitespace-nowrap tabular-nums">
              {formatDisplayDate(r.since)}
            </span>,
            r.refs,
          ],
          actions: may && (
            <>
              {r.expiry !== "expired" && action("release")}
              {action("write_off")}
            </>
          ),
        };
      })}
      footer={
        data.total > 0 && (
          <ListTotals items={[{ key: "units", label: t("held.sum"), value: String(data.units) }]} />
        )
      }
    />
  );
}

async function History({ ctx, q, defaults }: ViewProps) {
  const data = await listHoldEvents(ctx, q);
  return (
    <DataTable
      {...TABLE}
      id="held-history-table"
      q={q}
      defaults={defaults}
      columns={EVENT_COLUMNS}
      total={data.total}
      empty={t("held.history.empty")}
      rows={data.items.map((r) => ({
        id: r.id,
        cells: [
          <span key="d" className="whitespace-nowrap tabular-nums">
            {formatDisplayDate(r.date)}
          </span>,
          <span key="w" className="whitespace-nowrap">
            {t(`held.type.${r.type}`)}
            {r.refNo && <span className="block text-xs text-muted">{r.refNo}</span>}
          </span>,
          r.productName,
          <Lot key="l" lot={r.lotNumber} expiry={r.expiryDate} />,
          r.branchName,
          `${r.quantity > 0 ? "+" : ""}${r.quantity} ${r.unitName}`,
          r.reason ?? "—",
          r.byName,
        ],
      }))}
    />
  );
}
