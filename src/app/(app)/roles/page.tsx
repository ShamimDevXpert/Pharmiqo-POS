import { ArrowDown, ArrowUp, Plus, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { DeleteButton } from "@/components/ui/delete-button";
import { PageSizeSelect } from "@/components/ui/page-size-select";
import { t } from "@/lib/i18n";
import { RoleListQuery } from "@/lib/validation/roles";
import { requireStaffWith } from "@/server/auth/page-guard";
import { listRoles } from "@/server/domain/roles";

export const metadata: Metadata = { title: "Roles" };
export const dynamic = "force-dynamic";

export default async function RolesPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireStaffWith("roles.manage");
  if (!ctx) return <Forbidden />;
  const raw = await props.searchParams;
  const flat = Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const parsed = RoleListQuery.safeParse(flat);
  const q = parsed.success ? parsed.data : RoleListQuery.parse({});
  const data = await listRoles(ctx, q);
  const notice =
    flat.saved === "created"
      ? t("roles.created")
      : flat.saved === "updated"
        ? t("roles.saved")
        : flat.deleted
          ? t("roles.deleted")
          : null;

  const link = (over: Record<string, string | number>) => {
    const p = new URLSearchParams();
    const defaults = RoleListQuery.parse({}) as Record<string, unknown>;
    for (const [k, v] of Object.entries({ ...q, ...over })) {
      if (v !== "" && v !== defaults[k]) p.set(k, String(v));
    }
    const s = p.toString();
    return s ? `/roles?${s}` : "/roles";
  };
  const from = data.total === 0 ? 0 : (q.page - 1) * q.pageSize + 1;
  const to = Math.min(q.page * q.pageSize, data.total);
  const pages = Math.max(1, Math.ceil(data.total / q.pageSize));
  const DirIcon = q.dir === "asc" ? ArrowUp : ArrowDown;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex items-baseline gap-2">
        <h1 className="text-2xl font-semibold text-navy">{t("roles.title")}</h1>
        <span className="text-sm text-muted">{t("roles.subtitle")}</span>
      </div>
      {notice && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          {notice}
        </p>
      )}
      <section className="rounded-xl border border-line border-t-4 border-t-brand-blue bg-white p-4 shadow-sm sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-ink">{t("roles.all")}</h2>
          <Link
            href="/roles/new"
            className="flex h-10 items-center gap-1.5 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800"
          >
            <Plus aria-hidden className="size-4" />
            {t("roles.add")}
          </Link>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <PageSizeSelect value={q.pageSize} />
          <form action="/roles" className="flex flex-1 flex-wrap justify-end gap-2" role="search">
            <input type="hidden" name="pageSize" value={q.pageSize} />
            <label className="sr-only" htmlFor="roles-q">
              {t("common.search")}
            </label>
            <input
              id="roles-q"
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
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[480px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <th
                  scope="col"
                  aria-sort={q.dir === "asc" ? "ascending" : "descending"}
                  className="px-3 py-2.5 font-semibold"
                >
                  <Link
                    href={link({ dir: q.dir === "asc" ? "desc" : "asc", page: 1 })}
                    className="inline-flex items-center gap-1 hover:text-blue-700"
                  >
                    {t("roles.col.name")}
                    <DirIcon aria-hidden className="size-3.5 text-muted" />
                  </Link>
                </th>
                <th scope="col" className="px-3 py-2.5 font-semibold">
                  {t("roles.col.users")}
                </th>
                <th scope="col" className="px-3 py-2.5 font-semibold">
                  {t("common.actions")}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.items.length === 0 && (
                <tr>
                  <td colSpan={3} className="px-3 py-8 text-center text-muted">
                    {t("common.noRows")}
                  </td>
                </tr>
              )}
              {data.items.map((r) => (
                <tr key={r.id} className="border-b border-line/70 odd:bg-slate-50/60">
                  <td className="px-3 py-2.5 font-medium">
                    {r.name}
                    {r.isSystem && (
                      <span className="ml-2 text-xs font-normal text-muted">
                        ({t("roles.system")})
                      </span>
                    )}
                    {r.id === ctx.role.id && (
                      <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-[11px] font-semibold">
                        {t("roles.yours")}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">{r.userCount}</td>
                  <td className="px-3 py-2">
                    {r.manageable && (
                      <div className="flex flex-wrap gap-1.5">
                        <Link
                          href={`/roles/${r.id}/edit`}
                          aria-label={`${t("common.edit")} ${r.name}`}
                          className="flex h-8 items-center rounded-md bg-blue-700 px-2.5 text-xs font-semibold text-white hover:bg-blue-800"
                        >
                          {t("common.edit")}
                        </Link>
                        {r.userCount === 0 ? (
                          <DeleteButton
                            id={r.id}
                            name={r.name}
                            endpoint={`/api/v1/roles/${r.id}`}
                            confirmText={t("roles.deleteConfirm", { name: r.name })}
                            afterHref="/roles?deleted=1"
                          />
                        ) : (
                          <span className="self-center text-xs text-muted">
                            {t("roles.inUse", { count: String(r.userCount) })}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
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
