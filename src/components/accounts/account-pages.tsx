import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { PaymentDialog, ReversePaymentButton } from "@/components/purchases/payment-dialog";
import { CustomerPaymentDialog } from "@/components/sales/customer-payment-dialog";
import { ListPager, listLinker, type ListColumn } from "@/components/stock/list-parts";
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
import { PrintButton } from "@/components/ui/print-button";
import type { OpeningSide } from "@/lib/accounts";
import { businessDate, formatDisplayDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { PAYMENT_METHODS, type PaymentMethod } from "@/lib/payments";
import { BalanceListQuery, LedgerQuery, OpeningListQuery } from "@/lib/validation/accounts";
import type { StaffContext } from "@/server/auth/context";
import { requireStaffWith } from "@/server/auth/page-guard";
import {
  accountsOverview,
  contactBalance,
  contactLedger,
  listBalances,
  type AccountSide,
  type Ledger,
} from "@/server/domain/accounts";
import { canReceivePayments } from "@/server/domain/customer-payments";
import { DomainError } from "@/server/domain/errors";
import {
  canManageAccounts,
  listOpeningBalances,
  openingContacts,
} from "@/server/domain/opening-balances";
import { canViewAllSales } from "@/server/domain/sales";
import { canPaySuppliers } from "@/server/domain/supplier-payments";
import { idOr404 } from "@/server/http/ids";
import { OpeningBalanceDialog } from "./opening-balance-dialog";

const card = "rounded-xl border border-line bg-white p-4 shadow-sm sm:p-5";
const ledgerHref = (side: AccountSide, id: string) => `/${side}s/${id}/ledger`;
const today = () => formatDisplayDate(businessDate(new Date()));

/** Dues and advances of the whole business at a glance. */
export async function AccountsPage() {
  const ctx = await requireStaffWith("accounts.view");
  if (!ctx) return <Forbidden />;
  const o = await accountsOverview(ctx);
  const tiles = [
    [
      "customer-due",
      "/accounts/customers?show=due",
      "accounts.tile.customerDue",
      o.customer.due,
      o.customer.dueCount,
      "bg-blue-700",
    ],
    [
      "customer-credit",
      "/accounts/customers?show=credit",
      "accounts.tile.customerCredit",
      o.customer.credit,
      o.customer.creditCount,
      "bg-emerald-700",
    ],
    [
      "supplier-due",
      "/accounts/suppliers?show=due",
      "accounts.tile.supplierDue",
      o.supplier.due,
      o.supplier.dueCount,
      "bg-red-700",
    ],
    [
      "supplier-credit",
      "/accounts/suppliers?show=credit",
      "accounts.tile.supplierCredit",
      o.supplier.credit,
      o.supplier.creditCount,
      "bg-navy",
    ],
  ] as const;
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <PageTitle title={t("accounts.title")} intro={t("accounts.intro")} />
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map(([key, href, label, amount, count, tone]) => (
          <li key={key} className="min-w-0">
            <Link
              href={href}
              className={`block h-full rounded-xl p-4 text-white shadow-sm hover:opacity-95 ${tone}`}
            >
              <span className="block text-sm font-medium">{t(label)}</span>
              <span
                data-tile={key}
                className="mt-1 block text-2xl font-semibold break-words tabular-nums"
              >
                {formatTaka(amount)}
              </span>
              <span className="mt-1 block text-xs">
                {t("accounts.tile.count", { count: String(count) })}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {(["customer", "supplier"] as const).map((side) => (
          <section key={side} aria-labelledby={`top-${side}`} className={`min-w-0 ${card}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id={`top-${side}`} className="text-lg font-semibold text-navy">
                {t(`accounts.top.${side}`)}
              </h2>
              <Link href={`/accounts/${side}s`} className={`text-sm font-semibold ${linkCls}`}>
                {t(`accounts.all.${side}`)}
              </Link>
            </div>
            {o[side].top.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted">
                {t(`accounts.top.none.${side}`)}
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-line/70 text-sm">
                {o[side].top.map((r) => (
                  <li key={r.id} className="flex justify-between gap-3 py-2.5">
                    <Link
                      href={ledgerHref(side, r.id)}
                      className={`min-w-0 break-words ${linkCls}`}
                    >
                      {r.name}
                    </Link>
                    <span className="font-semibold tabular-nums">{formatTaka(r.due)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

const BALANCE_COLUMNS = (side: AccountSide): ListColumn<BalanceListQuery["sort"]>[] => [
  {
    key: "name",
    labelKey: side === "customer" ? "accounts.col.customer" : "accounts.col.supplier",
    sort: "name",
  },
  { key: "code", labelKey: "contacts.col.code", sort: "code" },
  { key: "mobile", labelKey: "contacts.field.mobile", sort: null },
  { key: "due", labelKey: "accounts.col.due", sort: "due", right: true },
  {
    key: "credit",
    labelKey: side === "customer" ? "accounts.col.advance" : "accounts.col.refundDue",
    sort: "credit",
    right: true,
  },
  { key: "net", labelKey: "accounts.col.net", sort: "net", right: true },
];

/** Customer dues / Supplier dues. */
export async function BalancesPage(props: { side: AccountSide; searchParams: SearchParams }) {
  const ctx = await requireStaffWith("accounts.view");
  if (!ctx) return <Forbidden />;
  const { side } = props;
  const parsed = BalanceListQuery.safeParse(flatten(await props.searchParams));
  const defaults = BalanceListQuery.parse({});
  const q = parsed.success ? parsed.data : defaults;
  const data = await listBalances(ctx, side, q);
  const path = `/accounts/${side}s`;
  const receive = side === "customer" && canReceivePayments(ctx);
  const pay = side === "supplier" && canPaySuppliers(ctx);
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <PageTitle title={t(`accounts.dues.${side}`)} intro={t(`accounts.dues.${side}.intro`)} />
      <FilterForm
        id="balance-filters"
        action={path}
        carry={{ q: q.q, pageSize: q.pageSize }}
        filters={[
          {
            name: "show",
            label: t("accounts.filter.show"),
            value: q.show,
            options: [
              { value: "open", label: t("accounts.show.open") },
              { value: "due", label: t("accounts.show.due") },
              { value: "credit", label: t(`accounts.show.credit.${side}`) },
              { value: "all", label: t("contacts.filter.all") },
            ],
          },
        ]}
      />
      <DataTable
        id={`${side}-balances`}
        path={path}
        exportPath={`/api/v1/accounts/${side}s/export`}
        q={q}
        defaults={defaults}
        filterKeys={["show"]}
        columns={BALANCE_COLUMNS(side)}
        hasActions
        total={data.total}
        empty={t(`accounts.dues.${side}.empty`)}
        rows={data.items.map((r) => ({
          id: r.id,
          cells: [
            <span key="n" className="font-medium">
              {r.name}
            </span>,
            r.code,
            r.mobile ?? "—",
            <span key="d" className={r.due > 0 ? "font-semibold" : ""}>
              {formatTaka(r.due)}
            </span>,
            formatTaka(r.credit),
            formatTaka(r.net),
          ],
          actions: (
            <>
              <Link
                href={ledgerHref(side, r.id)}
                aria-label={`${t("ledger.open")}: ${r.name}`}
                className={smallLink}
              >
                {t("ledger.open")}
              </Link>
              {receive && (
                <CustomerPaymentDialog
                  compact
                  customer={{ id: r.id, name: r.name, due: r.due, advance: r.credit }}
                />
              )}
              {pay && r.due > 0 && (
                <PaymentDialog
                  compact
                  kind="supplier"
                  endpoint={`/api/v1/contacts/${r.id}/supplier-payments`}
                  name={r.name}
                  due={r.due}
                  today={today()}
                  drawer={ctx.permissions.has("pos.sell")}
                />
              )}
            </>
          ),
        }))}
        footer={
          data.total > 0 && (
            <ListTotals
              items={[
                { key: "due", label: t("accounts.sum.due"), value: formatTaka(data.dueTotal) },
                {
                  key: "credit",
                  label: t(side === "customer" ? "accounts.sum.advance" : "accounts.sum.refundDue"),
                  value: formatTaka(data.creditTotal),
                },
              ]}
            />
          )
        }
      />
    </div>
  );
}

const OPENING_COLUMNS: ListColumn<OpeningListQuery["sort"]>[] = [
  { key: "date", labelKey: "purchases.col.date", sort: "date" },
  { key: "reference", labelKey: "purchases.col.reference", sort: "reference" },
  { key: "contact", labelKey: "openings.col.contact", sort: "contact" },
  { key: "side", labelKey: "openings.col.side", sort: null },
  { key: "location", labelKey: "purchases.col.location", sort: "location" },
  { key: "amount", labelKey: "openings.col.amount", sort: "amount", right: true },
  { key: "due", labelKey: "openings.col.due", sort: "due", right: true },
  { key: "note", labelKey: "openings.col.note", sort: null },
];

const branchOptions = (ctx: StaffContext) =>
  ctx.branches.map((b) => ({ value: b.id, label: b.name }));

/** D110: what was owed before Pharmiqo was used. */
export async function OpeningBalancesPage(props: { searchParams: SearchParams }) {
  const ctx = await requireStaffWith("accounts.view");
  if (!ctx) return <Forbidden />;
  const parsed = OpeningListQuery.safeParse(flatten(await props.searchParams));
  const defaults = OpeningListQuery.parse({});
  const q = parsed.success ? parsed.data : defaults;
  const manage = canManageAccounts(ctx) && ctx.branches.length > 0;
  const [data, contacts] = await Promise.all([
    listOpeningBalances(ctx, q),
    manage ? openingContacts(ctx) : Promise.resolve([]),
  ]);
  const add = (side: OpeningSide) => (
    <OpeningBalanceDialog
      side={side}
      label={t(`openings.add.${side}`)}
      contacts={contacts
        .filter((c) => c.type !== (side === "customer_due" ? "supplier" : "customer"))
        .map((c) => ({ value: c.id, label: `${c.name} (${c.code})` }))}
      branches={branchOptions(ctx)}
      branchId={ctx.currentBranch?.id ?? ""}
      today={today()}
    />
  );
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <PageTitle title={t("openings.title")} intro={t("openings.intro")}>
        {manage && (
          <>
            {add("customer_due")}
            {add("supplier_due")}
          </>
        )}
      </PageTitle>
      <FilterForm
        id="opening-filters"
        action="/accounts/opening-balances"
        carry={{ q: q.q, pageSize: q.pageSize }}
        filters={[
          {
            name: "side",
            label: t("openings.col.side"),
            value: q.side,
            options: [
              { value: "all", label: t("contacts.filter.all") },
              { value: "customer_due", label: t("openings.side.customer_due") },
              { value: "supplier_due", label: t("openings.side.supplier_due") },
            ],
          },
          {
            name: "branch",
            label: t("purchases.filter.location"),
            value: q.branch,
            options: [{ value: "", label: t("contacts.filter.all") }, ...branchOptions(ctx)],
          },
          {
            name: "status",
            label: t("contacts.filter.status"),
            value: q.status,
            options: (["all", "unpaid", "paid", "reversed"] as const).map((s) => ({
              value: s,
              label: s === "all" ? t("contacts.filter.all") : t(`openings.status.${s}`),
            })),
          },
        ]}
      />
      <DataTable
        id="openings-table"
        path="/accounts/opening-balances"
        exportPath="/api/v1/accounts/opening-balances/export"
        q={q}
        defaults={defaults}
        filterKeys={["side", "branch", "status"]}
        columns={OPENING_COLUMNS}
        hasActions={manage}
        total={data.total}
        empty={t("openings.empty")}
        rows={data.items.map((r) => ({
          id: r.id,
          cells: [
            <span key="d" className="whitespace-nowrap tabular-nums">
              {formatDisplayDate(r.balanceDate)}
            </span>,
            <span key="r" className="font-medium whitespace-nowrap">
              {r.refNo}
              {r.reversed && (
                <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-xs font-semibold text-slate-800">
                  {t("payments.reversed")}
                </span>
              )}
            </span>,
            <Link
              key="c"
              href={ledgerHref(r.side === "customer_due" ? "customer" : "supplier", r.contactId)}
              className={linkCls}
            >
              {r.contactName}
            </Link>,
            t(`openings.side.${r.side}`),
            r.branchName,
            formatTaka(r.amount),
            formatTaka(r.due),
            r.note ?? "—",
          ],
          actions: manage && !r.reversed && r.paid === 0 && (
            <ReversePaymentButton
              id={r.id}
              amount={r.amount}
              paidOn={formatDisplayDate(r.balanceDate)}
              endpoint={`/api/v1/accounts/opening-balances/${r.id}/reverse`}
              whatKey="openings.reverse.what"
              titleKey="openings.reverse.title"
              confirmKey="openings.reverse.confirm"
            />
          ),
        }))}
      />
    </div>
  );
}

function documentLink(ctx: StaffContext, r: Ledger["rows"][number]): string | null {
  if (!r.link) return null;
  const { to, id } = r.link;
  if (to === "sale") return canViewAllSales(ctx) ? `/sales/${id}` : null;
  if (to === "sale_return") return canViewAllSales(ctx) ? `/sales/returns/${id}` : null;
  if (!ctx.permissions.has("purchases.view")) return null;
  return to === "purchase" ? `/purchases/${id}` : `/purchase-returns/${id}`;
}

/** D113: the account of one customer or supplier, entry by entry. */
export async function LedgerPage(props: {
  side: AccountSide;
  id: string;
  searchParams: SearchParams;
}) {
  const ctx = await requireStaffWith("accounts.view");
  if (!ctx) return <Forbidden />;
  const { side } = props;
  const parsed = LedgerQuery.safeParse(flatten(await props.searchParams));
  const defaults = LedgerQuery.parse({});
  const q = parsed.success ? parsed.data : defaults;
  let ledger: Ledger;
  try {
    ledger = await contactLedger(ctx, side, idOr404(props.id, ""), q);
  } catch (err) {
    if (err instanceof DomainError && err.status === 404) notFound();
    throw err;
  }
  const { contact: c } = ledger;
  const balance = await contactBalance(ctx, side, c.id);
  const manage = canManageAccounts(ctx) && ctx.branches.length > 0;
  const path = ledgerHref(side, c.id);
  const link = listLinker(path, q, defaults);
  const rows = ledger.rows.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
  const exportHref = (format: string) => {
    const p = new URLSearchParams({ format });
    if (q.from) p.set("from", q.from);
    if (q.to) p.set("to", q.to);
    return `/api/v1/accounts/${side}s/${c.id}/ledger?${p.toString()}`;
  };
  const tool =
    "h-9 rounded-md border border-line bg-white px-3 text-sm leading-9 hover:bg-slate-50";
  const canReverse = side === "supplier" && canPaySuppliers(ctx);
  const figures = [
    ["brought", t("ledger.broughtForward"), ledger.broughtForward],
    ["added", t(`ledger.sum.added.${side}`), ledger.added],
    ["taken", t(`ledger.sum.taken.${side}`), ledger.taken],
    ["closing", t("ledger.sum.closing"), ledger.closing],
  ] as const;
  const period =
    q.from || q.to
      ? t("ledger.period", {
          from: q.from ? formatDisplayDate(q.from) : "…",
          to: q.to ? formatDisplayDate(q.to) : today(),
        })
      : t("ledger.period.all", { to: today() });
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <PageTitle
        title={t(`ledger.title.${side}`, { name: c.name })}
        intro={[c.code, c.mobile, c.address].filter(Boolean).join(" · ")}
      >
        {side === "customer" && canReceivePayments(ctx) && (
          <CustomerPaymentDialog
            customer={{ id: c.id, name: c.name, due: balance.due, advance: balance.credit }}
          />
        )}
        {side === "customer" &&
          canManageAccounts(ctx) &&
          canReceivePayments(ctx) &&
          balance.credit > 0 && (
            <ActionDialog
              label={t("advanceRefund.button")}
              name={c.name}
              title={t("advanceRefund.title", { name: c.name })}
              hint={t("advanceRefund.hint", { amount: formatTaka(balance.credit) })}
              submit={t("advanceRefund.submit")}
              endpoint={`/api/v1/contacts/${c.id}/advance-refunds`}
              fields={[
                {
                  key: "amount",
                  label: t("payments.field.amount"),
                  required: true,
                  inputMode: "decimal",
                  max: 14,
                },
                {
                  key: "method",
                  label: t("payments.field.method"),
                  type: "select",
                  options: PAYMENT_METHODS.map((m) => ({
                    value: m,
                    label: t(`payments.method.${m}`),
                  })),
                },
                { key: "reference", label: t("payments.field.reference"), max: 60 },
                { key: "note", label: t("payments.field.note"), max: 300 },
              ]}
              initial={{
                amount: formatTaka(balance.credit, { symbol: false }).replaceAll(",", ""),
                method: "cash",
                reference: "",
                note: "",
              }}
            />
          )}
        {side === "supplier" && canPaySuppliers(ctx) && balance.due > 0 && (
          <PaymentDialog
            kind="supplier"
            endpoint={`/api/v1/contacts/${c.id}/supplier-payments`}
            name={c.name}
            due={balance.due}
            today={today()}
            drawer={ctx.permissions.has("pos.sell")}
          />
        )}
        {manage && (
          <OpeningBalanceDialog
            side={side === "customer" ? "customer_due" : "supplier_due"}
            label={t("openings.add")}
            contact={{ id: c.id, name: c.name }}
            branches={branchOptions(ctx)}
            branchId={ctx.currentBranch?.id ?? ""}
            today={today()}
          />
        )}
      </PageTitle>
      {!parsed.success && <BadDates />}
      <FilterForm
        id="ledger-filters"
        action={path}
        carry={{ pageSize: q.pageSize }}
        filters={[
          { name: "from", label: t("purchases.filter.from"), value: q.from },
          { name: "to", label: t("purchases.filter.to"), value: q.to },
        ]}
      />
      <section className={`min-w-0 ${card} print:border-0 print:shadow-none`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-semibold text-navy">{period}</p>
          <div className="flex flex-wrap gap-2 print:hidden">
            <a href={exportHref("csv")} className={tool}>
              {t("common.exportCsv")}
            </a>
            <a href={exportHref("xlsx")} className={tool}>
              {t("common.exportExcel")}
            </a>
            <PrintButton />
          </div>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {figures.map(([key, label, value]) => (
            <div
              key={key}
              className={`min-w-0 rounded-lg px-3 py-2.5 ${key === "closing" ? "bg-navy text-white" : "bg-slate-100"}`}
            >
              <dt className="text-xs">{label}</dt>
              <dd data-ledger={key} className="mt-0.5 font-semibold break-words tabular-nums">
                {formatTaka(value)}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-muted">
          {t(`ledger.meaning.${side}`)}
          {ledger.partial && ` ${t("ledger.partial")}`}
        </p>
        <div
          id="ledger-table"
          role="group"
          tabIndex={0}
          aria-label={t("ledger.open")}
          className="mt-3 overflow-x-auto"
        >
          <table className="w-full min-w-[820px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                {(
                  [
                    ["purchases.col.date", false],
                    ["ledger.col.entry", false],
                    ["purchases.col.reference", false],
                    ["purchases.col.location", false],
                    ["ledger.col.added", true],
                    ["ledger.col.taken", true],
                    ["ledger.col.balance", true],
                  ] as const
                ).map(([key, right]) => (
                  <th
                    key={key}
                    scope="col"
                    className={`px-3 py-2.5 font-semibold ${right ? "text-right" : ""}`}
                  >
                    {t(key)}
                  </th>
                ))}
                {canReverse && (
                  <th scope="col" className="px-3 py-2.5 font-semibold print:hidden">
                    {t("common.actions")}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {q.from && q.page === 1 && (
                <tr data-kind="brought" className="border-b border-line/70 bg-slate-50 font-medium">
                  <td className="px-3 py-2.5 tabular-nums">{formatDisplayDate(q.from)}</td>
                  <td className="px-3 py-2.5" colSpan={5}>
                    {t("ledger.broughtForward")}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatTaka(ledger.broughtForward)}
                  </td>
                  {canReverse && <td className="print:hidden" />}
                </tr>
              )}
              {ledger.rows.length === 0 && (
                <tr>
                  <td colSpan={canReverse ? 8 : 7} className="px-3 py-10 text-center text-muted">
                    {t("ledger.empty")}
                  </td>
                </tr>
              )}
              {rows.map((r, i) => {
                const href = documentLink(ctx, r);
                return (
                  <tr key={i} data-kind={r.kind} className="border-b border-line/70 align-top">
                    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                      {formatDisplayDate(r.date)}
                    </td>
                    <td className="px-3 py-2.5">
                      {t(`ledger.kind.${r.kind}`)}
                      {r.method && ` (${t(`payments.method.${r.method as PaymentMethod}`)})`}
                      {r.note && <span className="block text-xs text-muted">{r.note}</span>}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {href ? (
                        <Link href={href} className={linkCls}>
                          {r.refNo}
                        </Link>
                      ) : (
                        (r.refNo ?? "—")
                      )}
                    </td>
                    <td className="px-3 py-2.5">{r.branchName ?? "—"}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {r.amount > 0 ? formatTaka(r.amount) : ""}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {r.amount < 0 ? formatTaka(-r.amount) : ""}
                    </td>
                    <td className="px-3 py-2.5 text-right font-medium tabular-nums">
                      {formatTaka(r.balance)}
                    </td>
                    {canReverse && (
                      <td className="px-3 py-2 print:hidden">
                        {r.paymentId && (
                          <ReversePaymentButton
                            id={r.paymentId}
                            amount={-r.amount}
                            paidOn={formatDisplayDate(r.date)}
                          />
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <ListPager page={q.page} pageSize={q.pageSize} total={ledger.rows.length} link={link} />
      </section>
    </div>
  );
}
