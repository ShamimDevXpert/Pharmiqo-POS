import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Filter,
  FileSpreadsheet,
  FileText,
  Plus,
  Search,
} from "lucide-react";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { PaymentDialog } from "@/components/purchases/payment-dialog";
import { StatusButton } from "@/components/users/status-button";
import { ColumnVisibility } from "@/components/ui/column-visibility";
import { DeleteButton } from "@/components/ui/delete-button";
import { PageSizeSelect } from "@/components/ui/page-size-select";
import { PrintButton } from "@/components/ui/print-button";
import { addedOn, payTermText } from "@/lib/contacts";
import { businessDate, formatDisplayDate } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { ContactListQuery, type ContactSide } from "@/lib/validation/contacts";
import { CustomerPaymentDialog } from "@/components/sales/customer-payment-dialog";
import { requireStaff } from "@/server/auth/page-guard";
import { canReceivePayments } from "@/server/domain/customer-payments";
import { canViewAccounts } from "@/server/domain/opening-balances";
import { customerGroupOptions, listContacts } from "@/server/domain/contacts";
import { canPaySuppliers, supplierDues } from "@/server/domain/supplier-payments";

type Col = { key: string; labelKey: MessageKey; sort: ContactListQuery["sort"] | null };

const SUPPLIER_COLS: Col[] = [
  { key: "code", labelKey: "contacts.col.code", sort: "code" },
  { key: "business", labelKey: "contacts.col.business", sort: "business" },
  { key: "name", labelKey: "contacts.col.name", sort: "name" },
  { key: "email", labelKey: "contacts.col.email", sort: "email" },
  { key: "tax", labelKey: "contacts.col.tax", sort: null },
  { key: "payTerm", labelKey: "contacts.col.payTerm", sort: null },
  { key: "added", labelKey: "contacts.col.added", sort: "added" },
  { key: "address", labelKey: "contacts.col.address", sort: null },
  { key: "mobile", labelKey: "contacts.col.mobile", sort: null },
  { key: "status", labelKey: "contacts.col.status", sort: null },
];
const DUE_COL: Col = { key: "purchaseDue", labelKey: "contacts.col.purchaseDue", sort: null };
const MONEY_COLS = new Set(["creditLimit", "purchaseDue", "saleDue", "advance"]);
const CUSTOMER_COLS: Col[] = [
  { key: "code", labelKey: "contacts.col.code", sort: "code" },
  { key: "name", labelKey: "contacts.col.name", sort: "name" },
  { key: "business", labelKey: "contacts.col.business", sort: "business" },
  { key: "email", labelKey: "contacts.col.email", sort: "email" },
  { key: "tax", labelKey: "contacts.col.tax", sort: null },
  { key: "creditLimit", labelKey: "contacts.col.creditLimit", sort: "creditLimit" },
  { key: "saleDue", labelKey: "contacts.col.saleDue", sort: null },
  { key: "advance", labelKey: "contacts.col.advance", sort: null },
  { key: "payTerm", labelKey: "contacts.col.payTerm", sort: null },
  { key: "group", labelKey: "contacts.col.group", sort: null },
  { key: "added", labelKey: "contacts.col.added", sort: "added" },
  { key: "address", labelKey: "contacts.col.address", sort: null },
  { key: "mobile", labelKey: "contacts.col.mobile", sort: null },
  { key: "status", labelKey: "contacts.col.status", sort: null },
];

