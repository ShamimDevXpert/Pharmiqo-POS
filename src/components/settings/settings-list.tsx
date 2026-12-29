import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import {
  listLinker,
  ListPager,
  ListToolbar,
  SortHeaders,
  type ListColumn,
} from "@/components/stock/list-parts";
import { t } from "@/lib/i18n";
import { SettingsListQuery } from "@/lib/validation/settings";

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** The list's query from the address; anything unusable falls back to the first page. */
export async function readListQuery(searchParams: SearchParams) {
  const flat = Object.fromEntries(
    Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const parsed = SettingsListQuery.safeParse(flat);
  const notice =
    flat.saved === "created"
      ? t("settings.added")
      : flat.saved === "updated"
        ? t("settings.saved")
        : flat.deleted
          ? t("settings.deleted")
          : null;
  return { q: parsed.success ? parsed.data : SettingsListQuery.parse({}), notice };
}

export function SettingsHeading({ title, intro }: { title: string; intro: string }) {
  return (
    <div>
      <Link
        href="/settings"
        className="inline-flex items-center gap-1 text-sm text-blue-700 hover:underline print:hidden"
      >
        <ArrowLeft aria-hidden className="size-4" />
        {t("nav.settings")}
      </Link>
      <h1 className="mt-1 text-2xl font-semibold text-navy">{title}</h1>
      <p className="mt-1 max-w-3xl text-sm text-muted">{intro}</p>
    </div>
  );
}

export const Badge = ({ tone, children }: { tone: "on" | "off" | "info"; children: string }) => (
  <span
    className={`rounded px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap ${
      tone === "on"
        ? "bg-emerald-50 text-emerald-800"
        : tone === "info"
          ? "bg-blue-50 text-blue-800"
          : "bg-slate-100 text-slate-700"
    }`}
  >
    {children}
  </span>
);

/** Every settings list: heading, tools, table and pages. Cells follow the columns. */
export function SettingsList(props: {
  title: string;
  intro: string;
  path: string;
  tableId: string;
  exportPath: string;
  q: SettingsListQuery;
  notice: string | null;
  total: number;
  /** Text of an empty list that is not being searched. */
  empty: string;
  add: React.ReactNode;
  columns: ListColumn<"name">[];
  rows: { id: string; cells: React.ReactNode[]; actions: React.ReactNode }[];
  children?: React.ReactNode;
}) {
  const { q } = props;
  const link = listLinker(props.path, q, SettingsListQuery.parse({}));
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <SettingsHeading title={props.title} intro={props.intro} />
      {props.notice && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 print:hidden"
        >
          {props.notice}
        </p>
      )}
      {props.children}
      <section className="min-w-0 rounded-xl border border-line bg-white p-4 shadow-sm sm:p-5 print:border-0 print:shadow-none">
        <div className="flex flex-wrap items-center justify-end gap-3">{props.add}</div>
        <ListToolbar
          action={props.path}
          tableId={props.tableId}
          pageSize={q.pageSize}
          search={q.q}
          exportHref={(format) => {
            const p = new URLSearchParams({ format, sort: q.sort, dir: q.dir });
            if (q.q) p.set("q", q.q);
            return `${props.exportPath}?${p.toString()}`;
          }}
          columns={props.columns.map((c) => ({ key: c.key, label: t(c.labelKey) }))}
          carry={{}}
        />
        <div id={props.tableId} className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <SortHeaders columns={props.columns} sort={q.sort} dir={q.dir} link={link} />
                <th scope="col" className="px-3 py-2.5 font-semibold print:hidden">
                  {t("common.actions")}
                </th>
              </tr>
            </thead>
            <tbody>
              {props.rows.length === 0 && (
                <tr>
                  <td
                    colSpan={props.columns.length + 1}
                    className="px-3 py-10 text-center text-muted"
                  >
                    {q.q ? t("common.noRows") : props.empty}
                  </td>
                </tr>
              )}
              {props.rows.map((r) => (
                <tr key={r.id} className="border-b border-line/70 odd:bg-slate-50/60">
                  {props.columns.map((c, i) => (
                    <td
                      key={c.key}
                      data-col={c.key}
                      className={`px-3 py-2.5 ${i === 0 ? "font-medium" : ""} ${c.right ? "text-right tabular-nums" : ""}`}
                    >
                      {r.cells[i]}
                    </td>
                  ))}
                  <td className="px-3 py-2 print:hidden">
                    <div className="flex flex-wrap gap-1.5">{r.actions}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ListPager page={q.page} pageSize={q.pageSize} total={props.total} link={link} />
      </section>
    </div>
  );
}
