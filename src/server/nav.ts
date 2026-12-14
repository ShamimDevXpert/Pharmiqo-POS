import "server-only";
import type { StaffContext } from "@/server/auth/context";
import type { Permission } from "@/server/auth/permissions";
import type { MessageKey } from "@/lib/i18n";

export type NavIcon = "home" | "users" | "roles";

export type NavItem = { href: string; labelKey: MessageKey; icon: NavIcon; permission: Permission };

/**
 * Sidebar in reference order (S20): Home, User Management, Contacts, Products, Purchases, Sell,
 * Stock Transfers, Stock Adjustment, Expenses, Reports, Notification Templates, User Manual, Settings.
 * An entry is added here only when its module has passed QA — unreleased modules are not shown.
 */
const NAV: NavItem[] = [
  { href: "/dashboard", labelKey: "nav.home", icon: "home", permission: "dashboard.view" },
  { href: "/users", labelKey: "nav.users", icon: "users", permission: "users.view" },
  { href: "/roles", labelKey: "nav.roles", icon: "roles", permission: "roles.manage" },
];

export function navFor(ctx: StaffContext): NavItem[] {
  return NAV.filter((item) => ctx.permissions.has(item.permission));
}