/** Suppliers (V01 0:15) and Customers (V01 0:18) lists; one component, two sides. */
export async function ContactsList(props: {
  side: ContactSide;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { side } = props;
  const ctx = await requireStaff();
  if (!ctx.permissions.has(side === "supplier" ? "suppliers.view" : "customers.view")) {
    return <Forbidden />;
  }
  const raw = await props.searchParams;
  const flat = Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const parsed = ContactListQuery.safeParse(flat);
  const q = parsed.success ? parsed.data : ContactListQuery.parse({});
  const [data, groups] = await Promise.all([
    listContacts(ctx, side, q),
    side === "customer" ? customerGroupOptions(ctx) : Promise.resolve([]),
  ]);
  const canManageSide = ctx.permissions.has(
    side === "supplier" ? "suppliers.manage" : "customers.manage",
  );
  const canManage = (type: "supplier" | "customer" | "both") =>
    (type === "customer" || ctx.permissions.has("suppliers.manage")) &&
    (type === "supplier" || ctx.permissions.has("customers.manage"));
  // V01 0:15 "Total Purchase Due": for those who may see purchases, at their own branches.
  const showDue = side === "supplier" && ctx.permissions.has("purchases.view");
  const dues = showDue
    ? await supplierDues(
        ctx,
        data.items.map((c) => c.id),
      )
    : new Map<string, number>();
  const mayPay = showDue && canPaySuppliers(ctx);
  // D89: customer payments are received at one's own open register.
  const mayReceive = side === "customer" && canReceivePayments(ctx);
  const mayLedger = canViewAccounts(ctx);
  const today = formatDisplayDate(businessDate(new Date()));
  const COLUMNS =
    side === "supplier" ? (showDue ? [...SUPPLIER_COLS, DUE_COL] : SUPPLIER_COLS) : CUSTOMER_COLS;
  const base = side === "supplier" ? "/suppliers" : "/customers";
  const prefix = side === "supplier" ? "contacts.suppliers" : "contacts.customers";
  const notice = flat.deleted ? t("contacts.deleted") : null;

  const defaults = ContactListQuery.parse({}) as Record<string, unknown>;
  const link = (over: Record<string, string | number>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...q, ...over })) {
      if (v !== "" && v !== defaults[k]) p.set(k, String(v));
    }
    const s = p.toString();
    return s ? `${base}?${s}` : base;
  };
  const exportHref = (format: "csv" | "xlsx") => {
    const p = new URLSearchParams({ side, format, sort: q.sort, dir: q.dir, status: q.status });
    if (q.q) p.set("q", q.q);
    if (q.group) p.set("group", q.group);
    return `/api/v1/contacts/export?${p.toString()}`;
  };
  const from = data.total === 0 ? 0 : (q.page - 1) * q.pageSize + 1;
  const to = Math.min(q.page * q.pageSize, data.total);
  const pages = Math.max(1, Math.ceil(data.total / q.pageSize));
  const toolBtn =
    "flex h-9 items-center gap-1.5 rounded-md border border-line bg-white px-3 text-sm hover:bg-slate-50";
  const selectCls = "h-10 w-full rounded-md border border-line bg-white px-3 text-sm";
  const tableId = `${side}s-table`;

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-2xl font-semibold text-navy">{t(`${prefix}.title` as MessageKey)}</h1>
        <p className="text-sm text-muted">{t(`${prefix}.subtitle` as MessageKey)}</p>
      </div>
      {notice && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 print:hidden"
        >
          {notice}
        </p>
      )}

      <section
        aria-labelledby={`${side}-filters`}
        className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-5 print:hidden"
      >
        <h2
          id={`${side}-filters`}
          className="flex items-center gap-2 text-base font-semibold text-blue-700"
        >
          <Filter aria-hidden className="size-4" />
          {t("contacts.filters")}
        </h2>
        <form action={base} className="mt-3 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <input type="hidden" name="pageSize" value={q.pageSize} />
          {q.q && <input type="hidden" name="q" value={q.q} />}
          {side === "customer" && (
            <div>
              <label htmlFor={`${side}-group`} className="mb-1 block text-sm font-semibold">
                {t("contacts.filter.group")}
              </label>
              <select
                id={`${side}-group`}
                name="group"
                defaultValue={q.group}
                className={selectCls}
              >
                <option value="">{t("contacts.filter.all")}</option>
                <option value="none">{t("contacts.filter.none")}</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label htmlFor={`${side}-status`} className="mb-1 block text-sm font-semibold">
              {t("contacts.filter.status")}
            </label>
            <select
              id={`${side}-status`}
              name="status"
              defaultValue={q.status}
              className={selectCls}
            >
              <option value="all">{t("contacts.filter.all")}</option>
              <option value="active">{t("contacts.status.active")}</option>
              <option value="inactive">{t("contacts.status.inactive")}</option>
            </select>
          </div>
          <div>
            <button
              type="submit"
              className="h-10 rounded-md bg-navy px-4 text-sm font-semibold text-white"
            >
              {t("contacts.filter.apply")}
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-xl border border-line border-t-4 border-t-brand-blue bg-white p-4 shadow-sm sm:p-5 print:border-0 print:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-navy">{t(`${prefix}.all` as MessageKey)}</h2>
          {canManageSide && (
            <Link
              href={`${base}/new`}
              className="flex h-10 items-center gap-1.5 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 print:hidden"
            >
              <Plus aria-hidden className="size-4" />
              {t("contacts.add")}
            </Link>
          )}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3 print:hidden">
          <PageSizeSelect value={q.pageSize} />
          <div className="flex flex-wrap gap-2">
            <a href={exportHref("csv")} className={toolBtn}>
              <FileText aria-hidden className="size-4" />
              {t("common.exportCsv")}
            </a>
            <a href={exportHref("xlsx")} className={toolBtn}>
              <FileSpreadsheet aria-hidden className="size-4" />
              {t("common.exportExcel")}
            </a>
            <PrintButton />
            <ColumnVisibility
              tableId={tableId}
              columns={COLUMNS.map((c) => ({ key: c.key, label: t(c.labelKey) }))}
            />
          </div>
          <form
            action={base}
            className="flex basis-full flex-wrap justify-end gap-2 2xl:flex-1 2xl:basis-auto"
            role="search"
          >
            <input type="hidden" name="pageSize" value={q.pageSize} />
            {q.status !== "all" && <input type="hidden" name="status" value={q.status} />}
            {q.group && <input type="hidden" name="group" value={q.group} />}
            <label className="sr-only" htmlFor={`${side}-q`}>
              {t("common.search")}
            </label>
            <input
              id={`${side}-q`}
              name="q"
              type="search"
              defaultValue={q.q}
              placeholder={`${t("common.search")} …`}
              className="h-9 w-full min-w-0 rounded-md border border-line px-3 text-sm sm:w-56"
            />
            <button
              type="submit"
              className="flex h-9 items-center gap-1.5 rounded-md bg-navy px-3 text-sm font-semibold text-white"
            >
              <Search aria-hidden className="size-4" />
              {t("common.search")}
            </button>
          </form>
        </div>
        <p className="mt-2 text-xs text-muted print:hidden">{t("agents.pdfHint")}</p>

        <div id={tableId} className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[1280px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <th scope="col" className="px-3 py-2.5 font-semibold print:hidden">
                  {t("common.actions")}
                </th>
                {COLUMNS.map((c) => {
                  const active = q.sort === c.sort;
                  const Icon = !active ? ArrowUpDown : q.dir === "asc" ? ArrowUp : ArrowDown;
                  return (
                    <th
                      key={c.key}
                      data-col={c.key}
                      scope="col"
                      aria-sort={
                        active ? (q.dir === "asc" ? "ascending" : "descending") : undefined
                      }
                      className={`px-3 py-2.5 font-semibold ${MONEY_COLS.has(c.key) ? "text-right" : ""}`}
                    >
                      {c.sort ? (
                        <Link
                          href={link({
                            sort: c.sort,
                            dir: active && q.dir === "asc" ? "desc" : "asc",
                            page: 1,
                          })}
                          className="inline-flex items-center gap-1 hover:text-blue-700"
                        >
                          {t(c.labelKey)}
                          <Icon aria-hidden className="size-3.5 text-muted print:hidden" />
                        </Link>
                      ) : (
                        t(c.labelKey)
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {data.items.length === 0 && (
                <tr>
                  <td colSpan={COLUMNS.length + 1} className="px-3 py-8 text-center text-muted">
                    {t("common.noRows")}
                  </td>
                </tr>
              )}
              {data.items.map((c) => {
                const manage = canManage(c.type) && !c.isDefault;
                const cells: Record<string, React.ReactNode> = {
                  code: <span className="whitespace-nowrap">{c.code}</span>,
                  business: c.businessName,
                  name: (
                    <>
                      {c.name}
                      {c.isDefault && (
                        <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700">
                          {t("contacts.walkIn")}
                        </span>
                      )}
                    </>
                  ),
                  email: <span className="break-all">{c.email}</span>,
                  tax: c.taxNumber,
                  creditLimit:
                    c.creditLimit === null ? t("contacts.noLimit") : formatTaka(c.creditLimit),
                  payTerm: payTermText(c.payTermValue, c.payTermUnit),
                  purchaseDue: formatTaka(dues.get(c.id) ?? 0),
                  saleDue: c.isDefault ? "—" : formatTaka(c.due ?? 0),
                  advance: c.isDefault ? "—" : formatTaka(c.advance ?? 0),
                  group: c.customerGroupName,
                  added: <span className="tabular-nums">{addedOn(c.createdAt)}</span>,
                  address: c.address,
                  mobile: <span className="tabular-nums">{c.mobile}</span>,
                  status: (
                    <span
                      className={`rounded px-1.5 py-0.5 text-xs font-semibold ${c.isActive ? "bg-emerald-50 text-emerald-800" : "bg-slate-200 text-slate-700"}`}
                    >
                      {c.isActive ? t("contacts.status.active") : t("contacts.status.inactive")}
                    </span>
                  ),
                };
                return (
                  <tr key={c.id} className="border-b border-line/70 odd:bg-slate-50/60">
                    <td className="px-3 py-2 align-top print:hidden">
                      <div className="flex flex-nowrap gap-1.5 whitespace-nowrap">
                        <Link
                          href={`${base}/${c.id}`}
                          aria-label={`${t("common.view")} ${c.displayName}`}
                          className="h-8 rounded-md bg-slate-600 px-2.5 text-xs leading-8 font-semibold text-white hover:bg-slate-700"
                        >
                          {t("common.view")}
                        </Link>
                        {mayLedger && !c.isDefault && (
                          <Link
                            href={`${base}/${c.id}/ledger`}
                            aria-label={`${t("ledger.open")}: ${c.displayName}`}
                            className="h-8 rounded-md bg-navy px-2.5 text-xs leading-8 font-semibold text-white hover:opacity-90"
                          >
                            {t("ledger.open")}
                          </Link>
                        )}
                        {manage && (
                          <Link
                            href={`${base}/${c.id}/edit`}
                            aria-label={`${t("common.edit")} ${c.displayName}`}
                            className="h-8 rounded-md bg-blue-700 px-2.5 text-xs leading-8 font-semibold text-white hover:bg-blue-800"
                          >
                            {t("common.edit")}
                          </Link>
                        )}
                        {mayPay && (dues.get(c.id) ?? 0) > 0 && (
                          <PaymentDialog
                            compact
                            endpoint={`/api/v1/contacts/${c.id}/supplier-payments`}
                            name={c.displayName}
                            kind="supplier"
                            drawer={ctx.permissions.has("pos.sell")}
                            due={dues.get(c.id) ?? 0}
                            today={today}
                          />
                        )}
                        {mayReceive && !c.isDefault && (
                          <CustomerPaymentDialog
                            compact
                            customer={{
                              id: c.id,
                              name: c.displayName,
                              due: c.due ?? 0,
                              advance: c.advance ?? 0,
                            }}
                          />
                        )}
                        {manage && (
                          <StatusButton
                            id={c.id}
                            name={c.displayName}
                            active={c.isActive}
                            updatedAt={c.updatedAt}
                            endpoint={`/api/v1/contacts/${c.id}/status`}
                            offLabel={t("contacts.deactivate")}
                            onLabel={t("contacts.activate")}
                            confirmText={t("contacts.deactivateConfirm", { name: c.displayName })}
                          />
                        )}
                        {manage && (
                          <DeleteButton
                            id={c.id}
                            name={c.displayName}
                            endpoint={`/api/v1/contacts/${c.id}`}
                            confirmText={t("contacts.deleteConfirm", { name: c.displayName })}
                            afterHref={`${base}?deleted=1`}
                          />
                        )}
                      </div>
                    </td>
                    {COLUMNS.map((col) => (
                      <td
                        key={col.key}
                        data-col={col.key}
                        className={`px-3 py-2.5 align-top ${MONEY_COLS.has(col.key) ? "text-right tabular-nums" : ""} ${col.key === "name" || col.key === "business" ? "font-medium" : ""}`}
                      >
                        {cells[col.key]}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm print:hidden">
          <p className="text-muted">
            {t("common.showing", { from: String(from), to: String(to), total: String(data.total) })}
          </p>
          <nav aria-label="Pagination" className="flex items-center gap-1">
            {q.page > 1 ? (
              <Link
                href={link({ page: q.page - 1 })}
                className="h-9 rounded-md border border-line px-3 leading-9"
              >
                {t("common.previous")}
              </Link>
            ) : (
              <span
                aria-disabled="true"
                className="h-9 rounded-md border border-line bg-slate-50 px-3 leading-9 text-slate-500"
              >
                {t("common.previous")}
              </span>
            )}
            <span className="h-9 rounded-md bg-blue-700 px-3 leading-9 font-semibold text-white">
              {q.page} / {pages}
            </span>
            {q.page < pages ? (
              <Link
                href={link({ page: q.page + 1 })}
                className="h-9 rounded-md border border-line px-3 leading-9"
              >
                {t("common.next")}
              </Link>
            ) : (
              <span
                aria-disabled="true"
                className="h-9 rounded-md border border-line bg-slate-50 px-3 leading-9 text-slate-500"
              >
                {t("common.next")}
              </span>
            )}
          </nav>
        </div>
      </section>
    </div>
  );
}
