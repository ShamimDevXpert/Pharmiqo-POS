/**
 * Permission catalog. Keys are stored in role_permission.permission; the server checks them on
 * every action (API and pages). Modules append their keys as they are built — a key exists only
 * once the action it guards exists (no placeholder permissions).
 */
export const PERMISSIONS = {
  "dashboard.view": { group: "Home", label: "View dashboard" },
  "users.view": { group: "User management", label: "View users" },
  "users.manage": { group: "User management", label: "Add, edit and disable users" },
  "roles.manage": { group: "User management", label: "Manage roles and permissions" },
  "agents.view": { group: "User management", label: "View sales commission agents" },
  "agents.manage": {
    group: "User management",
    label: "Add, edit and delete sales commission agents",
  },
  "suppliers.view": { group: "Contacts", label: "View suppliers" },
  "suppliers.manage": { group: "Contacts", label: "Add, edit, deactivate and delete suppliers" },
  "customers.view": { group: "Contacts", label: "View customers" },
  "customers.manage": { group: "Contacts", label: "Add, edit, deactivate and delete customers" },
  "customer_groups.manage": { group: "Contacts", label: "Manage customer groups" },
  "products.view": { group: "Products", label: "View products and selling prices" },
  "catalog.manage": {
    group: "Products",
    label: "Manage products, units, categories and brands; see purchase prices",
  },
  "stock.view": { group: "Stock", label: "View stock quantities, lots and expiry dates" },
  "stock.opening": { group: "Stock", label: "Add and reverse opening stock" },
  "stock.release": {
    group: "Stock",
    label: "Put returned medicines back in stock or write them off",
  },
  "transfers.view": {
    group: "Stock transfers",
    label: "View stock transfers from and to your business locations",
  },
  "transfers.create": {
    group: "Stock transfers",
    label: "Add, edit, send and cancel stock transfers",
  },
  "transfers.receive": {
    group: "Stock transfers",
    label: "Receive stock transfers at your business locations",
  },
  "adjustments.view": { group: "Stock adjustment", label: "View stock adjustments" },
  "adjustments.create": {
    group: "Stock adjustment",
    label: "Add stock adjustments; without the next permission they wait for approval",
  },
  "adjustments.approve": {
    group: "Stock adjustment",
    label: "Approve or reject stock adjustments; your own apply at once",
  },
  "purchases.view": { group: "Purchases", label: "View purchases and purchase costs" },
  "purchases.manage": { group: "Purchases", label: "Add, edit, receive and delete purchases" },
  "purchases.pay": {
    group: "Purchases",
    label: "Record and reverse payments to suppliers and refunds from them",
  },
  "purchases.return": { group: "Purchases", label: "Return purchased goods to the supplier" },
  "pos.sell": {
    group: "Sell",
    label: "Sell at the counter; open and close your own cash register",
  },
  "sales.view": { group: "Sell", label: "View every sale at your business locations" },
  "sales.price": { group: "Sell", label: "Change the selling price at the counter" },
  "sales.discount": {
    group: "Sell",
    label: "Give discounts at the counter, up to the user's own maximum",
  },
  "sales.return": {
    group: "Sell",
    label: "Take back sold goods and refund the customer",
  },
  "sales.lot": {
    group: "Sell",
    label: "Choose the lot at the counter, with a reason",
  },
  "registers.manage": {
    group: "Sell",
    label: "View every cash register and close another user's register",
  },
  "accounts.view": {
    group: "Accounts",
    label: "View dues, advances and the ledgers of customers and suppliers",
  },
  "accounts.manage": {
    group: "Accounts",
    label: "Add and reverse opening balances; pay advance back to a customer",
  },
  "settings.manage": {
    group: "Settings",
    label:
      "Change business settings, taxes, invoice and sticker layouts, printers and extra fields",
  },
  "branches.manage": { group: "Settings", label: "Add, edit and deactivate business locations" },
  // Reserved for a screen that is not built yet. Not offered in the role editor until it exists,
  // so no role appears to grant a feature that is missing.
  "audit.view": { group: "Reports", label: "View activity log", ready: false },
} as const satisfies Record<string, { group: string; label: string; ready?: boolean }>;

/** Permissions whose screens exist and can be granted from the role editor. */
export function isReady(p: Permission): boolean {
  const def = PERMISSIONS[p];
  return !("ready" in def) || def.ready !== false;
}

export type Permission = keyof typeof PERMISSIONS;

export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export function isPermission(value: string): value is Permission {
  return Object.hasOwn(PERMISSIONS, value);
}

/** Built-in roles created for every organization. Owner always holds every permission. */
export const SYSTEM_ROLES = {
  Owner: { isSystem: true, permissions: ALL_PERMISSIONS },
  Manager: {
    isSystem: false,
    permissions: [
      "dashboard.view",
      "users.view",
      "audit.view",
      "suppliers.view",
      "suppliers.manage",
      "customers.view",
      "customers.manage",
      "customer_groups.manage",
      "products.view",
      "catalog.manage",
      "stock.view",
      "stock.opening",
      "stock.release",
      "transfers.view",
      "transfers.create",
      "transfers.receive",
      "adjustments.view",
      "adjustments.create",
      "adjustments.approve",
      "purchases.view",
      "purchases.manage",
      "purchases.pay",
      "purchases.return",
      "pos.sell",
      "sales.view",
      "sales.price",
      "sales.discount",
      "sales.lot",
      "sales.return",
      "registers.manage",
      "accounts.view",
      "accounts.manage",
    ] satisfies Permission[],
  },
  Cashier: {
    isSystem: false,
    // Cashiers add walk-up customers at the counter; they cannot see or change suppliers.
    permissions: [
      "dashboard.view",
      "customers.view",
      "customers.manage",
      "pos.sell",
    ] satisfies Permission[],
  },
} as const;
