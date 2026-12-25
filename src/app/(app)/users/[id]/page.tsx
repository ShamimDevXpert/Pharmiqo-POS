import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Forbidden } from "@/components/forbidden";
import { StatusButton } from "@/components/users/status-button";
import { formatDisplayDateTime } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatPercentBp } from "@/lib/percent";
import { requireStaffWith } from "@/server/auth/page-guard";
import { DomainError } from "@/server/domain/errors";
import { getStaff } from "@/server/domain/users";

export const metadata: Metadata = { title: "User details" };
export const dynamic = "force-dynamic";

export default async function UserPage(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireStaffWith("users.view");
  if (!ctx) return <Forbidden />;
  const { id } = await props.params;
  const { saved } = await props.searchParams;
  if (!z.uuid().safeParse(id).success) notFound();
  const u = await getStaff(ctx, id).catch((e: unknown) => {
    if (e instanceof DomainError && e.status === 404) notFound();
    throw e;
  });
  const canManage = ctx.permissions.has("users.manage");
  const editable = canManage && (!u.role.isSystem || ctx.role.isSystem);

  const rows: [string, React.ReactNode][] = [
    [t("users.col.username"), u.username ?? "—"],
    [t("users.col.name"), u.name],
    [t("users.col.email"), u.email],
    [t("users.col.mobile"), u.mobile ?? "—"],
    [t("users.col.role"), u.role.name],
    [
      t("users.col.status"),
      `${t(`users.status.${u.status}`)}${u.loginEnabled ? "" : ` · ${t("users.noLogin")}`}`,
    ],
    [
      t("users.col.locations"),
      u.allBranches
        ? t("users.allLocations")
        : u.branches.map((b) => `${b.name} (${b.code})`).join(", ") || "—",
    ],
    [t("users.field.commission"), `${formatPercentBp(u.commissionBp)} %`],
    [
      t("users.field.maxDiscount"),
      u.maxDiscountBp === null ? "—" : `${formatPercentBp(u.maxDiscountBp)} %`,
    ],
    [t("users.field.createdAt"), formatDisplayDateTime(new Date(u.createdAt))],
    [t("users.field.updatedAt"), formatDisplayDateTime(new Date(u.updatedAt))],
  ];

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-navy">{t("users.viewTitle")}</h1>
        <div className="flex flex-wrap items-start gap-2">
          <Link
            href="/users"
            className="flex h-9 items-center rounded-md border border-line bg-white px-3 text-sm"
          >
            {t("common.back")}
          </Link>
          {editable && (
            <Link
              href={`/users/${u.id}/edit`}
              className="flex h-9 items-center rounded-md bg-blue-700 px-3 text-sm font-semibold text-white"
            >
              {t("common.edit")}
            </Link>
          )}
          {editable && u.userId !== ctx.user.id && (
            <StatusButton
              id={u.id}
              name={u.name}
              active={u.status === "active"}
              updatedAt={u.updatedAt}
            />
          )}
        </div>
      </div>
      {saved && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          {saved === "created" ? t("users.created") : t("users.saved")}
        </p>
      )}
      <dl className="divide-y divide-line rounded-xl border border-line bg-white shadow-sm">
        {rows.map(([k, val]) => (
          <div key={k} className="grid gap-1 px-4 py-3 sm:grid-cols-[14rem_1fr] sm:gap-4">
            <dt className="text-sm font-semibold text-muted">{k}</dt>
            <dd className="text-sm break-words text-ink">{val}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
