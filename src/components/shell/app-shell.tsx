"use client";

/* eslint-disable @next/next/no-img-element -- static SVG logos */
import {
  Barcode,
  ClipboardList,
  Boxes,
  CalendarClock,
  CirclePlus,
  Undo2,
  ShoppingBasket,
  ReceiptText,
  FilePen,
  FileText,
  ScanBarcode,
  ShoppingCart,
  Banknote,
  History,
  BadgePercent,
  ChevronDown,
  Factory,
  FolderTree,
  Contact,
  Handshake,
  Home,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Pill,
  Ruler,
  Settings,
  ShieldCheck,
  Tags,
  UserCog,
  UserRound,
  Users,
  UsersRound,
  X,
  BookOpen,
  ChartPie,
  HandCoins,
  Landmark,
  RotateCcw,
  ShieldAlert,
  Undo,
  Wallet,
  ArrowLeftRight,
  ListChecks,
  SlidersHorizontal,
  Truck,
  Warehouse,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { t } from "@/lib/i18n";
import { BranchSwitcher, type BranchOption } from "./branch-switcher";
import { LanguageSwitch } from "@/components/shell/language-switch";
import { Calculator } from "./calculator";
import { OfflineBanner } from "./offline-banner";
import { UserMenu } from "./user-menu";

import type { ShellNavEntry, ShellNavIcon, ShellNavLink } from "./nav-types";

const ICONS: Record<ShellNavIcon, typeof Home> = {
  home: Home,
  users: Users,
  roles: ShieldCheck,
  agents: BadgePercent,
  userManagement: UserCog,
  contacts: Contact,
  suppliers: Handshake,
  customers: UserRound,
  customerGroups: UsersRound,
  products: Package,
  productList: Pill,
  updatePrice: Tags,
  printLabels: Barcode,
  units: Ruler,
  categories: FolderTree,
  brands: Factory,
  purchases: ShoppingBasket,
  purchaseList: ClipboardList,
  purchaseAdd: CirclePlus,
  purchaseReturn: Undo2,
  stockReport: Boxes,
  stockExpiry: CalendarClock,
  sell: ShoppingCart,
  salesList: ReceiptText,
  drafts: FilePen,
  quotations: FileText,
  pos: ScanBarcode,
  cashRegister: Banknote,
  registers: History,
  returns: RotateCcw,
  saleReturn: Undo,
  heldStock: ShieldAlert,
  accounts: Wallet,
  accountsOverview: ChartPie,
  customerDues: HandCoins,
  supplierDues: Landmark,
  openingBalances: BookOpen,
  inventory: Warehouse,
  stockTransfers: ArrowLeftRight,
  transferList: Truck,
  stockAdjustments: SlidersHorizontal,
  adjustmentList: ListChecks,
  settings: Settings,
};

/** The icon of a module on a tinted tile; the active module's tile is solid. */
function NavIcon({ icon, active }: { icon: ShellNavIcon; active: boolean }) {
  const Icon = ICONS[icon];
  return (
    <span
      aria-hidden
      className={`grid size-8 shrink-0 place-items-center rounded-lg transition-colors ${
        active ? "bg-blue-700 text-white" : "bg-blue-50 text-blue-700"
      }`}
    >
      <Icon className="size-[18px]" />
    </span>
  );
}

const COLLAPSE_KEY = "pharmiqo.sidebarCollapsed";

function subscribeStorage(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener("pharmiqo-sidebar", cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener("pharmiqo-sidebar", cb);
  };
}

export function AppShell(props: {
  nav: ShellNavEntry[];
  user: { name: string; email: string };
  roleName: string;
  organizationName: string;
  branches: BranchOption[];
  currentBranchId: string | null;
  businessDate: string;
  /** Shows the SALE button (pos.sell). */
  canSell: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const collapsed = useSyncExternalStore(
    subscribeStorage,
    () => localStorage.getItem(COLLAPSE_KEY) === "1",
    () => false,
  );
  const drawerRef = useRef<HTMLElement>(null);

  function toggleCollapsed() {
    localStorage.setItem(COLLAPSE_KEY, collapsed ? "0" : "1");
    window.dispatchEvent(new Event("pharmiqo-sidebar"));
  }

  // Close the mobile drawer on Escape; move focus into it when opened. Links close it on click.
  useEffect(() => {
    if (!mobileOpen) return;
    drawerRef.current?.querySelector<HTMLElement>("a, button")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMobileOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  // The most specific entry wins, so /products/update-price does not also light up /products.
  const activeHref = props.nav
    .flatMap((e) => (e.children ? e.children : [e]))
    .map((l) => l.href)
    .filter((href) => pathname === href || pathname.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length)[0];
  const isActive = (href: string) => href === activeHref;
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  const linkItem = (item: ShellNavLink, compact: boolean, nested: boolean) => {
    const Icon = ICONS[item.icon];
    const active = isActive(item.href);
    const label = t(item.labelKey);
    return (
      <li key={item.href}>
        <Link
          href={item.href}
          aria-current={active ? "page" : undefined}
          onClick={() => setMobileOpen(false)}
          title={compact ? label : undefined}
          className={`relative flex items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors ${
            nested && !compact ? "h-10 pl-9" : "h-11"
          } ${
            active
              ? "nav-active bg-blue-50 font-semibold text-navy"
              : "text-slate-700 hover:bg-slate-100 hover:text-navy"
          } ${compact ? "justify-center px-0" : ""}`}
        >
          {nested && !compact ? (
            <Icon
              aria-hidden
              className={`size-4 shrink-0 ${active ? "text-blue-700" : "text-slate-500"}`}
            />
          ) : (
            <NavIcon icon={item.icon} active={active} />
          )}
          <span className={compact ? "sr-only" : ""}>{label}</span>
        </Link>
      </li>
    );
  };

  const navList = (compact: boolean) => (
    <ul className="flex flex-col gap-0.5 px-2">
      {props.nav.map((entry) => {
        if (!entry.children) return linkItem(entry, compact, false);
        // Collapsed sidebar: show the group's pages as icons with tooltips.
        if (compact) return entry.children.map((c) => linkItem(c, true, false));
        const containsActive = entry.children.some((c) => isActive(c.href));
        const open = openGroups[entry.labelKey] ?? containsActive;
        const id = `nav-${entry.labelKey.replace(/\W/g, "-")}`;
        return (
          <li key={entry.labelKey}>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={id}
              onClick={() => setOpenGroups({ ...openGroups, [entry.labelKey]: !open })}
              className={`flex h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium transition-colors hover:bg-slate-100 hover:text-navy ${
                containsActive ? "font-semibold text-navy" : "text-slate-700"
              }`}
            >
              <NavIcon icon={entry.icon} active={containsActive} />
              <span className="flex-1">{t(entry.labelKey)}</span>
              <ChevronDown
                aria-hidden
                className={`size-4 text-slate-500 transition-transform ${open ? "rotate-180" : ""}`}
              />
            </button>
            {open && (
              <ul id={id} className="mt-0.5 flex flex-col gap-0.5">
                {entry.children.map((c) => linkItem(c, false, true))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );

  return (
    <div
      className="flex min-h-dvh"
      // Bars fixed to the bottom of a page (the POS) start where the sidebar ends.
      style={{ "--sidebar-width": collapsed ? "72px" : "15rem" } as React.CSSProperties}
    >
      {/* Desktop sidebar */}
      <aside
        className={`sidebar-surface sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-line text-navy lg:flex print:!hidden ${
          collapsed ? "w-[72px]" : "w-60"
        }`}
      >
        <div className="flex h-16 items-center border-b border-line px-4">
          {collapsed ? (
            <img
              src="/brand/symbol.svg"
              alt={t("app.name")}
              width={36}
              height={36}
              className="mx-auto size-9"
            />
          ) : (
            <img
              src="/brand/logo-on-light.svg"
              alt={t("app.name")}
              width={170}
              height={32}
              className="h-8 w-auto"
            />
          )}
        </div>
        <nav aria-label={t("nav.label")} className="flex-1 overflow-y-auto py-3">
          {navList(collapsed)}
        </nav>
      </aside>

      {/* Mobile / tablet drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label={t("shell.menu.close")}
            className="absolute inset-0 bg-black/50"
            onClick={() => setMobileOpen(false)}
          />
          <aside
            ref={drawerRef}
            className="sidebar-surface absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col text-navy shadow-xl"
          >
            <div className="flex h-16 items-center justify-between border-b border-line px-4">
              <img
                src="/brand/logo-on-light.svg"
                alt={t("app.name")}
                width={160}
                height={30}
                className="h-7 w-auto"
              />
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label={t("shell.menu.close")}
                className="grid size-10 place-items-center rounded-lg hover:bg-slate-100"
              >
                <X aria-hidden className="size-5" />
              </button>
            </div>
            <nav aria-label={t("nav.label")} className="flex-1 overflow-y-auto py-3">
              {navList(false)}
            </nav>
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-line/80 bg-white/85 text-ink backdrop-blur-xl print:hidden">
          <div className="flex h-16 items-center gap-2 px-3 sm:px-4">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label={t("shell.menu.open")}
              aria-expanded={mobileOpen}
              className="grid size-10 shrink-0 place-items-center rounded-lg text-navy-700 hover:bg-slate-100 lg:hidden"
            >
              <Menu aria-hidden className="size-5" />
            </button>
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label={collapsed ? t("shell.sidebar.expand") : t("shell.sidebar.collapse")}
              className="hidden size-10 place-items-center rounded-lg text-navy-700 hover:bg-slate-100 lg:grid"
            >
              {collapsed ? (
                <PanelLeftOpen aria-hidden className="size-5" />
              ) : (
                <PanelLeftClose aria-hidden className="size-5" />
              )}
            </button>
            <img
              src="/brand/symbol.svg"
              alt=""
              width={28}
              height={28}
              className="hidden size-7 sm:block lg:hidden"
            />
            <div className="flex-1" />
            {props.canSell && (
              <Link
                href="/pos"
                className="flex h-10 shrink-0 items-center gap-2 rounded-lg bg-blue-700 px-2.5 text-sm font-semibold text-white hover:bg-blue-800 sm:px-4"
              >
                <ScanBarcode aria-hidden className="size-4" />
                <span className="sr-only sm:not-sr-only">{t("shell.sale")}</span>
              </Link>
            )}
            <Calculator />
            <LanguageSwitch className="hidden h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-navy-700 hover:bg-slate-100 md:flex" />
            <div className="shrink-0 text-right">
              <div className="sr-only text-[11px] uppercase tracking-wide text-muted sm:not-sr-only">
                {t("shell.businessDate")}
              </div>
              <div
                className="tabular whitespace-nowrap text-xs font-semibold text-navy sm:text-sm"
                data-testid="business-date"
              >
                {props.businessDate}
              </div>
            </div>
            <BranchSwitcher branches={props.branches} currentBranchId={props.currentBranchId} />
            <UserMenu name={props.user.name} email={props.user.email} roleName={props.roleName} />
          </div>
        </header>
        <OfflineBanner />
        <main
          id="main"
          className="flex-1 bg-workspace px-3 py-5 sm:px-6 sm:py-6 print:bg-white print:p-0"
        >
          {props.children}
        </main>
        <footer className="app-footer bg-workspace px-6 pb-4 text-xs text-muted">
          {props.organizationName} · {t("app.attribution")}
        </footer>
      </div>
    </div>
  );
}
