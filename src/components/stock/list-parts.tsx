import { ArrowDown, ArrowUp, ArrowUpDown, FileSpreadsheet, FileText, Search } from "lucide-react";
import Link from "next/link";
import { ColumnVisibility } from "@/components/ui/column-visibility";
import { PageSizeSelect } from "@/components/ui/page-size-select";
import { PrintButton } from "@/components/ui/print-button";
import { t, type MessageKey } from "@/lib/i18n";

export type ListColumn<S extends string> = {
  key: string;
  labelKey: MessageKey;
  sort: S | null;
  right?: boolean;
};

/** Page size, exports, print, column visibility and the search box of a list. */
export function ListToolbar(props: {
  action: string;
  tableId: string;
  pageSize: number;
  search: string;
  exportHref: (format: "csv" | "xlsx") => string;
  columns: { key: string; label: string }[];
  /** Active filters, kept when the search box submits. */
  carry: Record<string, string>;
}) {
  const toolBtn =
    "flex h-9 items-center gap-1.5 rounded-md border border-line bg-white px-3 text-sm hover:bg-slate-50";
  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-3 print:hidden">
        <PageSizeSelect value={props.pageSize} />
        <div className="flex flex-wrap gap-2">
          <a href={props.exportHref("csv")} className={toolBtn}>
            <FileText aria-hidden className="size-4" />
            {t("common.exportCsv")}
          </a>
          <a href={props.exportHref("xlsx")} className={toolBtn}>
            <FileSpreadsheet aria-hidden className="size-4" />
            {t("common.exportExcel")}
          </a>
          <PrintButton />
          <ColumnVisibility tableId={props.tableId} columns={props.columns} />
        </div>
        <form
          action={props.action}
          className="flex basis-full flex-wrap justify-end gap-2 2xl:flex-1 2xl:basis-auto"
          role="search"
        >
          <input type="hidden" name="pageSize" value={props.pageSize} />
          {Object.entries(props.carry).map(
            ([k, v]) => v && <input key={k} type="hidden" name={k} value={v} />,
          )}
          <label className="sr-only" htmlFor={`${props.tableId}-q`}>
            {t("common.search")}
          </label>
          <input
            id={`${props.tableId}-q`}
            name="q"
            type="search"
            defaultValue={props.search}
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
    </>
  );
}

/** Header cells with sort links. */
export function SortHeaders<S extends string>(props: {
  columns: ListColumn<S>[];
  sort: string;
  dir: "asc" | "desc";
  link: (over: Record<string, string | number>) => string;
}) {
  return (
    <>
      {props.columns.map((c) => {
        const active = c.sort !== null && props.sort === c.sort;
        const Icon = !active ? ArrowUpDown : props.dir === "asc" ? ArrowUp : ArrowDown;
        return (
          <th
            key={c.key}
            data-col={c.key}
            scope="col"
            aria-sort={active ? (props.dir === "asc" ? "ascending" : "descending") : undefined}
            className={`px-3 py-2.5 font-semibold ${c.right ? "text-right" : ""}`}
          >
            {c.sort ? (
              <Link
                href={props.link({
                  sort: c.sort,
                  dir: active && props.dir === "asc" ? "desc" : "asc",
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
    </>
  );
}

/** "Showing x to y of z" and the previous / next links. */
export function ListPager(props: {
  page: number;
  pageSize: number;
  total: number;
  link: (over: Record<string, string | number>) => string;
}) {
  const { page, pageSize, total } = props;
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const btn = "h-9 rounded-md border border-line px-3 leading-9";
  const off = `${btn} bg-slate-50 text-slate-500`;
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm print:hidden">
      <p className="text-muted">
        {t("common.showing", { from: String(from), to: String(to), total: String(total) })}
      </p>
      <nav aria-label="Pagination" className="flex items-center gap-1">
        {page > 1 ? (
          <Link href={props.link({ page: page - 1 })} className={btn}>
            {t("common.previous")}
          </Link>
        ) : (
          <span aria-disabled="true" className={off}>
            {t("common.previous")}
          </span>
        )}
        <span className="h-9 rounded-md bg-blue-700 px-3 leading-9 font-semibold text-white">
          {page} / {pages}
        </span>
        {page < pages ? (
          <Link href={props.link({ page: page + 1 })} className={btn}>
            {t("common.next")}
          </Link>
        ) : (
          <span aria-disabled="true" className={off}>
            {t("common.next")}
          </span>
        )}
      </nav>
    </div>
  );
}

/** Builds list links that keep every non-default query value. */
export function listLinker(
  path: string,
  q: Record<string, unknown>,
  defaults: Record<string, unknown>,
) {
  return (over: Record<string, string | number>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...q, ...over })) {
      if (v !== "" && v !== defaults[k]) p.set(k, String(v));
    }
    const s = p.toString();
    return s ? `${path}?${s}` : path;
  };
}
