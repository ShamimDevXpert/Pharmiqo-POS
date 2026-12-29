import "server-only";
import type { StaffContext } from "@/server/auth/context";
import type { Permission } from "@/server/auth/permissions";
import type { MessageKey } from "@/lib/i18n";
import type { ShellNavEntry } from "@/components/shell/nav-types";

type NavLink = {
  href: string;
  labelKey: MessageKey;
  icon: ShellNavEntry["icon"];
  /** One permission, or several of which any one is enough. */
  permission: Permission | Permission[];
};
type NavGroup = { labelKey: MessageKey; icon: ShellNavEntry["icon"]; children: NavLink[] };

/**
 * Sidebar in reference order (S20): Home, User Management, Contacts, Products, Purchases, Sell,
 * Stock Transfers, Stock Adjustment, Expenses, Reports, Notification Templates, User Manual, Settings.
 * An entry is added here only when its module has passed QA — unreleased modules are not shown.
 */
const NAV: (NavLink | NavGroup)[] = [
  { href: "/dashboard", labelKey: "nav.home", icon: "home", permission: "dashboard.view" },
  {
    labelKey: "nav.userManagement",
    icon: "userManagement",
    children: [
      { href: "/users", labelKey: "nav.users", icon: "users", permission: "users.view" },
      { href: "/roles", labelKey: "nav.roles", icon: "roles", permission: "roles.manage" },
      { href: "/agents", labelKey: "nav.agents", icon: "agents", permission: "agents.view" },
    ],
  },
  {
    labelKey: "nav.contacts",
    icon: "contacts",
    children: [
      {
        href: "/suppliers",
        labelKey: "nav.suppliers",
        icon: "suppliers",
        permission: "suppliers.view",
      },
      {
        href: "/customers",
        labelKey: "nav.customers",
        icon: "customers",
        permission: "customers.view",
      },
      {
        href: "/customer-groups",
        labelKey: "nav.customerGroups",
        icon: "customerGroups",
        permission: "customer_groups.manage",
      },
    ],
  },
  {
    labelKey: "nav.products",
    icon: "products",
    children: [
      {
        href: "/products",
        labelKey: "nav.listProducts",
        icon: "productList",
        permission: ["products.view", "catalog.manage"],
      },
      {
        href: "/products/update-price",
        labelKey: "nav.updatePrice",
        icon: "updatePrice",
        permission: "catalog.manage",
      },
      {
        href: "/products/labels",
        labelKey: "nav.printLabels",
        icon: "printLabels",
        permission: ["products.view", "catalog.manage"],
      },
      { href: "/units", labelKey: "nav.units", icon: "units", permission: "catalog.manage" },
      {
        href: "/categories",
        labelKey: "nav.categories",
        icon: "categories",
        permission: "catalog.manage",
      },
      { href: "/brands", labelKey: "nav.brands", icon: "brands", permission: "catalog.manage" },
    ],
  },
  {
    labelKey: "nav.purchases",
    icon: "purchases",
    children: [
      {
        href: "/purchases",
        labelKey: "nav.listPurchases",
        icon: "purchaseList",
        permission: "purchases.view",
      },
      {
        href: "/purchases/new",
        labelKey: "nav.addPurchase",
        icon: "purchaseAdd",
        permission: "purchases.manage",
      },
    ],
  },
  {
    labelKey: "nav.sell",
    icon: "sell",
    children: [
      {
        href: "/sales",
        labelKey: "nav.allSales",
        icon: "salesList",
        permission: ["pos.sell", "sales.view"],
      },
      {
        href: "/sales/drafts",
        labelKey: "nav.drafts",
        icon: "drafts",
        permission: ["pos.sell", "sales.view"],
      },
      {
        href: "/sales/quotations",
        labelKey: "nav.quotations",
        icon: "quotations",
        permission: ["pos.sell", "sales.view"],
      },
      { href: "/pos", labelKey: "nav.pos", icon: "pos", permission: "pos.sell" },
      {
        href: "/registers/current",
        labelKey: "nav.cashRegister",
        icon: "cashRegister",
        permission: "pos.sell",
      },
      {
        href: "/registers",
        labelKey: "nav.registers",
        icon: "registers",
        permission: ["pos.sell", "registers.manage"],
      },
    ],
  },
  {
    labelKey: "nav.returns",
    icon: "returns",
    children: [
      {
        href: "/sales/returns",
        labelKey: "nav.listSaleReturns",
        icon: "saleReturn",
        permission: ["pos.sell", "sales.view"],
      },
      {
        href: "/purchase-returns",
        labelKey: "nav.listPurchaseReturns",
        icon: "purchaseReturn",
        permission: "purchases.view",
      },
      {
        href: "/stock/quarantine",
        labelKey: "nav.heldStock",
        icon: "heldStock",
        permission: ["stock.view", "stock.release"],
      },
    ],
  },
  {
    labelKey: "nav.inventory",
    icon: "inventory",
    children: [
      {
        href: "/stock",
        labelKey: "nav.stockReport",
        icon: "stockReport",
        permission: "stock.view",
      },
      {
        href: "/stock/expiry",
        labelKey: "nav.stockExpiry",
        icon: "stockExpiry",
        permission: "stock.view",
      },
    ],
  },
  {
    labelKey: "nav.stockTransfers",
    icon: "stockTransfers",
    children: [
      {
        href: "/stock-transfers",
        labelKey: "nav.listTransfers",
        icon: "transferList",
        permission: ["transfers.view", "transfers.create", "transfers.receive"],
      },
      {
        href: "/stock-transfers/new",
        labelKey: "nav.addTransfer",
        icon: "purchaseAdd",
        permission: "transfers.create",
      },
    ],
  },
  {
    labelKey: "nav.stockAdjustments",
    icon: "stockAdjustments",
    children: [
      {
        href: "/stock-adjustments",
        labelKey: "nav.listAdjustments",
        icon: "adjustmentList",
        permission: ["adjustments.view", "adjustments.create", "adjustments.approve"],
      },
      {
        href: "/stock-adjustments/new",
        labelKey: "nav.addAdjustment",
        icon: "purchaseAdd",
        permission: "adjustments.create",
      },
    ],
  },
  {
    labelKey: "nav.accounts",
    icon: "accounts",
    children: [
      {
        href: "/accounts",
        labelKey: "nav.accountsOverview",
        icon: "accountsOverview",
        permission: "accounts.view",
      },
      {
        href: "/accounts/customers",
        labelKey: "nav.customerDues",
        icon: "customerDues",
        permission: "accounts.view",
      },
      {
        href: "/accounts/suppliers",
        labelKey: "nav.supplierDues",
        icon: "supplierDues",
        permission: "accounts.view",
      },
      {
        href: "/accounts/opening-balances",
        labelKey: "nav.openingBalances",
        icon: "openingBalances",
        permission: "accounts.view",
      },
    ],
  },
  {
    href: "/settings",
    labelKey: "nav.settings",
    icon: "settings",
    permission: ["settings.manage", "branches.manage"],
  },
];

const allowed = (ctx: StaffContext, p: Permission | Permission[]) =>
  (Array.isArray(p) ? p : [p]).some((x) => ctx.permissions.has(x));

/** Entries the staff member may use; a group with no permitted child is dropped. */
export function navFor(ctx: StaffContext): ShellNavEntry[] {
  const out: ShellNavEntry[] = [];
  for (const e of NAV) {
    if ("children" in e) {
      const children = e.children
        .filter((c) => allowed(ctx, c.permission))
        .map(({ href, labelKey, icon }) => ({ href, labelKey, icon }));
      if (children.length) out.push({ labelKey: e.labelKey, icon: e.icon, children });
    } else if (allowed(ctx, e.permission)) {
      out.push({ href: e.href, labelKey: e.labelKey, icon: e.icon });
    }
  }
  return out;
}
