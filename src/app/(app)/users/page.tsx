import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Download,
  FileSpreadsheet,
  Plus,
  Search,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { ColumnVisibility } from "@/components/ui/column-visibility";
import { PageSizeSelect } from "@/components/ui/page-size-select";
import { PrintButton } from "@/components/ui/print-button";
import { StatusButton } from "@/components/users/status-button";
import { t } from "@/lib/i18n";
import { UserListQuery } from "@/lib/validation/users";
import { requireStaffWith } from "@/server/auth/page-guard";
import { listStaff } from "@/server/domain/users";

export const metadata: Metadata = { title: "Users" };
export const dynamic = "force-dynamic";

const COLUMNS = [
  { key: "username", sort: "username" },
  { key: "name", sort: "name" },
  { key: "role", sort: "role" },
  { key: "email", sort: "email" },
  { key: "status", sort: "status" },
  { key: "locations", sort: null },
] as const;

export default async function UsersPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireStaffWith("users.view");
  if (!ctx) return <Forbidden />;
  const raw = await props.searchParams;
  const flat = Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const parsed = UserListQuery.safeParse(flat);
  const q = parsed.success ? parsed.data : UserListQuery.parse({});
  const data = await listStaff(ctx, q);
  const canManage = ctx.permissions.has("users.manage");

  const link = (over: Record<string, string | number>) => {
    const p = new URLSearchParams();
    const merged = { ...q, ...over };
    for (const [k, v] of Object.entries(merged)) {
      const def = (UserListQuery.parse({}) as Record<string, unknown>)[k];
      if (v !== "" && v !== def) p.set(k, String(v));
    }
    const s = p.toString();
    return s ? `/users?${s}` : "/users";
  };
  const exportHref = (format: "csv" | "xlsx") => {
    const p = new URLSearchParams({ format, sort: q.sort, dir: q.dir, status: q.status });
    if (q.q) p.set("q", q.q);
    return `/api/v1/users/export?${p.toString()}`;
  };

  const from = data.total === 0 ? 0 : (q.page - 1) * q.pageSize + 1;
  const to = Math.min(q.page * q.pageSize, data.total);
  const pages = Math.max(1, Math.ceil(data.total / q.pageSize));

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <div className="flex items-baseline gap-2">
        <h1 className="text-2xl font-semibold text-navy">{t("users.title")}</h1>
        <span className="text-sm text-muted">{t("users.subtitle")}</span>
      </div>

      <section className="rounded-xl border border-line border-t-4 border-t-brand-blue bg-white p-4 shadow-sm sm:p-5 print:border-0 print:shadow-none">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-ink">{t("users.all")}</h2>
          {canManage && (
            <Link
              href="/users/new"
              className="flex h-10 items-center gap-1.5 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 print:hidden"
            >
              <Plus aria-hidden className="size-4" />
              {t("users.add")}
            </Link>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3 print:hidden">
          <PageSizeSelect value={q.pageSize} />
          <div className="flex flex-wrap gap-2">
            <a
              href={exportHref("csv")}
              className="flex h-9 items-center gap-1.5 rounded-md border border-line bg-white px-3 text-sm hover:bg-slate-50"
            >
              <Download aria-hidden className="size-4" />
              {t("common.exportCsv")}
            </a>
            <a
              href={exportHref("xlsx")}
              className="flex h-9 items-center gap-1.5 rounded-md border border-line bg-white px-3 text-sm hover:bg-slate-50"
            >
              <FileSpreadsheet aria-hidden className="size-4" />
              {t("common.exportExcel")}
            </a>
            <PrintButton />
            <ColumnVisibility
              tableId="users-table"
              columns={COLUMNS.map((c) => ({ key: c.key, label: t(`users.col.${c.key}`) }))}
            />
          </div>
          <form action="/users" className="flex flex-1 flex-wrap justify-end gap-2" role="search">
            <input type="hidden" name="pageSize" value={q.pageSize} />
            <label className="sr-only" htmlFor="users-status">
              {t("users.col.status")}
            </label>
            <select
              id="users-status"
              name="status"
              defaultValue={q.status}
              className="h-9 rounded-md border border-line bg-white px-2 text-sm"
            >
              <option value="all">{t("users.status.all")}</option>
              <option value="active">{t("users.status.active")}</option>
              <option value="disabled">{t("users.status.disabled")}</option>
            </select>
            <label className="sr-only" htmlFor="users-q">
              {t("common.search")}
            </label>
            <input
              id="users-q"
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

        <div id="users-table" className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                {COLUMNS.map((c) => {
                  const active = q.sort === c.sort;
                  const nextDir = active && q.dir === "asc" ? "desc" : "asc";
                  const Icon = !active ? ArrowUpDown : q.dir === "asc" ? ArrowUp : ArrowDown;
                  return (
                    <th
                      key={c.key}
                      data-col={c.key}
                      scope="col"
                      aria-sort={
                        active ? (q.dir === "asc" ? "ascending" : "descending") : undefined
                      }
                      className="px-3 py-2.5 font-semibold text-ink"
                    >
                      {c.sort ? (
                        <Link
                          href={link({ sort: c.sort, dir: nextDir, page: 1 })}
                          className="inline-flex items-center gap-1 hover:text-blue-700"
                        >
                          {t(`users.col.${c.key}`)}
                          <Icon aria-hidden className="size-3.5 text-muted print:hidden" />
                        </Link>
                      ) : (
                        t(`users.col.${c.key}`)
                      )}
                    </th>
                  );
                })}
                <th scope="col" className="px-3 py-2.5 font-semibold text-ink print:hidden">
                  {t("common.actions")}
                </th>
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
              {data.items.map((u) => (
                <tr key={u.id} className="border-b border-line/70 odd:bg-slate-50/60">
                  <td data-col="username" className="px-3 py-2.5 font-medium">
                    {u.username}
                  </td>
                  <td data-col="name" className="px-3 py-2.5">
                    {u.name}
                    {u.userId === ctx.user.id && (
                      <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-[11px] font-semibold">
                        {t("users.you")}
                      </span>
                    )}
                  </td>
                  <td data-col="role" className="px-3 py-2.5">
                    {u.role.name}
                  </td>
                  <td data-col="email" className="px-3 py-2.5 break-all">
                    {u.email}
                  </td>
                  <td data-col="status" className="px-3 py-2.5">
                    <span
                      className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${
                        u.status === "active"
                          ? "bg-emerald-100 text-emerald-900"
                          : "bg-slate-200 text-slate-800"
                      }`}
                    >
                      {t(`users.status.${u.status}`)}
                    </span>
                    {!u.loginEnabled && (
                      <span className="ml-1 text-xs text-muted">· {t("users.noLogin")}</span>
                    )}
                  </td>
                  <td data-col="locations" className="px-3 py-2.5 text-xs">
                    {u.allBranches
                      ? t("users.allLocations")
                      : u.branches.map((b) => b.code).join(", ") || "—"}
                  </td>
                  <td className="px-3 py-2 print:hidden">
                    <div className="flex flex-wrap items-start gap-1.5">
                      <Link
                        href={`/users/${u.id}`}
                        aria-label={`${t("common.view")} ${u.name}`}
                        className="flex h-8 items-center rounded-md bg-cyan-700 px-2.5 text-xs font-semibold text-white hover:bg-cyan-800"
                      >
                        {t("common.view")}
                      </Link>
                      {canManage && (
                        <Link
                          href={`/users/${u.id}/edit`}
                          aria-label={`${t("common.edit")} ${u.name}`}
                          className="flex h-8 items-center rounded-md bg-blue-700 px-2.5 text-xs font-semibold text-white hover:bg-blue-800"
                        >
                          {t("common.edit")}
                        </Link>
                      )}
                      {canManage && u.userId !== ctx.user.id && (
                        <StatusButton
                          id={u.id}
                          name={u.name}
                          active={u.status === "active"}
                          updatedAt={u.updatedAt}
                        />
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm print:hidden">
          <p className="text-muted" aria-live="polite">
            {t("common.showing", { from: String(from), to: String(to), total: String(data.total) })}
          </p>
          <nav aria-label="Pagination" className="flex items-center gap-1">
            {q.page > 1 ? (
              <Link
                href={link({ page: q.page - 1 })}
                className="h-9 rounded-md border border-line px-3 leading-9 hover:bg-slate-50"
              >
                {t("common.previous")}
              </Link>
            ) : (
              <span
                className="h-9 rounded-md border border-line px-3 leading-9 bg-slate-50 text-slate-500"
                aria-disabled="true"
              >
                {t("common.previous")}
              </span>
            )}
            <span className="h-9 min-w-9 rounded-md bg-blue-700 px-3 text-center leading-9 font-semibold text-white">
              {q.page} / {pages}
            </span>
            {q.page < pages ? (
              <Link
                href={link({ page: q.page + 1 })}
                className="h-9 rounded-md border border-line px-3 leading-9 hover:bg-slate-50"
              >
                {t("common.next")}
              </Link>
            ) : (
              <span
                className="h-9 rounded-md border border-line px-3 leading-9 bg-slate-50 text-slate-500"
                aria-disabled="true"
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
