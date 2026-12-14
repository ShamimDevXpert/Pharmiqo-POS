import { Building2, Store, UserRoundCheck } from "lucide-react";
import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { t } from "@/lib/i18n";
import { requireStaffWith } from "@/server/auth/page-guard";

export const metadata: Metadata = { title: "Dashboard" };
export const dynamic = "force-dynamic";

/**
 * Dashboard. Sales, purchase, expense and stock KPIs (V01 0:00) are added by the modules that
 * own that data (M04, M05, M08) — no card is shown before its numbers come from real records.
 */
export default async function DashboardPage() {
  const ctx = await requireStaffWith("dashboard.view");
  if (!ctx) return <Forbidden />;

  const cards = [
    {
      icon: Building2,
      label: t("dashboard.organization"),
      value: ctx.organization.name,
      sub: ctx.organization.nameBn,
    },
    {
      icon: Store,
      label: t("dashboard.branch"),
      value: ctx.currentBranch?.name ?? "—",
      sub: ctx.currentBranch?.code ?? null,
    },
    { icon: UserRoundCheck, label: t("dashboard.role"), value: ctx.role.name, sub: null },
  ];

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <h1 className="text-2xl font-semibold text-navy">
        {t("dashboard.welcome", { name: ctx.user.name })}
      </h1>
      {!ctx.currentBranch && (
        <p
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          {t("dashboard.noBranch")}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map(({ icon: Icon, label, value, sub }) => (
          <section
            key={label}
            className="flex items-center gap-4 rounded-xl border border-line bg-white p-5 shadow-sm"
          >
            <span className="bg-aurora grid size-12 shrink-0 place-items-center rounded-full text-white">
              <Icon aria-hidden className="size-6" />
            </span>
            <div className="min-w-0">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</h2>
              <p className="truncate text-lg font-semibold text-ink">{value}</p>
              {sub && (
                <p
                  lang={/[ঀ-৿]/.test(sub) ? "bn" : undefined}
                  className="truncate text-sm text-muted"
                >
                  {sub}
                </p>
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
