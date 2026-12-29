import { Filter } from "lucide-react";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { CloseRegisterButton, OpenRegisterForm } from "@/components/registers/register-forms";
import { ListPager, listLinker, SortHeaders, type ListColumn } from "@/components/stock/list-parts";
import { PageSizeSelect } from "@/components/ui/page-size-select";
import { RegisterPaymentsPanel, RegisterSales } from "@/components/sales/sale-pages";
import { PrintButton } from "@/components/ui/print-button";
import { formatDisplayDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { cashState, hoursOpen, LONG_SHIFT_HOURS, type RegisterStatus } from "@/lib/registers";
import { RegisterListQuery } from "@/lib/validation/registers";
import { requireStaff } from "@/server/auth/page-guard";
import { idOr404 } from "@/server/http/ids";
import { DomainError } from "@/server/domain/errors";
import {
  canManageRegisters,
  canSeeRegisters,
  canUseRegister,
  currentRegister,
  getRegister,
  listRegisters,
  registerUsers,
  type Register,
} from "@/server/domain/registers";

type Raw = Record<string, string | string[] | undefined>;
const flatten = (raw: Raw) =>
  Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
const card =
  "rounded-xl border border-line border-t-4 border-t-brand-blue bg-white p-4 shadow-sm sm:p-5 print:border-0 print:shadow-none";
const badge = "rounded px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap";
const notice =
  "rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 print:hidden";

export function RegisterStatusBadge({ status }: { status: RegisterStatus }) {
  return (
    <span
      className={`${badge} ${status === "open" ? "bg-emerald-50 text-emerald-800" : "bg-slate-200 text-slate-800"}`}
    >
      {t(`registers.status.${status}`)}
    </span>
  );
}

/** "Short by ৳20.00", "Over by ৳0.01" or "Exact"; a dash while the register is open. */
function Difference({ value }: { value: number | null }) {
  if (value === null) return <>—</>;
  const state = cashState(value);
  return (
    <span className={state === "short" ? "font-semibold text-danger" : ""}>
      {state === "exact"
        ? t("registers.state.exact")
        : t(`registers.state.${state}`, { amount: formatTaka(Math.abs(value)) })}
    </span>
  );
}

/** S22 Register Details: who, where, when and the cash figures. */
function Details({ r, canClose }: { r: Register; canClose: boolean }) {
  const period = r.closedAt
    ? t("registers.period.closed", {
        from: formatDisplayDateTime(new Date(r.openedAt)),
        to: formatDisplayDateTime(new Date(r.closedAt)),
      })
    : t("registers.period.open", { from: formatDisplayDateTime(new Date(r.openedAt)) });
  const facts: [MessageKey, React.ReactNode][] = [
    ["registers.field.location", r.branchName],
    ["registers.col.user", r.openedByName],
    ["registers.col.opened", formatDisplayDateTime(new Date(r.openedAt))],
    ...(r.openingNote
      ? ([["registers.field.note", r.openingNote]] as [MessageKey, React.ReactNode][])
      : []),
    ...(r.closedAt
      ? ([
          ["registers.col.closed", formatDisplayDateTime(new Date(r.closedAt))],
          ["registers.closedBy", r.closedByName],
          ...(r.closingNote ? [["registers.closingNote", r.closingNote]] : []),
        ] as [MessageKey, React.ReactNode][])
      : []),
  ];
  const money: [string, MessageKey, React.ReactNode][] = [
    ["opening", "registers.col.opening", formatTaka(r.openingCash)],
    ["cashSales", "registers.cashSales", formatTaka(r.cashSales)],
    ["cashReceipts", "registers.cashReceipts", formatTaka(r.cashReceipts)],
    ["cashRefunds", "registers.cashRefunds", `- ${formatTaka(r.cashRefunds)}`],
    ["cashAdvances", "registers.cashAdvances", `- ${formatTaka(r.cashAdvances)}`],
    ["cashSuppliers", "registers.cashSuppliers", `- ${formatTaka(r.cashSuppliers)}`],
    [
      "expected",
      r.status === "open" ? "registers.expected" : "registers.expectedAtClose",
      formatTaka(r.expectedCash),
    ],
    ...(r.countedCash !== null
      ? ([
          ["counted", "registers.col.counted", formatTaka(r.countedCash)],
          ["difference", "registers.difference", <Difference key="d" value={r.difference} />],
          ["cardSlips", "registers.field.cardSlips", String(r.cardSlips)],
          ["cheques", "registers.field.cheques", String(r.cheques)],
        ] as [string, MessageKey, React.ReactNode][])
      : []),
  ];
  return (
    <section className={card} aria-labelledby="register-details">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="register-details" className="text-lg font-semibold text-navy">
            {t("registers.details")} <RegisterStatusBadge status={r.status} />
          </h2>
          <p className="mt-0.5 text-sm text-muted">{period}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <PrintButton />
          {canClose && (
            <CloseRegisterButton
              id={r.id}
              expectedCash={r.expectedCash}
              userName={r.mine ? undefined : r.openedByName}
            />
          )}
        </div>
      </div>
      <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {facts.map(([key, value]) => (
          <div key={key}>
            <dt className="text-muted">{t(key)}</dt>
            <dd className="font-medium break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <table id="register-cash" className="mt-5 w-full max-w-xl border-collapse text-sm">
        <caption className="mb-2 text-left text-base font-semibold text-navy">
          {t("registers.cash")}
        </caption>
        <tbody>
          {money.map(([key, labelKey, value]) => (
            <tr key={key} className="border-b border-line/70">
              <th scope="row" className="py-2 pr-3 text-left font-normal text-muted">
                {t(labelKey)}
              </th>
              <td data-figure={key} className="py-2 text-right font-semibold tabular-nums">
                {value}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-muted">{t("registers.cashHint")}</p>
    </section>
  );
}

/** "Cash Register": the user's open register, or the form that opens one (D01 §6.5). */
export async function CurrentRegisterPage(props: { saved?: string }) {
  const ctx = await requireStaff();
  if (!canUseRegister(ctx)) return <Forbidden />;
  const r = await currentRegister(ctx);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-2">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h1 className="text-2xl font-semibold text-navy">{t("nav.cashRegister")}</h1>
          <p className="text-sm text-muted">{t("registers.subtitle")}</p>
        </div>
        <Link href="/registers" className="text-sm font-semibold text-blue-700 hover:underline">
          {t("registers.history")}
        </Link>
      </div>
      {props.saved === "opened" && r && (
        <p role="status" className={notice}>
          {t("registers.opened")}
        </p>
      )}
      {r ? (
        <>
          <Details r={r} canClose />
          <RegisterPaymentsPanel register={r} />
          <RegisterSales register={r} />
        </>
      ) : ctx.branches.length === 0 ? (
        <p className={card}>{t("registers.noLocation")}</p>
      ) : (
        <section className={card} aria-labelledby="open-register">
          <h2 id="open-register" className="text-lg font-semibold text-navy">
            {t("registers.openTitle")}
          </h2>
          <p className="mt-1 mb-4 text-sm text-muted">{t("registers.openHint")}</p>
          <OpenRegisterForm
            branches={ctx.branches.map((b) => ({ id: b.id, name: b.name }))}
            defaultBranchId={
              ctx.branches.some((b) => b.id === ctx.currentBranch?.id)
                ? ctx.currentBranch!.id
                : ctx.branches[0]!.id
            }
          />
        </section>
      )}
    </div>
  );
}

export async function ViewRegisterPage(props: { id: string; saved?: string }) {
  const ctx = await requireStaff();
  if (!canSeeRegisters(ctx)) return <Forbidden />;
  let r: Register;
  try {
    r = await getRegister(ctx, idOr404(props.id, t("registers.notFound")));
  } catch (err) {
    if (err instanceof DomainError && err.status === 404) {
      return (
        <section className="mx-auto mt-16 max-w-md rounded-xl border border-line bg-white p-8 text-center">
          <h1 className="text-lg font-semibold text-navy">{t("registers.notFound")}</h1>
          <Link href="/registers" className="mt-3 inline-block text-sm text-blue-700 underline">
            {t("nav.registers")}
          </Link>
        </section>
      );
    }
    throw err;
  }
  const canClose =
    r.status === "open" &&
    ((r.mine && canUseRegister(ctx)) ||
      (canManageRegisters(ctx) && ctx.branches.some((b) => b.id === r.branchId)));
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-2">
        <h1 className="text-2xl font-semibold text-navy">
          {t("registers.viewTitle", { name: r.openedByName })}
        </h1>
        <Link href="/registers" className="text-sm font-semibold text-blue-700 hover:underline">
          {t("registers.history")}
        </Link>
      </div>
      {props.saved === "closed" && r.status === "closed" && (
        <p role="status" className={notice}>
          {t("registers.closed")}
        </p>
      )}
      <Details r={r} canClose={canClose} />
      <RegisterPaymentsPanel register={r} />
      <RegisterSales register={r} />
    </div>
  );
}

type Sort = RegisterListQuery["sort"];
const COLUMNS: ListColumn<Sort>[] = [
  { key: "opened", labelKey: "registers.col.opened", sort: "opened" },
  { key: "closed", labelKey: "registers.col.closed", sort: "closed" },
  { key: "location", labelKey: "registers.field.location", sort: "location" },
  { key: "user", labelKey: "registers.col.user", sort: "user" },
  { key: "opening", labelKey: "registers.col.opening", sort: "opening", right: true },
  { key: "expected", labelKey: "registers.col.expected", sort: "expected", right: true },
  { key: "counted", labelKey: "registers.col.counted", sort: "counted", right: true },
  { key: "difference", labelKey: "registers.difference", sort: "difference", right: true },
  { key: "status", labelKey: "registers.col.status", sort: null },
  { key: "action", labelKey: "common.actions", sort: null },
];

/** Registers: one's own shifts, or every shift of one's locations with `registers.manage`. */
export async function RegistersListPage(props: { searchParams: Raw }) {
  const ctx = await requireStaff();
  if (!canSeeRegisters(ctx)) return <Forbidden />;
  const parsed = RegisterListQuery.safeParse(flatten(props.searchParams));
  const q = parsed.success ? parsed.data : RegisterListQuery.parse({});
  const all = canManageRegisters(ctx);
  const [data, users] = await Promise.all([
    listRegisters(ctx, q),
    all ? registerUsers(ctx) : Promise.resolve([]),
  ]);
  const link = listLinker("/registers", q, RegisterListQuery.parse({}));
  const now = new Date();
  const selectCls = "h-10 w-full rounded-md border border-line bg-white px-3 text-sm";
  const labelCls = "mb-1 block text-sm font-semibold";
  const toolCls =
    "h-9 rounded-md border border-line bg-white px-3 text-sm leading-9 hover:bg-slate-50";
  const exportHref = (format: string) => {
    const p = new URLSearchParams({ format, sort: q.sort, dir: q.dir, status: q.status });
    for (const k of ["branch", "user", "from", "to"] as const) if (q[k]) p.set(k, q[k]);
    return `/api/v1/registers/export?${p.toString()}`;
  };
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-2">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h1 className="text-2xl font-semibold text-navy">{t("nav.registers")}</h1>
          <p className="text-sm text-muted">
            {t(all ? "registers.list.all" : "registers.list.own")}
          </p>
        </div>
        {canUseRegister(ctx) && (
          <Link
            href="/registers/current"
            className="h-10 rounded-md bg-blue-700 px-4 text-sm leading-10 font-semibold text-white hover:bg-blue-800 print:hidden"
          >
            {t("nav.cashRegister")}
          </Link>
        )}
      </div>
      <section
        aria-labelledby="register-filters"
        className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-5 print:hidden"
      >
        <h2
          id="register-filters"
          className="flex items-center gap-2 text-base font-semibold text-blue-700"
        >
          <Filter aria-hidden className="size-4" />
          {t("contacts.filters")}
        </h2>
        <form
          action="/registers"
          className="mt-3 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
        >
          <input type="hidden" name="pageSize" value={q.pageSize} />
          <div>
            <label htmlFor="rf-branch" className={labelCls}>
              {t("registers.field.location")}
            </label>
            <select id="rf-branch" name="branch" defaultValue={q.branch} className={selectCls}>
              <option value="">{t("contacts.filter.all")}</option>
              {ctx.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          {all && (
            <div>
              <label htmlFor="rf-user" className={labelCls}>
                {t("registers.col.user")}
              </label>
              <select id="rf-user" name="user" defaultValue={q.user} className={selectCls}>
                <option value="">{t("contacts.filter.all")}</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label htmlFor="rf-status" className={labelCls}>
              {t("registers.col.status")}
            </label>
            <select id="rf-status" name="status" defaultValue={q.status} className={selectCls}>
              <option value="all">{t("contacts.filter.all")}</option>
              <option value="open">{t("registers.status.open")}</option>
              <option value="closed">{t("registers.status.closed")}</option>
            </select>
          </div>
          <div>
            <label htmlFor="rf-from" className={labelCls}>
              {t("registers.filter.from")}
            </label>
            <input
              id="rf-from"
              name="from"
              type="date"
              defaultValue={q.from}
              className={selectCls}
            />
          </div>
          <div>
            <label htmlFor="rf-to" className={labelCls}>
              {t("registers.filter.to")}
            </label>
            <input id="rf-to" name="to" type="date" defaultValue={q.to} className={selectCls} />
          </div>
          <button
            type="submit"
            className="h-10 justify-self-start rounded-md bg-navy px-5 text-sm font-semibold text-white"
          >
            {t("contacts.filter.apply")}
          </button>
        </form>
      </section>
      <section className={card}>
        <div className="flex flex-wrap items-center gap-3 print:hidden">
          <PageSizeSelect value={q.pageSize} />
          {(["csv", "xlsx"] as const).map((format) => (
            <a key={format} href={exportHref(format)} className={toolCls}>
              {t(format === "csv" ? "common.exportCsv" : "common.exportExcel")}
            </a>
          ))}
          <PrintButton />
        </div>
        <div id="registers-table" className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[980px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <SortHeaders columns={COLUMNS} sort={q.sort} dir={q.dir} link={link} />
              </tr>
            </thead>
            <tbody>
              {data.items.length === 0 && (
                <tr>
                  <td colSpan={COLUMNS.length} className="px-3 py-8 text-center text-muted">
                    {t("common.noRows")}
                  </td>
                </tr>
              )}
              {data.items.map((r) => {
                const hours = hoursOpen(new Date(r.openedAt), now);
                const cells: Record<string, React.ReactNode> = {
                  opened: formatDisplayDateTime(new Date(r.openedAt)),
                  closed: r.closedAt ? (
                    formatDisplayDateTime(new Date(r.closedAt))
                  ) : hours >= LONG_SHIFT_HOURS ? (
                    <span className={`${badge} bg-amber-100 text-amber-900`}>
                      {t("registers.longOpen", { hours: String(hours) })}
                    </span>
                  ) : (
                    "—"
                  ),
                  location: r.branchName,
                  user: r.openedByName,
                  opening: formatTaka(r.openingCash),
                  expected: formatTaka(r.expectedCash),
                  counted: r.countedCash === null ? "—" : formatTaka(r.countedCash),
                  difference: <Difference value={r.difference} />,
                  status: <RegisterStatusBadge status={r.status} />,
                  action: (
                    <Link
                      href={
                        r.mine && r.status === "open" ? "/registers/current" : `/registers/${r.id}`
                      }
                      aria-label={t("registers.viewOf", {
                        name: r.openedByName,
                        opened: formatDisplayDateTime(new Date(r.openedAt)),
                      })}
                      className="font-medium text-blue-700 hover:underline print:hidden"
                    >
                      {t("common.view")}
                    </Link>
                  ),
                };
                return (
                  <tr key={r.id} className="border-b border-line/70 odd:bg-slate-50/60">
                    {COLUMNS.map((c) => (
                      <td
                        key={c.key}
                        data-col={c.key}
                        className={`px-3 py-2.5 align-top ${c.right ? "text-right tabular-nums" : ""}`}
                      >
                        {cells[c.key]}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <ListPager page={q.page} pageSize={q.pageSize} total={data.total} link={link} />
      </section>
    </div>
  );
}
