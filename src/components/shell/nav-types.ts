import type { MessageKey } from "@/lib/i18n";

export type ShellNavIcon =
  | "home"
  | "users"
  | "roles"
  | "agents"
  | "userManagement"
  | "contacts"
  | "suppliers"
  | "customers"
  | "customerGroups"
  | "products"
  | "productList"
  | "updatePrice"
  | "printLabels"
  | "units"
  | "categories"
  | "brands"
  | "purchases"
  | "purchaseList"
  | "purchaseAdd"
  | "purchaseReturn"
  | "stockReport"
  | "stockExpiry"
  | "sell"
  | "salesList"
  | "drafts"
  | "quotations"
  | "pos"
  | "cashRegister"
  | "registers"
  | "returns"
  | "saleReturn"
  | "heldStock"
  | "accounts"
  | "accountsOverview"
  | "customerDues"
  | "supplierDues"
  | "openingBalances"
  | "settings";

export type ShellNavLink = { href: string; labelKey: MessageKey; icon: ShellNavIcon };
export type ShellNavEntry =
  | (ShellNavLink & { children?: undefined })
  | { labelKey: MessageKey; icon: ShellNavIcon; children: ShellNavLink[]; href?: undefined };
