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
  ShieldCheck,
  Tags,
  UserCog,
  UserRound,
  Users,
  UsersRound,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { t } from "@/lib/i18n";
import { BranchSwitcher, type BranchOption } from "./branch-switcher";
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
};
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
              ? "nav-active bg-white/[0.09] text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]"
              : "text-slate-300 hover:bg-white/[0.05] hover:text-white"
          } ${compact ? "justify-center px-0" : ""}`}
        >
          <Icon aria-hidden className={`shrink-0 ${nested && !compact ? "size-4" : "size-5"}`} />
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
        const Icon = ICONS[entry.icon];
        const id = `nav-${entry.labelKey.replace(/\W/g, "-")}`;
        return (
          <li key={entry.labelKey}>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={id}
              onClick={() => setOpenGroups({ ...openGroups, [entry.labelKey]: !open })}
              className={`flex h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium transition-colors hover:bg-white/[0.05] hover:text-white ${
                containsActive ? "text-white" : "text-slate-300"
              }`}
            >
              <Icon aria-hidden className="size-5 shrink-0" />
              <span className="flex-1">{t(entry.labelKey)}</span>
              <ChevronDown
                aria-hidden
                className={`size-4 transition-transform ${open ? "rotate-180" : ""}`}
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
        className={`sidebar-surface sticky top-0 hidden h-dvh shrink-0 flex-col text-white lg:flex print:!hidden ${
          collapsed ? "w-[72px]" : "w-60"
        }`}
      >
        <div className="flex h-16 items-center border-b border-white/10 px-4">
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
              src="/brand/logo-on-dark.svg"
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
            className="sidebar-surface absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col text-white shadow-xl"
          >
            <div className="flex h-16 items-center justify-between border-b border-white/10 px-4">
              <img
                src="/brand/logo-on-dark.svg"
                alt={t("app.name")}
                width={160}
                height={30}
                className="h-7 w-auto"
              />
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label={t("shell.menu.close")}
                className="grid size-10 place-items-center rounded-lg hover:bg-white/10"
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
              className="grid size-10 place-items-center rounded-lg text-navy-700 hover:bg-slate-100 lg:hidden"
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
            <div className="text-right">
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
