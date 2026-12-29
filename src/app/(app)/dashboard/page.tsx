import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Boxes,
  CalendarClock,
  CirclePlus,
  HandCoins,
  PackageMinus,
  ReceiptText,
  ScanBarcode,
  TrendingUp,
  WalletCards,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { ExpiryBadge } from "@/components/stock/stock-pages";
import { businessDate, formatDisplayDate } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { currentLocale, localName } from "@/lib/i18n/locale";
import { formatTaka } from "@/lib/money";
import { requireStaffWith } from "@/server/auth/page-guard";
import { dashboardSales, type DashboardDay, type DashboardSales } from "@/server/domain/dashboard";
import { canSeeSales, canViewAllSales } from "@/server/domain/sales";
import { stockAlerts } from "@/server/domain/stock-views";

export const metadata: Metadata = { title: "Dashboard" };
export const dynamic = "force-dynamic";

const card = "card rounded-2xl p-5";
const alertRow = "flex items-baseline justify-between gap-3 border-b border-line/70 py-2.5 text-sm";

/** Names of days and months in the language of the page; the digits stay Latin (D107). */
const DATE_LOCALE = { en: "en-GB", bn: "bn-BD-u-nu-latn" } as const;

/** "Wednesday, 16 December 2026" for an ISO business date. */
function longDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString(DATE_LOCALE[currentLocale()], {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "৳1,23,456" — whole taka, for figures where paisa add only noise. */
function wholeTaka(poisha: number): string {
  return formatTaka(Math.round(poisha / 100) * 100).replace(/\.00$/, "");
}

/**
 * Dashboard. Every figure comes from posted records for the business location selected in the
 * header: sales KPIs, the 7-day trend and latest sales (M05, same visibility as the sales list,
 * D65), and the stock and expiry alerts (D01 §1.3, D53). Purchase and expense KPIs arrive with
 * the modules that own that data (M08).
 */
export default async function DashboardPage() {
  const ctx = await requireStaffWith("dashboard.view");
  if (!ctx) return <Forbidden />;

  const current = ctx.currentBranch;
  const at = current && { ...current, name: localName(current) };
  const today = businessDate(new Date());
  const [alerts, sales] = await Promise.all([
    at && ctx.permissions.has("stock.view") ? stockAlerts(ctx, at.id) : null,
    at ? dashboardSales(ctx, at.id, today) : null,
  ]);

  const actions: { href: string; key: MessageKey; icon: typeof Boxes; show: boolean }[] = [
    {
      href: "/pos",
      key: "dashboard.quick.pos",
      icon: ScanBarcode,
      show: ctx.permissions.has("pos.sell"),
    },
    {
      href: "/purchases/new",
      key: "dashboard.quick.purchase",
      icon: CirclePlus,
      show: ctx.permissions.has("purchases.manage"),
    },
    {
      href: "/stock",
      key: "dashboard.quick.stock",
      icon: Boxes,
      show: ctx.permissions.has("stock.view"),
    },
    { href: "/sales", key: "dashboard.quick.sales", icon: ReceiptText, show: canSeeSales(ctx) },
  ];
  const shown = actions.filter((a) => a.show);

  const context = [
    {
      label: t("dashboard.organization"),
      value: localName(ctx.organization),
      sub: currentLocale() === "bn" ? null : ctx.organization.nameBn,
    },
    { label: t("dashboard.branch"), value: at?.name ?? "—", sub: at?.code ?? null },
    { label: t("dashboard.role"), value: ctx.role.name, sub: null },
  ];

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-6">
      {/* Hero */}
      <div className="relative isolate overflow-hidden rounded-3xl bg-navy px-5 py-6 text-white shadow-[0_20px_50px_-24px_rgba(3,19,54,0.6)] sm:px-8 sm:py-8">
        <div aria-hidden className="hero-glow absolute inset-0 -z-10" />
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-medium text-cyan-200">{longDate(today)}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
              {t("dashboard.welcome", { name: ctx.user.name })}
            </h1>
          </div>
          {shown.length > 0 && (
            <nav aria-label={t("dashboard.quickActions")} className="shrink-0">
              <ul className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap lg:justify-end">
                {shown.map(({ href, key, icon: Icon }, i) => (
                  <li key={href}>
                    <Link
                      href={href}
                      className={`flex h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold whitespace-nowrap transition ${
                        i === 0
                          ? "bg-white text-navy shadow-lg shadow-cyan-500/20 hover:bg-cyan-50"
                          : "border border-white/15 bg-white/[0.06] text-white hover:bg-white/[0.12]"
                      }`}
                    >
                      <Icon aria-hidden className="size-4 shrink-0" />
                      {t(key)}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {context.map(({ label, value, sub }, i) => (
            <section
              key={label}
              className={`min-w-0 rounded-xl ${i === 0 ? "col-span-2 sm:col-span-1" : ""} border border-white/10 bg-white/[0.06] px-4 py-3 backdrop-blur`}
            >
              <h2 className="text-[11px] font-semibold tracking-wider text-slate-300 uppercase">
                {label}
              </h2>
              <p className="truncate font-semibold">{value}</p>
              {sub && (
                <p
                  lang={/[ঀ-৿]/.test(sub) ? "bn" : undefined}
                  className="truncate text-sm text-slate-300"
                >
                  {sub}
                </p>
              )}
            </section>
          ))}
        </div>
      </div>

      {!at && (
        <p
          role="status"
          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          {t("dashboard.noBranch")}
        </p>
      )}

      {sales && at && (
        <>
          <section aria-labelledby="kpi-heading" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="kpi-heading" className="text-lg font-semibold text-navy">
                {t("dashboard.kpis", { branch: at.name })}
              </h2>
              {!canViewAllSales(ctx) && (
                <p className="text-sm text-muted">{t("dashboard.ownSalesOnly")}</p>
              )}
            </div>
            <Kpis sales={sales} />
          </section>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
            <WeekChart week={sales.week} branch={at.name} />
            <RecentSales sales={sales} />
          </div>
        </>
      )}

      {alerts && at && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section aria-labelledby="stock-alert" className={card}>
            <h2
              id="stock-alert"
              className="flex items-center gap-3 text-base font-semibold text-navy"
            >
              <span className="grid size-9 place-items-center rounded-xl bg-amber-50 text-amber-700 ring-1 ring-amber-200/70">
                <PackageMinus aria-hidden className="size-5" />
              </span>
              {t("dashboard.stockAlert")}
              <span
                data-count="low"
                className="ml-auto rounded-full bg-amber-50 px-2.5 py-0.5 text-base tabular-nums text-amber-900"
              >
                {alerts.low.count}
              </span>
            </h2>
            <p className="mt-2 text-sm text-muted">
              {t("dashboard.stockAlert.sub", { branch: at.name })}
            </p>
            {alerts.low.count === 0 ? (
              <p className="mt-3 text-sm text-muted">{t("dashboard.stockAlert.none")}</p>
            ) : (
              <>
                <ul className="mt-2">
                  {alerts.low.items.map((r) => (
                    <li key={r.productId} className={alertRow}>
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
                  className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-blue-700 hover:underline"
                >
                  {t("dashboard.viewAll", { count: String(alerts.low.count) })}
                  <ArrowRight aria-hidden className="size-4" />
                </Link>
              </>
            )}
          </section>
          <section aria-labelledby="expiry-alert" className={card}>
            <h2
              id="expiry-alert"
              className="flex items-center gap-3 text-base font-semibold text-navy"
            >
              <span className="grid size-9 place-items-center rounded-xl bg-red-50 text-red-700 ring-1 ring-red-200/70">
                <CalendarClock aria-hidden className="size-5" />
              </span>
              {t("dashboard.expiryAlert")}
              <span
                data-count="expiry"
                className="ml-auto rounded-full bg-red-50 px-2.5 py-0.5 text-base tabular-nums text-red-900"
              >
                {alerts.expiry.expired + alerts.expiry.soon}
              </span>
            </h2>
            {alerts.expiry.expired + alerts.expiry.soon === 0 ? (
              <p className="mt-3 text-sm text-muted">
                {t("dashboard.expiryAlert.none", { days: String(alerts.soonDays) })}
              </p>
            ) : (
              <>
                <p className="mt-2 text-sm text-muted">
                  {t("dashboard.expiryAlert.sub", {
                    expired: String(alerts.expiry.expired),
                    soon: String(alerts.expiry.soon),
                    days: String(alerts.soonDays),
                    branch: at.name,
                  })}
                </p>
                <ul className="mt-2">
                  {alerts.expiry.items.map((r) => (
                    <li key={r.batchId} className={alertRow}>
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
                  className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-blue-700 hover:underline"
                >
                  {t("dashboard.viewAll", {
                    count: String(alerts.expiry.expired + alerts.expiry.soon),
                  })}
                  <ArrowRight aria-hidden className="size-4" />
                </Link>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function Kpis({ sales }: { sales: DashboardSales }) {
  const { today, yesterday } = sales;
  const change = yesterday.total > 0 ? (today.total - yesterday.total) / yesterday.total : null;
  const pct = (x: number) => `${Math.round(Math.abs(x) * 100)}%`;
  const trend =
    change === null
      ? { text: t("dashboard.kpi.sales.noYesterday"), Icon: null, tone: "text-muted" }
      : change > 0
        ? {
            text: t("dashboard.kpi.sales.up", { change: pct(change) }),
            Icon: ArrowUpRight,
            tone: "text-emerald-700",
          }
        : change < 0
          ? {
              text: t("dashboard.kpi.sales.down", { change: pct(change) }),
              Icon: ArrowDownRight,
              tone: "text-red-700",
            }
          : { text: t("dashboard.kpi.sales.same"), Icon: null, tone: "text-muted" };

  const items = [
    {
      key: "sales",
      label: t("dashboard.kpi.sales"),
      value: formatTaka(today.total),
      icon: TrendingUp,
      chip: "bg-blue-50 text-blue-700 ring-blue-200/70",
      sub: (
        <span className={`inline-flex items-center gap-1 ${trend.tone}`}>
          {trend.Icon && <trend.Icon aria-hidden className="size-4" />}
          {trend.text}
        </span>
      ),
    },
    {
      key: "invoices",
      label: t("dashboard.kpi.invoices"),
      value: String(today.invoices),
      icon: ReceiptText,
      chip: "bg-violet-50 text-violet-700 ring-violet-200/70",
      sub:
        today.invoices > 0
          ? t("dashboard.kpi.invoices.avg", {
              amount: formatTaka(Math.round(today.total / today.invoices)),
            })
          : t("dashboard.kpi.invoices.none"),
    },
    {
      key: "paid",
      label: t("dashboard.kpi.paid"),
      value: formatTaka(today.paid),
      icon: WalletCards,
      chip: "bg-emerald-50 text-emerald-700 ring-emerald-200/70",
      sub:
        today.total > 0
          ? t("dashboard.kpi.paid.share", {
              percent: `${Math.round((today.paid / today.total) * 100)}%`,
            })
          : "—",
    },
    {
      key: "due",
      label: t("dashboard.kpi.due"),
      value: formatTaka(today.due),
      icon: HandCoins,
      chip: "bg-amber-50 text-amber-700 ring-amber-200/70",
      sub: t("dashboard.kpi.due.sub"),
    },
  ];

  return (
    <ul className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
      {items.map(({ key, label, value, icon: Icon, chip, sub }, i) => (
        <li
          key={key}
          data-kpi={key}
          className="card relative overflow-hidden rounded-2xl p-4 sm:p-5"
        >
          {i === 0 && <span aria-hidden className="bg-aurora absolute inset-x-0 top-0 h-1" />}
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm font-medium text-muted">{label}</p>
            <span
              className={`hidden size-9 shrink-0 place-items-center rounded-xl ring-1 sm:grid ${chip}`}
            >
              <Icon aria-hidden className="size-5" />
            </span>
          </div>
          <p className="font-heading mt-2 text-lg font-semibold tracking-tight [overflow-wrap:anywhere] text-ink tabular-nums sm:text-2xl">
            {value}
          </p>
          <p className="mt-1 text-xs text-muted sm:text-sm">{sub}</p>
        </li>
      ))}
    </ul>
  );
}

/** One series, one hue: bars from a zero baseline, a hover/focus tooltip and a table for screen readers. */
function WeekChart({ week, branch }: { week: DashboardDay[]; branch: string }) {
  const total = week.reduce((s, d) => s + d.total, 0);
  const invoices = week.reduce((s, d) => s + d.invoices, 0);
  // An empty week still gets a readable scale (৳1,000) rather than one of ৳1.
  const peakTaka = Math.max(...week.map((d) => d.total)) / 100 || 1000;
  // Round the scale up to 1, 2 or 5 × a power of ten so the grid labels read cleanly.
  const step = 10 ** Math.floor(Math.log10(Math.max(peakTaka, 1)));
  const top = ([1, 2, 5, 10].map((m) => m * step).find((v) => v >= peakTaka) ?? 10 * step) * 100;
  const dayLabel = (d: DashboardDay, i: number) =>
    i === week.length - 1
      ? t("stockView.today")
      : new Date(`${d.date}T00:00:00Z`).toLocaleDateString(DATE_LOCALE[currentLocale()], {
          weekday: "short",
          timeZone: "UTC",
        });

  return (
    <section aria-labelledby="week-heading" className={`${card} min-w-0 lg:col-span-3`}>
      <h2 id="week-heading" className="text-base font-semibold text-navy">
        {t("dashboard.week")}
      </h2>
      <p className="mt-1 text-sm text-muted">
        {t("dashboard.week.sub", {
          total: formatTaka(total),
          invoices: t(invoices === 1 ? "dashboard.invoice.one" : "dashboard.invoice.many", {
            n: String(invoices),
          }),
          branch,
        })}
      </p>
      <div aria-hidden className="mt-6 flex gap-2 sm:gap-3">
        <div className="flex h-48 w-11 shrink-0 flex-col justify-between text-right text-[10px] sm:w-14 sm:text-[11px] text-muted tabular-nums">
          <span className="-translate-y-1/2">{wholeTaka(top)}</span>
          <span>{wholeTaka(top / 2)}</span>
          <span className="translate-y-1/2">{wholeTaka(0)}</span>
        </div>
        <div className="relative min-w-0 flex-1">
          <div className="absolute inset-x-0 top-0 h-48 border-t border-dashed border-line" />
          <div className="absolute inset-x-0 top-24 border-t border-dashed border-line" />
          <ol className="relative flex h-48 items-end gap-1 border-b border-slate-300 sm:gap-4">
            {week.map((d) => {
              const h = top > 0 ? (d.total / top) * 100 : 0;
              return (
                <li
                  key={d.date}
                  className="group relative flex h-full min-w-0 flex-1 items-end justify-center"
                >
                  <span
                    className="w-full max-w-10 rounded-t-[4px] bg-brand-blue transition-colors group-hover:bg-blue-700"
                    style={{ height: d.total > 0 ? `max(${h}%, 3px)` : "0" }}
                  />
                  <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-lg bg-navy px-2.5 py-1.5 text-xs text-white shadow-lg group-hover:block">
                    <span className="block font-semibold tabular-nums">{formatTaka(d.total)}</span>
                    <span className="block text-slate-300">
                      {formatDisplayDate(d.date)} · {d.invoices}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
          <ol className="mt-2 flex gap-1 sm:gap-4">
            {week.map((d, i) => (
              <li
                key={d.date}
                className={`min-w-0 flex-1 text-center text-[10px] sm:text-xs ${i === week.length - 1 ? "font-semibold text-ink" : "text-muted"}`}
              >
                {dayLabel(d, i)}
              </li>
            ))}
          </ol>
        </div>
      </div>
      <table className="sr-only">
        <caption>{t("dashboard.week.table")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("dashboard.week.colDay")}</th>
            <th scope="col">{t("dashboard.week.colSales")}</th>
            <th scope="col">{t("dashboard.week.colInvoices")}</th>
          </tr>
        </thead>
        <tbody>
          {week.map((d) => (
            <tr key={d.date}>
              <th scope="row">{formatDisplayDate(d.date)}</th>
              <td>{formatTaka(d.total)}</td>
              <td>{d.invoices}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const STATUS_STYLE = {
  paid: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  partial: "bg-amber-50 text-amber-900 ring-amber-200",
  due: "bg-red-50 text-red-800 ring-red-200",
} as const;

function RecentSales({ sales }: { sales: DashboardSales }) {
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Dhaka",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  return (
    <section
      aria-labelledby="recent-heading"
      className={`${card} flex min-w-0 flex-col lg:col-span-2`}
    >
      <h2 id="recent-heading" className="text-base font-semibold text-navy">
        {t("dashboard.recent")}
      </h2>
      {sales.recent.length === 0 ? (
        <p className="mt-3 text-sm text-muted">{t("dashboard.recent.none")}</p>
      ) : (
        <ul className="mt-3 flex-1 divide-y divide-line/70">
          {sales.recent.map((s) => {
            const at = new Date(s.soldAt);
            return (
              <li key={s.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/sales/${s.id}`}
                    className="block truncate text-sm font-semibold text-blue-700 hover:underline"
                  >
                    {s.invoiceNo}
                  </Link>
                  <span className="block truncate text-xs text-muted">
                    {s.customerName} · {formatDisplayDate(businessDate(at))} {time.format(at)}
                  </span>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-sm font-semibold tabular-nums">{formatTaka(s.total)}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${STATUS_STYLE[s.status]}`}
                  >
                    {t(`saleList.status.${s.status}`)}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Link
        href="/sales"
        className="mt-3 inline-flex items-center gap-1 self-start text-sm font-semibold text-blue-700 hover:underline"
      >
        {t("dashboard.recent.viewAll")}
        <ArrowRight aria-hidden className="size-4" />
      </Link>
    </section>
  );
}
