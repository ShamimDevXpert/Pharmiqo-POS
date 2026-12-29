import { Filter } from "lucide-react";
import {
  listLinker,
  ListPager,
  ListToolbar,
  SortHeaders,
  type ListColumn,
} from "@/components/stock/list-parts";
import { formatDisplayDate } from "@/lib/dates";
import { t } from "@/lib/i18n";

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;
export const flatten = (raw: Record<string, string | string[] | undefined>) =>
  Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));

export type ListFilter = {
  /** The query key it sets. */
  name: string;
  label: string;
  value: string;
  /** Choices of a select; without them it is a DD-MM-YYYY date. */
  options?: { value: string; label: string }[];
};

type ListQuery = {
  q: string;
  page: number;
  pageSize: number;
  sort: string;
  dir: "asc" | "desc";
} & Record<string, string | number>;

const control = "h-10 w-full rounded-md border border-line bg-white px-3 text-sm";

export function PageTitle(props: { title: string; intro: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold text-navy">{props.title}</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">{props.intro}</p>
      </div>
      {props.children && <div className="flex flex-wrap gap-2 print:hidden">{props.children}</div>}
    </div>
  );
}

/** The filter card of a list: a plain GET form, so a filtered list has its own address. */
export function FilterForm(props: {
  id: string;
  action: string;
  filters: ListFilter[];
  /** Other query values that stay. */
  carry: Record<string, string | number>;
}) {
  return (
    <section
      aria-labelledby={props.id}
      className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-5 print:hidden"
    >
      <h2 id={props.id} className="flex items-center gap-2 text-base font-semibold text-blue-700">
        <Filter aria-hidden className="size-4" />
        {t("contacts.filters")}
      </h2>
      <form
        action={props.action}
        className="mt-3 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        {Object.entries(props.carry).map(
          ([k, v]) => v !== "" && <input key={k} type="hidden" name={k} value={v} />,
        )}
        {props.filters.map((f) => {
          const id = `${props.id}-${f.name}`;
          return (
            <div key={f.name}>
              <label htmlFor={id} className="mb-1 block text-sm font-semibold">
                {f.label}
              </label>
              {f.options ? (
                <select id={id} name={f.name} defaultValue={f.value} className={control}>
                  {f.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id={id}
                  name={f.name}
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={10}
                  placeholder="DD-MM-YYYY"
                  defaultValue={f.value ? formatDisplayDate(f.value) : ""}
                  className={`${control} tabular-nums`}
                />
              )}
            </div>
          );
        })}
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
  );
}

export function BadDates() {
  return (
    <p
      role="alert"
      className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-danger print:hidden"
    >
      {t("purchases.badDates")}
    </p>
  );
}

/** Tools, table, totals and pages of a list. Cells follow the columns. */
export function DataTable<S extends string>(props: {
  id: string;
  path: string;
  exportPath: string;
  q: ListQuery;
  defaults: Record<string, unknown>;
  /** Query keys besides the search, sort and page that the exports and the search box keep. */
  filterKeys: string[];
  columns: ListColumn<S>[];
  rows: { id: string; cells: React.ReactNode[]; actions?: React.ReactNode }[];
  /** Without it there is no actions column. */
  hasActions?: boolean;
  total: number;
  /** Text of a list that is empty without any search or filter. */
  empty: string;
  heading?: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const { q } = props;
  const link = listLinker(props.path, q, props.defaults);
  const carry: Record<string, string> = {};
  for (const k of props.filterKeys) {
    if (q[k] !== undefined && q[k] !== "" && q[k] !== props.defaults[k]) carry[k] = String(q[k]);
  }
  const narrowed = q.q !== "" || Object.keys(carry).length > 0;
  return (
    <section className="min-w-0 rounded-xl border border-line border-t-4 border-t-brand-blue bg-white p-4 shadow-sm sm:p-5 print:border-0 print:shadow-none">
      {props.heading}
      <ListToolbar
        action={props.path}
        tableId={props.id}
        pageSize={q.pageSize}
        search={q.q}
        exportHref={(format) => {
          const p = new URLSearchParams({ format, sort: q.sort, dir: q.dir, ...carry });
          if (q.q) p.set("q", q.q);
          return `${props.exportPath}?${p.toString()}`;
        }}
        columns={props.columns.map((c) => ({ key: c.key, label: t(c.labelKey) }))}
        carry={carry}
      />
      <div id={props.id} className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[820px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-line text-left">
              <SortHeaders columns={props.columns} sort={q.sort} dir={q.dir} link={link} />
              {props.hasActions && (
                <th scope="col" className="px-3 py-2.5 font-semibold print:hidden">
                  {t("common.actions")}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {props.rows.length === 0 && (
              <tr>
                <td
                  colSpan={props.columns.length + (props.hasActions ? 1 : 0)}
                  className="px-3 py-10 text-center text-muted"
                >
                  {narrowed ? t("common.noRows") : props.empty}
                </td>
              </tr>
            )}
            {props.rows.map((r) => (
              <tr key={r.id} className="border-b border-line/70 odd:bg-slate-50/60">
                {props.columns.map((c, i) => (
                  <td
                    key={c.key}
                    data-col={c.key}
                    className={`px-3 py-2.5 align-top ${c.right ? "text-right tabular-nums" : ""}`}
                  >
                    {r.cells[i]}
                  </td>
                ))}
                {props.hasActions && (
                  <td className="px-3 py-2 align-top print:hidden">
                    <div className="flex flex-wrap gap-1.5">{r.actions}</div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {props.footer}
      <ListPager page={q.page} pageSize={q.pageSize} total={props.total} link={link} />
    </section>
  );
}

/** Totals under a list, over every match and not only the page. */
export function ListTotals({ items }: { items: { key: string; label: string; value: string }[] }) {
  return (
    <p className="mt-3 flex flex-wrap justify-end gap-x-6 gap-y-1 text-sm">
      {items.map((i) => (
        <span key={i.key}>
          <span className="text-muted">{i.label}: </span>
          <span data-sum={i.key} className="font-semibold tabular-nums">
            {i.value}
          </span>
        </span>
      ))}
    </p>
  );
}

export const linkCls = "text-blue-700 hover:underline";
export const smallLink =
  "inline-block h-8 rounded-md bg-slate-600 px-2.5 text-xs leading-8 font-semibold whitespace-nowrap text-white hover:bg-slate-700";
