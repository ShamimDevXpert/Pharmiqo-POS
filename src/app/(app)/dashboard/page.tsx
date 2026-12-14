import { Building2, CalendarClock, PackageMinus, Store, UserRoundCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { ExpiryBadge } from "@/components/stock/stock-pages";
import { formatDisplayDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { requireStaffWith } from "@/server/auth/page-guard";
import { stockAlerts } from "@/server/domain/stock-views";

export const metadata: Metadata = { title: "Dashboard" };
export const dynamic = "force-dynamic";

/**
 * Dashboard. Sales, purchase and expense KPIs (V01 0:00) are added by the modules that own
 * that data (M05, M08) — no card is shown before its numbers come from real records. The stock
 * and expiry alerts (D01 §1.3, D53) are for the business location selected in the header.
 */
export default async function DashboardPage() {
  const ctx = await requireStaffWith("dashboard.view");
  if (!ctx) return <Forbidden />;

  const at = ctx.currentBranch;
  const alerts = at && ctx.permissions.has("stock.view") ? await stockAlerts(ctx, at.id) : null;
  const panel = "rounded-xl border border-line bg-white p-5 shadow-sm";
  const row = "flex items-baseline justify-between gap-3 border-b border-line/70 py-2 text-sm";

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
      {alerts && at && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section aria-labelledby="stock-alert" className={panel}>
            <h2
              id="stock-alert"
              className="flex items-center gap-2 text-base font-semibold text-navy"
            >
              <PackageMinus aria-hidden className="size-5 text-amber-700" />
              {t("dashboard.stockAlert")}
              <span data-count="low" className="ml-auto text-lg tabular-nums">
                {alerts.low.count}
              </span>
            </h2>
            <p className="mt-1 text-sm text-muted">
              {t("dashboard.stockAlert.sub", { branch: at.name })}
            </p>
            {alerts.low.count === 0 ? (
              <p className="mt-3 text-sm text-muted">{t("dashboard.stockAlert.none")}</p>
            ) : (
              <>
                <ul className="mt-2">
                  {alerts.low.items.map((r) => (
                    <li key={r.productId} className={row}>
                      <Link
                        href={`/products/${r.productId}`}
                        className="min-w-0 truncate font-medium text-blue-700 hover:underline"
                      >
                        {r.productName}
                      </Link>
                      <span className="shrink-0 text-right tabular-nums">
                        {t("dashboard.left", { quantity: `${r.quantity} ${r.unitShortName}` })}
                        <span className="block text-xs text-muted">
                          {t("dashboard.alertAt", { quantity: String(r.alertQuantity) })}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
                <Link
                  href={`/stock?view=alert&branch=${at.id}`}
                  className="mt-3 inline-block text-sm font-semibold text-blue-700 hover:underline"
                >
                  {t("dashboard.viewAll", { count: String(alerts.low.count) })}
                </Link>
              </>
            )}
          </section>
          <section aria-labelledby="expiry-alert" className={panel}>
            <h2
              id="expiry-alert"
              className="flex items-center gap-2 text-base font-semibold text-navy"
            >
              <CalendarClock aria-hidden className="size-5 text-red-700" />
              {t("dashboard.expiryAlert")}
              <span data-count="expiry" className="ml-auto text-lg tabular-nums">
                {alerts.expiry.expired + alerts.expiry.soon}
              </span>
            </h2>
            {alerts.expiry.expired + alerts.expiry.soon === 0 ? (
              <p className="mt-3 text-sm text-muted">
                {t("dashboard.expiryAlert.none", { days: String(alerts.soonDays) })}
              </p>
            ) : (
              <>
                <p className="mt-1 text-sm text-muted">
                  {t("dashboard.expiryAlert.sub", {
                    expired: String(alerts.expiry.expired),
                    soon: String(alerts.expiry.soon),
                    days: String(alerts.soonDays),
                    branch: at.name,
                  })}
                </p>
                <ul className="mt-2">
                  {alerts.expiry.items.map((r) => (
                    <li key={r.batchId} className={row}>
                      <span className="min-w-0">
                        <Link
                          href={`/products/${r.productId}`}
                          className="block truncate font-medium text-blue-700 hover:underline"
                        >
                          {r.productName}
                        </Link>
                        <span className="block text-xs text-muted">
                          {r.lotNumber ?? t("stock.noLot")} · {r.quantity} {r.unitShortName}
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-0.5 tabular-nums">
                        {r.expiryDate && formatDisplayDate(r.expiryDate)}
                        <ExpiryBadge state={r.expiry} />
                      </span>
                    </li>
                  ))}
                </ul>
                <Link
                  href={`/stock/expiry?view=attention&branch=${at.id}`}
                  className="mt-3 inline-block text-sm font-semibold text-blue-700 hover:underline"
                >
                  {t("dashboard.viewAll", {
                    count: String(alerts.expiry.expired + alerts.expiry.soon),
                  })}
                </Link>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
