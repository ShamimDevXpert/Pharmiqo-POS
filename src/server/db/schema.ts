/**
 * Database schema. Migrations generated from this file live in /drizzle and are the
 * source of truth for deployed databases. Conventions:
 *  - snake_case columns, uuid primary keys (auth tables use Better Auth string ids)
 *  - instants are timestamptz (UTC); business dates are `date`
 *  - money is bigint poisha, quantities are bigint base units (later slices)
 *  - every tenant row carries organization_id
 */
import type { CustomFields, FieldLabels } from "../../lib/custom-fields";
import { relations, sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/* ------------------------------------------------------------------ */
/* Better Auth core tables (field names fixed by Better Auth 1.7)       */
/* ------------------------------------------------------------------ */

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  username: text("username").unique(),
  displayUsername: text("display_username"),
  /** D107: the language of the screens for this person, "en" or "bn". */
  locale: varchar("locale", { length: 5 }).notNull().default("en"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("session_user_id_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("account_user_id_idx").on(t.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

export const rateLimit = pgTable("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

/* ------------------------------------------------------------------ */
/* Tenancy: organization → branches                                     */
/* ------------------------------------------------------------------ */

export const organization = pgTable("organization", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  nameBn: text("name_bn"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const branch = pgTable(
  "branch",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    nameBn: text("name_bn"),
    address: text("address"),
    phone: text("phone"),
    /** What this location's receipts show; null = the business's default layout. */
    invoiceLayoutId: uuid("invoice_layout_id"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("branch_org_code_uq").on(t.organizationId, sql`lower(${t.code})`),
    uniqueIndex("branch_id_org_uq").on(t.id, t.organizationId),
    check("branch_code_format", sql`${t.code} ~ '^[A-Za-z0-9-]{2,16}$'`),
    foreignKey({
      name: "branch_invoice_layout_fk",
      columns: [t.invoiceLayoutId, t.organizationId],
      foreignColumns: [invoiceLayout.id, invoiceLayout.organizationId],
    }).onDelete("restrict"),
  ],
);

/* ------------------------------------------------------------------ */
/* Settings (S01): business, tax rates, layouts, printers               */
/* ------------------------------------------------------------------ */

/** Order taxes. A posted document keeps its own copy of the name and rate, so editing is safe. */
export const taxRate = pgTable(
  "tax_rate",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 60 }).notNull(),
    rateBp: integer("rate_bp").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("tax_rate_org_name_uq").on(t.organizationId, sql`lower(${t.name})`),
    uniqueIndex("tax_rate_id_org_uq").on(t.id, t.organizationId),
    check("tax_rate_name_present", sql`btrim(${t.name}) <> ''`),
    check("tax_rate_range", sql`${t.rateBp} between 0 and 10000`),
  ],
);

/** What a receipt shows around the sale. The figures of the sale itself are always printed. */
export const invoiceLayout = pgTable(
  "invoice_layout",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 60 }).notNull(),
    headerText: varchar("header_text", { length: 200 }),
    footerText: varchar("footer_text", { length: 300 }),
    showBangla: boolean("show_bangla").notNull().default(true),
    showTaxNumber: boolean("show_tax_number").notNull().default(true),
    showLicense: boolean("show_license").notNull().default(true),
    showCustomerMobile: boolean("show_customer_mobile").notNull().default(true),
    showSeller: boolean("show_seller").notNull().default(true),
    showLots: boolean("show_lots").notNull().default(true),
    showWords: boolean("show_words").notNull().default(true),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("invoice_layout_org_name_uq").on(t.organizationId, sql`lower(${t.name})`),
    uniqueIndex("invoice_layout_id_org_uq").on(t.id, t.organizationId),
    uniqueIndex("invoice_layout_one_default_uq")
      .on(t.organizationId)
      .where(sql`${t.isDefault}`),
    check("invoice_layout_name_present", sql`btrim(${t.name}) <> ''`),
  ],
);

/** The business's own sticker sizes, next to the built-in ones. Lengths in tenths of a mm. */
export const labelLayout = pgTable(
  "label_layout",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 60 }).notNull(),
    /** roll: one sticker per page. sheet: a grid on A4. */
    kind: varchar("kind", { length: 5 }).notNull(),
    labelW: integer("label_w").notNull(),
    labelH: integer("label_h").notNull(),
    cols: integer("cols").notNull().default(1),
    rows: integer("rows").notNull().default(1),
    marginTop: integer("margin_top").notNull().default(0),
    marginLeft: integer("margin_left").notNull().default(0),
    gapX: integer("gap_x").notNull().default(0),
    gapY: integer("gap_y").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("label_layout_org_name_uq").on(t.organizationId, sql`lower(${t.name})`),
    uniqueIndex("label_layout_id_org_uq").on(t.id, t.organizationId),
    check("label_layout_name_present", sql`btrim(${t.name}) <> ''`),
    check(
      "label_layout_shape",
      sql`${t.labelW} between 200 and 2100 and ${t.labelH} between 100 and 2970 and ${t.marginTop} >= 0 and ${t.marginLeft} >= 0 and ${t.gapX} >= 0 and ${t.gapY} >= 0 and ((${t.kind} = 'roll' and ${t.cols} = 1 and ${t.rows} = 1 and ${t.marginTop} = 0 and ${t.marginLeft} = 0 and ${t.gapX} = 0 and ${t.gapY} = 0) or (${t.kind} = 'sheet' and ${t.cols} between 1 and 10 and ${t.rows} between 1 and 30 and ${t.marginLeft} + ${t.cols} * ${t.labelW} + (${t.cols} - 1) * ${t.gapX} <= 2100 and ${t.marginTop} + ${t.rows} * ${t.labelH} + (${t.rows} - 1) * ${t.gapY} <= 2970))`,
    ),
  ],
);

/**
 * How a location prints its receipts: the paper, and whether the print window opens by itself.
 * A web page cannot pick the device; the browser prints to the printer chosen on that computer.
 */
export const receiptPrinter = pgTable(
  "receipt_printer",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    branchId: uuid("branch_id").notNull(),
    name: varchar("name", { length: 60 }).notNull(),
    paper: varchar("paper", { length: 4 }).notNull(),
    autoPrint: boolean("auto_print").notNull().default(false),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("receipt_printer_branch_name_uq").on(t.branchId, sql`lower(${t.name})`),
    uniqueIndex("receipt_printer_one_default_uq")
      .on(t.branchId)
      .where(sql`${t.isDefault}`),
    index("receipt_printer_org_idx").on(t.organizationId),
    foreignKey({
      name: "receipt_printer_branch_fk",
      columns: [t.branchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    check("receipt_printer_name_present", sql`btrim(${t.name}) <> ''`),
    check("receipt_printer_paper", sql`${t.paper} in ('80mm', 'a4')`),
  ],
);

/** One row per business, created with it by a trigger; the names stay on `organization`. */
export const businessSetting = pgTable(
  "business_setting",
  {
    organizationId: uuid("organization_id")
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    address: varchar("address", { length: 300 }),
    phone: varchar("phone", { length: 20 }),
    email: varchar("email", { length: 254 }),
    website: varchar("website", { length: 200 }),
    /** BIN / VAT registration number. */
    taxNumber: varchar("tax_number", { length: 40 }),
    /** Drug licence number. */
    licenseNo: varchar("license_no", { length: 60 }),
    /** Goods expiring within this many days are "expiring soon". */
    expiryAlertDays: integer("expiry_alert_days").notNull().default(90),
    /** Sale totals are rounded to this many poisha; 0 = not rounded. */
    roundTo: integer("round_to").notNull().default(0),
    /** The tax a new sale starts with; null = none. */
    defaultTaxId: uuid("default_tax_id"),
    /** A built-in sticker size or the id of a `label_layout`. */
    defaultLabelLayout: varchar("default_label_layout", { length: 40 })
      .notNull()
      .default("roll-38x25"),
    /** Names of the extra fields; a field without a name is not used. */
    fieldLabels: jsonb("field_labels").$type<FieldLabels>().notNull().default({}),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({
      name: "business_setting_default_tax_fk",
      columns: [t.defaultTaxId, t.organizationId],
      foreignColumns: [taxRate.id, taxRate.organizationId],
    }).onDelete("restrict"),
    check("business_setting_alert_days", sql`${t.expiryAlertDays} between 1 and 730`),
    check("business_setting_round_to", sql`${t.roundTo} in (0, 100, 500)`),
    check("business_setting_field_labels", sql`jsonb_typeof(${t.fieldLabels}) = 'object'`),
  ],
);

/**
 * What a sale, a saved cart or a purchase adds to its goods (D100): a copy of the tax's name and
 * rate, the tax, shipping, and the rounding of the total.
 */
const chargeColumns = () => ({
  taxRateId: uuid("tax_rate_id"),
  taxName: varchar("tax_name", { length: 60 }),
  taxRateBp: integer("tax_rate_bp").notNull().default(0),
  taxAmount: bigint("tax_amount", { mode: "number" }).notNull().default(0),
  shippingAmount: bigint("shipping_amount", { mode: "number" }).notNull().default(0),
  shippingNote: varchar("shipping_note", { length: 200 }),
  roundOff: bigint("round_off", { mode: "number" }).notNull().default(0),
});

/* ------------------------------------------------------------------ */
/* Roles, permissions and memberships                                   */
/* ------------------------------------------------------------------ */

export const role = pgTable(
  "role",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    /** System roles (Owner) cannot be edited or deleted. */
    isSystem: boolean("is_system").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("role_org_name_uq").on(t.organizationId, sql`lower(${t.name})`),
    uniqueIndex("role_id_org_uq").on(t.id, t.organizationId),
  ],
);

export const rolePermission = pgTable(
  "role_permission",
  {
    roleId: uuid("role_id")
      .notNull()
      .references(() => role.id, { onDelete: "cascade" }),
    /** Permission key from src/server/auth/permissions.ts, e.g. "sales.create". */
    permission: text("permission").notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permission] })],
);

export const membershipStatus = pgEnum("membership_status", ["active", "disabled"]);

export const membership = pgTable(
  "membership",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    roleId: uuid("role_id").notNull(),
    status: membershipStatus("status").notNull().default("active"),
    /** S23 "All Locations": access every current and future branch. */
    allBranches: boolean("all_branches").notNull().default(false),
    /** S23 "Max sales discount percent", in basis points (null = role default / none). */
    maxDiscountBp: integer("max_discount_bp"),
    /** S23 "Allow login": when false the person is a staff record only and cannot obtain a session. */
    loginEnabled: boolean("login_enabled").notNull().default(true),
    /** S23 profile fields (per organization). */
    prefix: varchar("prefix", { length: 16 }),
    firstName: varchar("first_name", { length: 60 }).notNull().default(""),
    lastName: varchar("last_name", { length: 60 }),
    mobile: varchar("mobile", { length: 20 }),
    /** S23 "Sales Commission Percentage", basis points (report-only, Q3). */
    commissionBp: integer("commission_bp").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("membership_org_user_uq").on(t.organizationId, t.userId),
    uniqueIndex("membership_id_org_uq").on(t.id, t.organizationId),
    // A membership can only use a role of its own organization.
    foreignKey({
      name: "membership_role_same_org_fk",
      columns: [t.roleId, t.organizationId],
      foreignColumns: [role.id, role.organizationId],
    }).onDelete("restrict"),
    index("membership_user_idx").on(t.userId),
    check(
      "membership_max_discount_range",
      sql`${t.maxDiscountBp} is null or (${t.maxDiscountBp} between 0 and 10000)`,
    ),
    check("membership_commission_range", sql`${t.commissionBp} between 0 and 10000`),
  ],
);

export const membershipBranch = pgTable(
  "membership_branch",
  {
    organizationId: uuid("organization_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    branchId: uuid("branch_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.membershipId, t.branchId] }),
    // Both sides must belong to the same organization (cross-tenant grants are impossible).
    foreignKey({
      name: "membership_branch_membership_fk",
      columns: [t.membershipId, t.organizationId],
      foreignColumns: [membership.id, membership.organizationId],
    }).onDelete("cascade"),
    foreignKey({
      name: "membership_branch_branch_fk",
      columns: [t.branchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
  ],
);

/* ------------------------------------------------------------------ */
/* Audit (append-only; UPDATE/DELETE blocked by trigger in migration)   */
/* ------------------------------------------------------------------ */

/** S01/S02 sales commission agents: people paid commission on sales; not staff logins. */
export const commissionAgent = pgTable(
  "commission_agent",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    prefix: varchar("prefix", { length: 16 }),
    firstName: varchar("first_name", { length: 60 }).notNull(),
    lastName: varchar("last_name", { length: 60 }),
    email: varchar("email", { length: 254 }),
    /** Kept as text so leading zeros and +880 survive. */
    mobile: varchar("mobile", { length: 20 }),
    address: varchar("address", { length: 500 }),
    commissionBp: integer("commission_bp").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("commission_agent_org_idx").on(t.organizationId),
    // Lets later sales rows reference (agent, organization) so an agent cannot cross organizations.
    uniqueIndex("commission_agent_id_org_uq").on(t.id, t.organizationId),
    check("commission_agent_commission_range", sql`${t.commissionBp} between 0 and 10000`),
  ],
);

/* ------------------------------------------------------------------ */
/* Contacts (M02.04): suppliers, customers, customer groups              */
/* ------------------------------------------------------------------ */

/** V01 0:19 customer groups; discount applied by POS (M05) to the group's customers. */
export const customerGroup = pgTable(
  "customer_group",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 60 }).notNull(),
    discountBp: integer("discount_bp").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("customer_group_org_name_uq").on(t.organizationId, sql`lower(${t.name})`),
    uniqueIndex("customer_group_id_org_uq").on(t.id, t.organizationId),
    check("customer_group_discount_range", sql`${t.discountBp} between 0 and 10000`),
  ],
);

export const contactType = pgEnum("contact_type", ["supplier", "customer", "both"]);
export const contactKind = pgEnum("contact_kind", ["individual", "business"]);
export const payTermUnit = pgEnum("pay_term_unit", ["days", "months"]);

/**
 * D01 §3 contacts. Balances (opening, due, advance) are NOT columns: they are derived from posted
 * ledger rows added in M04/M06 (D26).
 */
export const contact = pgTable(
  "contact",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    type: contactType("type").notNull(),
    kind: contactKind("kind").notNull().default("individual"),
    /** "Contact ID" in V01; auto CO0001… when left blank. */
    code: varchar("code", { length: 30 }).notNull(),
    prefix: varchar("prefix", { length: 16 }),
    firstName: varchar("first_name", { length: 60 }),
    middleName: varchar("middle_name", { length: 60 }),
    lastName: varchar("last_name", { length: 60 }),
    businessName: varchar("business_name", { length: 120 }),
    mobile: varchar("mobile", { length: 20 }),
    alternateNumber: varchar("alternate_number", { length: 20 }),
    email: varchar("email", { length: 254 }),
    taxNumber: varchar("tax_number", { length: 40 }),
    address: varchar("address", { length: 500 }),
    payTermValue: integer("pay_term_value"),
    payTermUnit: payTermUnit("pay_term_unit"),
    /** Customers only; null = no limit. Poisha. */
    creditLimit: bigint("credit_limit", { mode: "number" }),
    customerGroupId: uuid("customer_group_id"),
    /** Extra fields, named in Settings (`business_setting.field_labels`). */
    customFields: jsonb("custom_fields").$type<CustomFields>().notNull().default({}),
    isActive: boolean("is_active").notNull().default(true),
    /** The organization's Walk-in Customer used by POS cash sales; protected. */
    isDefault: boolean("is_default").notNull().default(false),
    createdBy: text("created_by").references(() => user.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("contact_org_type_idx").on(t.organizationId, t.type),
    uniqueIndex("contact_org_code_uq").on(t.organizationId, sql`lower(${t.code})`),
    uniqueIndex("contact_id_org_uq").on(t.id, t.organizationId),
    uniqueIndex("contact_one_default_uq")
      .on(t.organizationId)
      .where(sql`${t.isDefault}`),
    foreignKey({
      name: "contact_customer_group_fk",
      columns: [t.customerGroupId, t.organizationId],
      foreignColumns: [customerGroup.id, customerGroup.organizationId],
    }).onDelete("restrict"),
    check(
      "contact_name_by_kind",
      sql`(${t.kind} = 'individual' and coalesce(${t.firstName}, '') <> '') or (${t.kind} = 'business' and coalesce(${t.businessName}, '') <> '')`,
    ),
    check("contact_mobile_required", sql`${t.isDefault} or coalesce(${t.mobile}, '') <> ''`),
    check(
      "contact_pay_term_pair",
      sql`(${t.payTermValue} is null) = (${t.payTermUnit} is null) and (${t.payTermValue} is null or ${t.payTermValue} between 1 and 3650)`,
    ),
    check(
      "contact_customer_fields",
      sql`${t.type} <> 'supplier' or (${t.creditLimit} is null and ${t.customerGroupId} is null)`,
    ),
    check("contact_credit_limit_nonneg", sql`${t.creditLimit} is null or ${t.creditLimit} >= 0`),
    check(
      "contact_default_is_customer",
      sql`not ${t.isDefault} or (${t.type} = 'customer' and ${t.isActive})`,
    ),
  ],
);

/* ------------------------------------------------------------------ */
/* Catalog (M03)                                                         */
/* ------------------------------------------------------------------ */
/* Stock (M04): batches, append-only ledger, balances                   */
/* ------------------------------------------------------------------ */

/** Grows with each module: purchases, sales, transfers and adjustments add their own types. */
export const stockMovementType = pgEnum("stock_movement_type", [
  "opening",
  "opening_reversal",
  "purchase",
  "purchase_return",
  "sale",
  // Units released from quarantine back to the shelf (D108).
  "return_release",
  // Between two locations (D114). A cancelled transfer puts its units back: `transfer_return`.
  "transfer_out",
  "transfer_in",
  "transfer_return",
  // A stock adjustment (D117).
  "adjustment_in",
  "adjustment_out",
]);

/** One receipt line: a quantity of one product with one lot, expiry and cost (D36). */
export const batch = pgTable(
  "batch",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    productId: uuid("product_id").notNull(),
    lotNumber: varchar("lot_number", { length: 40 }),
    /** Null = the goods do not expire (explicitly chosen at receipt). */
    expiryDate: date("expiry_date", { mode: "string" }),
    /** Cost per stock unit, poisha; 0 = free goods. */
    unitCost: bigint("unit_cost", { mode: "number" }).notNull(),
    /** How the batch entered the business. */
    source: stockMovementType("source").notNull(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("batch_id_org_uq").on(t.id, t.organizationId),
    uniqueIndex("batch_id_product_uq").on(t.id, t.productId),
    index("batch_product_expiry_idx").on(t.productId, t.expiryDate),
    foreignKey({
      name: "batch_product_fk",
      columns: [t.productId, t.organizationId],
      foreignColumns: [product.id, product.organizationId],
    }).onDelete("restrict"),
    check("batch_unit_cost_nonneg", sql`${t.unitCost} >= 0`),
    check("batch_lot_present", sql`${t.lotNumber} is null or btrim(${t.lotNumber}) <> ''`),
  ],
);

export const stockTransferStatus = pgEnum("stock_transfer_status", [
  "pending",
  "in_transit",
  "received",
  "cancelled",
]);

/**
 * D114 stock on its way between two locations. Pending moves nothing and can be edited; sending
 * takes the units out of the first location; receiving puts them into the second. Migration 0022
 * keeps the order of the states and checks the ledger against the lines at commit.
 */
export const stockTransfer = pgTable(
  "stock_transfer",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    /** ST<year>/NNNN */
    refNo: varchar("ref_no", { length: 20 }).notNull(),
    fromBranchId: uuid("from_branch_id").notNull(),
    toBranchId: uuid("to_branch_id").notNull(),
    status: stockTransferStatus("status").notNull().default("pending"),
    /** Business day it was entered. */
    businessDate: date("business_date", { mode: "string" }).notNull(),
    note: varchar("note", { length: 300 }),
    /** Goes up with every change, so nobody sends or edits what they have not seen. */
    version: integer("version").notNull().default(1),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
    sentOn: date("sent_on", { mode: "string" }),
    sentBy: text("sent_by").references(() => user.id, { onDelete: "restrict" }),
    /** The day it was received or cancelled, by whom, and what they said about it. */
    closedOn: date("closed_on", { mode: "string" }),
    closedBy: text("closed_by").references(() => user.id, { onDelete: "restrict" }),
    closeNote: varchar("close_note", { length: 300 }),
  },
  (t) => [
    uniqueIndex("stock_transfer_org_ref_uq").on(t.organizationId, t.refNo),
    uniqueIndex("stock_transfer_id_org_uq").on(t.id, t.organizationId),
    index("stock_transfer_from_idx").on(t.fromBranchId, t.status),
    index("stock_transfer_to_idx").on(t.toBranchId, t.status),
    index("stock_transfer_date_idx").on(t.organizationId, t.businessDate),
    foreignKey({
      name: "stock_transfer_from_fk",
      columns: [t.fromBranchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "stock_transfer_to_fk",
      columns: [t.toBranchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    check("stock_transfer_two_places", sql`${t.fromBranchId} <> ${t.toBranchId}`),
    check(
      "stock_transfer_sent",
      sql`(${t.sentOn} is null) = (${t.sentBy} is null) and (${t.status} <> 'pending' or ${t.sentOn} is null) and (${t.status} not in ('in_transit', 'received') or ${t.sentOn} is not null)`,
    ),
    check(
      "stock_transfer_closed",
      sql`(${t.closedOn} is null) = (${t.closedBy} is null) and (${t.status} in ('received', 'cancelled')) = (${t.closedOn} is not null) and (${t.closeNote} is null or ${t.closedOn} is not null)`,
    ),
    check(
      "stock_transfer_texts_present",
      sql`(${t.note} is null or btrim(${t.note}) <> '') and (${t.closeNote} is null or btrim(${t.closeNote}) <> '')`,
    ),
  ],
);

export const stockTransferLine = pgTable(
  "stock_transfer_line",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    transferId: uuid("transfer_id").notNull(),
    lineNo: integer("line_no").notNull(),
    productId: uuid("product_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    /** Stock units sent. */
    quantity: integer("quantity").notNull(),
    /** Stock units that arrived; what is missing left the business. Null until received. */
    receivedQuantity: integer("received_quantity"),
  },
  (t) => [
    uniqueIndex("stock_transfer_line_no_uq").on(t.transferId, t.lineNo),
    uniqueIndex("stock_transfer_line_batch_uq").on(t.transferId, t.batchId),
    index("stock_transfer_line_product_idx").on(t.productId),
    foreignKey({
      name: "stock_transfer_line_transfer_fk",
      columns: [t.transferId, t.organizationId],
      foreignColumns: [stockTransfer.id, stockTransfer.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "stock_transfer_line_batch_fk",
      columns: [t.batchId, t.productId],
      foreignColumns: [batch.id, batch.productId],
    }).onDelete("restrict"),
    foreignKey({
      name: "stock_transfer_line_batch_org_fk",
      columns: [t.batchId, t.organizationId],
      foreignColumns: [batch.id, batch.organizationId],
    }).onDelete("restrict"),
    check("stock_transfer_line_quantity_positive", sql`${t.quantity} > 0`),
    check(
      "stock_transfer_line_received_range",
      sql`${t.receivedQuantity} is null or ${t.receivedQuantity} between 0 and ${t.quantity}`,
    ),
  ],
);

export const stockAdjustmentStatus = pgEnum("stock_adjustment_status", [
  "pending",
  "applied",
  "rejected",
  "withdrawn",
]);
export const stockAdjustmentDirection = pgEnum("stock_adjustment_direction", [
  "increase",
  "decrease",
]);
export const stockAdjustmentReason = pgEnum("stock_adjustment_reason", [
  "expired",
  "damaged",
  "lost",
  "found",
  "count",
  "other",
]);

/**
 * D117 a correction of the stock of one location. Stock moves only when it is applied: at once by
 * someone who may approve, otherwise when such a person approves it. Then it never changes.
 */
export const stockAdjustment = pgTable(
  "stock_adjustment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    /** SA<year>/NNNN */
    refNo: varchar("ref_no", { length: 20 }).notNull(),
    branchId: uuid("branch_id").notNull(),
    direction: stockAdjustmentDirection("direction").notNull(),
    reason: stockAdjustmentReason("reason").notNull(),
    status: stockAdjustmentStatus("status").notNull().default("pending"),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    note: varchar("note", { length: 300 }),
    version: integer("version").notNull().default(1),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
    /** The day it was applied, rejected or withdrawn, by whom, and what they said about it. */
    decidedOn: date("decided_on", { mode: "string" }),
    decidedBy: text("decided_by").references(() => user.id, { onDelete: "restrict" }),
    decisionNote: varchar("decision_note", { length: 300 }),
  },
  (t) => [
    uniqueIndex("stock_adjustment_org_ref_uq").on(t.organizationId, t.refNo),
    uniqueIndex("stock_adjustment_id_org_uq").on(t.id, t.organizationId),
    index("stock_adjustment_branch_idx").on(t.branchId, t.status),
    index("stock_adjustment_date_idx").on(t.organizationId, t.businessDate),
    foreignKey({
      name: "stock_adjustment_branch_fk",
      columns: [t.branchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    check(
      "stock_adjustment_reason_fits",
      sql`${t.reason} in ('count', 'other') or (${t.direction} = 'increase') = (${t.reason} = 'found')`,
    ),
    check("stock_adjustment_other_explained", sql`${t.reason} <> 'other' or ${t.note} is not null`),
    check(
      "stock_adjustment_decided",
      sql`(${t.decidedOn} is null) = (${t.decidedBy} is null) and (${t.status} = 'pending') = (${t.decidedOn} is null) and (${t.decisionNote} is null or ${t.decidedOn} is not null)`,
    ),
    check(
      "stock_adjustment_texts_present",
      sql`(${t.note} is null or btrim(${t.note}) <> '') and (${t.decisionNote} is null or btrim(${t.decisionNote}) <> '')`,
    ),
  ],
);

export const stockAdjustmentLine = pgTable(
  "stock_adjustment_line",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    adjustmentId: uuid("adjustment_id").notNull(),
    lineNo: integer("line_no").notNull(),
    productId: uuid("product_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    /** Stock units, always positive; the adjustment says which way. */
    quantity: integer("quantity").notNull(),
  },
  (t) => [
    uniqueIndex("stock_adjustment_line_no_uq").on(t.adjustmentId, t.lineNo),
    uniqueIndex("stock_adjustment_line_batch_uq").on(t.adjustmentId, t.batchId),
    index("stock_adjustment_line_product_idx").on(t.productId),
    foreignKey({
      name: "stock_adjustment_line_adjustment_fk",
      columns: [t.adjustmentId, t.organizationId],
      foreignColumns: [stockAdjustment.id, stockAdjustment.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "stock_adjustment_line_batch_fk",
      columns: [t.batchId, t.productId],
      foreignColumns: [batch.id, batch.productId],
    }).onDelete("restrict"),
    foreignKey({
      name: "stock_adjustment_line_batch_org_fk",
      columns: [t.batchId, t.organizationId],
      foreignColumns: [batch.id, batch.organizationId],
    }).onDelete("restrict"),
    check("stock_adjustment_line_quantity_positive", sql`${t.quantity} > 0`),
  ],
);

/** D119 where a product stands at one location. `product.rack_location` stays the general one. */
export const productPosition = pgTable(
  "product_position",
  {
    organizationId: uuid("organization_id").notNull(),
    productId: uuid("product_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    rack: varchar("rack", { length: 30 }),
    rowName: varchar("row_name", { length: 30 }),
    position: varchar("position", { length: 30 }),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: "product_position_pk", columns: [t.productId, t.branchId] }),
    foreignKey({
      name: "product_position_product_fk",
      columns: [t.productId, t.organizationId],
      foreignColumns: [product.id, product.organizationId],
    }).onDelete("cascade"),
    foreignKey({
      name: "product_position_branch_fk",
      columns: [t.branchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    check(
      "product_position_present",
      sql`coalesce(${t.rack}, ${t.rowName}, ${t.position}) is not null and (${t.rack} is null or btrim(${t.rack}) <> '') and (${t.rowName} is null or btrim(${t.rowName}) <> '') and (${t.position} is null or btrim(${t.position}) <> '')`,
    ),
  ],
);

/** Append-only stock ledger (UPDATE/DELETE blocked by trigger in migration 0008). */
export const stockMovement = pgTable(
  "stock_movement",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    branchId: uuid("branch_id").notNull(),
    productId: uuid("product_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    type: stockMovementType("type").notNull(),
    /** Signed, in stock units: positive in, negative out. */
    quantity: integer("quantity").notNull(),
    /** Cost per stock unit at the time, poisha. */
    unitCost: bigint("unit_cost", { mode: "number" }).notNull(),
    /** Calendar date of the business day (Asia/Dhaka). */
    businessDate: date("business_date", { mode: "string" }).notNull(),
    note: varchar("note", { length: 300 }),
    /** The transfer or the adjustment that moved it; null for every other type. */
    transferId: uuid("transfer_id"),
    adjustmentId: uuid("adjustment_id"),
    actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("stock_movement_batch_idx").on(t.batchId, t.branchId),
    index("stock_movement_transfer_idx")
      .on(t.transferId)
      .where(sql`${t.transferId} is not null`),
    index("stock_movement_adjustment_idx")
      .on(t.adjustmentId)
      .where(sql`${t.adjustmentId} is not null`),
    foreignKey({
      name: "stock_movement_transfer_fk",
      columns: [t.transferId, t.organizationId],
      foreignColumns: [stockTransfer.id, stockTransfer.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "stock_movement_adjustment_fk",
      columns: [t.adjustmentId, t.organizationId],
      foreignColumns: [stockAdjustment.id, stockAdjustment.organizationId],
    }).onDelete("restrict"),
    check(
      "stock_movement_document",
      sql`(${t.type}::text like 'transfer%') = (${t.transferId} is not null) and (${t.type}::text like 'adjustment%') = (${t.adjustmentId} is not null)`,
    ),
    index("stock_movement_product_idx").on(t.organizationId, t.productId, t.createdAt),
    foreignKey({
      name: "stock_movement_branch_fk",
      columns: [t.branchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "stock_movement_batch_fk",
      columns: [t.batchId, t.productId],
      foreignColumns: [batch.id, batch.productId],
    }).onDelete("restrict"),
    foreignKey({
      name: "stock_movement_batch_org_fk",
      columns: [t.batchId, t.organizationId],
      foreignColumns: [batch.id, batch.organizationId],
    }).onDelete("restrict"),
    check("stock_movement_quantity_nonzero", sql`${t.quantity} <> 0`),
    check("stock_movement_unit_cost_nonneg", sql`${t.unitCost} >= 0`),
  ],
);

/** Quantity on hand per branch and batch; always the sum of that pair's movements. */
export const stockBalance = pgTable(
  "stock_balance",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    branchId: uuid("branch_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    productId: uuid("product_id").notNull(),
    quantity: integer("quantity").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: "stock_balance_pk", columns: [t.branchId, t.batchId] }),
    index("stock_balance_product_idx").on(t.organizationId, t.productId, t.branchId),
    foreignKey({
      name: "stock_balance_branch_fk",
      columns: [t.branchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "stock_balance_batch_fk",
      columns: [t.batchId, t.productId],
      foreignColumns: [batch.id, batch.productId],
    }).onDelete("restrict"),
    foreignKey({
      name: "stock_balance_batch_org_fk",
      columns: [t.batchId, t.organizationId],
      foreignColumns: [batch.id, batch.organizationId],
    }).onDelete("restrict"),
    check("stock_balance_nonneg", sql`${t.quantity} >= 0`),
  ],
);

/** A posted request, so that a retry returns the first answer instead of posting twice. */
export const idempotencyKey = pgTable(
  "idempotency_key",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    /** What was posted, e.g. "opening-stock". */
    scope: text("scope").notNull(),
    key: text("key").notNull(),
    /** SHA-256 of the request, to refuse the same key with different content. */
    requestHash: text("request_hash").notNull(),
    response: jsonb("response").$type<unknown>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ name: "idempotency_key_pk", columns: [t.organizationId, t.scope, t.key] })],
);

/* ------------------------------------------------------------------ */

/** D01 §4.1 units. A unit may be defined as N × a plain base unit (e.g. Box = 10 × Strip). */
export const unit = pgTable(
  "unit",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 60 }).notNull(),
    shortName: varchar("short_name", { length: 16 }).notNull(),
    allowDecimal: boolean("allow_decimal").notNull().default(false),
    baseUnitId: uuid("base_unit_id"),
    baseMultiplier: integer("base_multiplier"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("unit_org_name_uq").on(t.organizationId, sql`lower(${t.name})`),
    uniqueIndex("unit_id_org_uq").on(t.id, t.organizationId),
    index("unit_base_idx").on(t.baseUnitId),
    foreignKey({
      name: "unit_base_unit_fk",
      columns: [t.baseUnitId, t.organizationId],
      foreignColumns: [t.id, t.organizationId],
    }).onDelete("restrict"),
    check(
      "unit_base_pair",
      sql`(${t.baseUnitId} is null) = (${t.baseMultiplier} is null) and (${t.baseMultiplier} is null or ${t.baseMultiplier} between 2 and 100000)`,
    ),
    check("unit_not_own_base", sql`${t.baseUnitId} is null or ${t.baseUnitId} <> ${t.id}`),
  ],
);

/** V01 0:39 product categories. */
export const category = pgTable(
  "category",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 80 }).notNull(),
    code: varchar("code", { length: 30 }),
    description: varchar("description", { length: 255 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("category_org_name_uq").on(t.organizationId, sql`lower(${t.name})`),
    uniqueIndex("category_org_code_uq")
      .on(t.organizationId, sql`lower(${t.code})`)
      .where(sql`${t.code} is not null`),
    uniqueIndex("category_id_org_uq").on(t.id, t.organizationId),
  ],
);

/** D01 §4.2 brands: for medicines, the manufacturer or marketing company. */
export const brand = pgTable(
  "brand",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 80 }).notNull(),
    description: varchar("description", { length: 255 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("brand_org_name_uq").on(t.organizationId, sql`lower(${t.name})`),
    uniqueIndex("brand_id_org_uq").on(t.id, t.organizationId),
  ],
);

export const barcodeType = pgEnum("barcode_type", ["c128", "c39", "ean13", "ean8", "upca"]);

/**
 * D01 §4.3 product. One stock unit per product (D30); prices are poisha per stock unit.
 * Stock is never a column here: it is derived from the stock ledger (M04).
 */
export const product = pgTable(
  "product",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 150 }).notNull(),
    genericName: varchar("generic_name", { length: 150 }),
    strength: varchar("strength", { length: 60 }),
    sku: varchar("sku", { length: 40 }).notNull(),
    barcodeType: barcodeType("barcode_type").notNull().default("c128"),
    /** Stock unit: the smallest unit sold; never a multiple of another unit. */
    unitId: uuid("unit_id").notNull(),
    categoryId: uuid("category_id"),
    brandId: uuid("brand_id"),
    /** Low-stock threshold in stock units; null = no alert. */
    alertQuantity: integer("alert_quantity"),
    /** Default purchase price per stock unit, poisha; null = not known yet. */
    purchasePrice: bigint("purchase_price", { mode: "number" }),
    /** Default selling price per stock unit, poisha. */
    sellingPrice: bigint("selling_price", { mode: "number" }).notNull(),
    rackLocation: varchar("rack_location", { length: 60 }),
    description: varchar("description", { length: 1000 }),
    /** Extra fields, named in Settings (`business_setting.field_labels`). */
    customFields: jsonb("custom_fields").$type<CustomFields>().notNull().default({}),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: text("created_by").references(() => user.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("product_org_sku_uq").on(t.organizationId, sql`lower(${t.sku})`),
    uniqueIndex("product_id_org_uq").on(t.id, t.organizationId),
    index("product_org_name_idx").on(t.organizationId, sql`lower(${t.name})`),
    index("product_unit_idx").on(t.unitId),
    index("product_category_idx").on(t.categoryId),
    index("product_brand_idx").on(t.brandId),
    foreignKey({
      name: "product_unit_fk",
      columns: [t.unitId, t.organizationId],
      foreignColumns: [unit.id, unit.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "product_category_fk",
      columns: [t.categoryId, t.organizationId],
      foreignColumns: [category.id, category.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "product_brand_fk",
      columns: [t.brandId, t.organizationId],
      foreignColumns: [brand.id, brand.organizationId],
    }).onDelete("restrict"),
    check("product_name_present", sql`btrim(${t.name}) <> ''`),
    check("product_sku_present", sql`btrim(${t.sku}) <> ''`),
    check("product_selling_price_positive", sql`${t.sellingPrice} > 0`),
    check(
      "product_purchase_price_nonneg",
      sql`${t.purchasePrice} is null or ${t.purchasePrice} >= 0`,
    ),
    check(
      "product_alert_quantity_nonneg",
      sql`${t.alertQuantity} is null or ${t.alertQuantity} >= 0`,
    ),
  ],
);

/** Pack sizes of one product: 1 pack unit = `quantity` stock units (Strip = 10 tablets). */
export const productPack = pgTable(
  "product_pack",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    productId: uuid("product_id").notNull(),
    unitId: uuid("unit_id").notNull(),
    quantity: integer("quantity").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("product_pack_product_unit_uq").on(t.productId, t.unitId),
    index("product_pack_unit_idx").on(t.unitId),
    foreignKey({
      name: "product_pack_product_fk",
      columns: [t.productId, t.organizationId],
      foreignColumns: [product.id, product.organizationId],
    }).onDelete("cascade"),
    foreignKey({
      name: "product_pack_unit_fk",
      columns: [t.unitId, t.organizationId],
      foreignColumns: [unit.id, unit.organizationId],
    }).onDelete("restrict"),
    check("product_pack_quantity_range", sql`${t.quantity} between 2 and 100000`),
  ],
);

/** Extra scan codes of a product (manufacturer pack barcodes). The SKU is not repeated here. */
export const productBarcode = pgTable(
  "product_barcode",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    productId: uuid("product_id").notNull(),
    code: varchar("code", { length: 40 }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("product_barcode_org_code_uq").on(t.organizationId, sql`lower(${t.code})`),
    index("product_barcode_product_idx").on(t.productId),
    foreignKey({
      name: "product_barcode_product_fk",
      columns: [t.productId, t.organizationId],
      foreignColumns: [product.id, product.organizationId],
    }).onDelete("cascade"),
    check("product_barcode_code_present", sql`btrim(${t.code}) <> ''`),
  ],
);

/* ------------------------------------------------------------------ */
/* Purchases (M04.02)                                                    */
/* ------------------------------------------------------------------ */

export const purchaseStatus = pgEnum("purchase_status", ["ordered", "received"]);
export const discountType = pgEnum("discount_type", ["none", "fixed", "percent"]);

/** Last number handed out per organization, document kind and year (PO2026/0001 …). */
export const documentSequence = pgTable(
  "document_sequence",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    year: integer("year").notNull(),
    lastNumber: integer("last_number").notNull(),
  },
  (t) => [
    primaryKey({ name: "document_sequence_pk", columns: [t.organizationId, t.kind, t.year] }),
    check("document_sequence_positive", sql`${t.lastNumber} > 0`),
  ],
);

/**
 * D01 §5.1 purchase (D39). Ordered: editable, no stock. Received: posted, never changed again;
 * its lines point at the batches that were created. Money is poisha.
 */
export const purchase = pgTable(
  "purchase",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    branchId: uuid("branch_id").notNull(),
    supplierId: uuid("supplier_id").notNull(),
    referenceNo: varchar("reference_no", { length: 30 }).notNull(),
    /** Calendar date on the supplier's invoice (Asia/Dhaka). */
    purchaseDate: date("purchase_date", { mode: "string" }).notNull(),
    status: purchaseStatus("status").notNull().default("ordered"),
    payTermValue: integer("pay_term_value"),
    payTermUnit: payTermUnit("pay_term_unit"),
    discountType: discountType("discount_type").notNull().default("none"),
    /** Poisha when fixed, basis points when percent, 0 when none. */
    discountValue: bigint("discount_value", { mode: "number" }).notNull().default(0),
    subtotal: bigint("subtotal", { mode: "number" }).notNull(),
    discountAmount: bigint("discount_amount", { mode: "number" }).notNull(),
    ...chargeColumns(),
    total: bigint("total", { mode: "number" }).notNull(),
    note: varchar("note", { length: 500 }),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    receivedBy: text("received_by").references(() => user.id, { onDelete: "restrict" }),
    createdBy: text("created_by").references(() => user.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("purchase_org_reference_uq").on(t.organizationId, sql`lower(${t.referenceNo})`),
    uniqueIndex("purchase_id_org_uq").on(t.id, t.organizationId),
    index("purchase_org_date_idx").on(t.organizationId, t.purchaseDate),
    index("purchase_supplier_idx").on(t.supplierId),
    index("purchase_branch_idx").on(t.branchId),
    foreignKey({
      name: "purchase_branch_fk",
      columns: [t.branchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "purchase_supplier_fk",
      columns: [t.supplierId, t.organizationId],
      foreignColumns: [contact.id, contact.organizationId],
    }).onDelete("restrict"),
    check("purchase_reference_present", sql`btrim(${t.referenceNo}) <> ''`),
    check(
      "purchase_pay_term_pair",
      sql`(${t.payTermValue} is null) = (${t.payTermUnit} is null) and (${t.payTermValue} is null or ${t.payTermValue} between 1 and 3650)`,
    ),
    check(
      "purchase_discount_value",
      sql`(${t.discountType} = 'none' and ${t.discountValue} = 0) or (${t.discountType} = 'fixed' and ${t.discountValue} >= 0) or (${t.discountType} = 'percent' and ${t.discountValue} between 0 and 10000)`,
    ),
    check(
      "purchase_totals",
      sql`${t.subtotal} >= 0 and ${t.discountAmount} between 0 and ${t.subtotal} and ${t.total} >= 0 and ${t.total} = ${t.subtotal} - ${t.discountAmount} + ${t.taxAmount} + ${t.shippingAmount} + ${t.roundOff}`,
    ),
    check(
      "purchase_charges",
      sql`${t.taxRateBp} between 0 and 10000 and ${t.taxAmount} >= 0 and (${t.taxRateBp} > 0 or ${t.taxAmount} = 0) and ${t.shippingAmount} >= 0 and ${t.roundOff} between -9999 and 9999 and (${t.taxRateId} is null) = (${t.taxName} is null) and (${t.taxRateId} is not null or ${t.taxRateBp} = 0) and (${t.shippingNote} is null or btrim(${t.shippingNote}) <> '')`,
    ),
    foreignKey({
      name: "purchase_tax_rate_fk",
      columns: [t.taxRateId, t.organizationId],
      foreignColumns: [taxRate.id, taxRate.organizationId],
    }).onDelete("restrict"),
    check(
      "purchase_received_pair",
      sql`(${t.status} = 'received') = (${t.receivedAt} is not null)`,
    ),
  ],
);

/** One product on a purchase, as entered (stock unit or a pack size) and in stock units. */
export const purchaseLine = pgTable(
  "purchase_line",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    purchaseId: uuid("purchase_id").notNull(),
    lineNo: integer("line_no").notNull(),
    productId: uuid("product_id").notNull(),
    /** The unit the line was entered in: the product's stock unit or one of its pack sizes. */
    unitId: uuid("unit_id").notNull(),
    /** Stock units per entered unit at the time (1 for the stock unit). */
    packQuantity: integer("pack_quantity").notNull(),
    enteredQuantity: integer("entered_quantity").notNull(),
    /** Stock units: entered quantity × pack quantity. */
    quantity: integer("quantity").notNull(),
    /** Poisha per entered unit; 0 = free goods (D01 §5.4). */
    unitCost: bigint("unit_cost", { mode: "number" }).notNull(),
    lineTotal: bigint("line_total", { mode: "number" }).notNull(),
    lotNumber: varchar("lot_number", { length: 40 }),
    expiryDate: date("expiry_date", { mode: "string" }),
    /** The goods do not expire. With no date and this false, expiry is still to be entered. */
    noExpiry: boolean("no_expiry").notNull().default(false),
    /** Set when the purchase is received. */
    batchId: uuid("batch_id"),
  },
  (t) => [
    uniqueIndex("purchase_line_no_uq").on(t.purchaseId, t.lineNo),
    index("purchase_line_product_idx").on(t.productId),
    index("purchase_line_unit_idx").on(t.unitId),
    index("purchase_line_batch_idx").on(t.batchId),
    foreignKey({
      name: "purchase_line_purchase_fk",
      columns: [t.purchaseId, t.organizationId],
      foreignColumns: [purchase.id, purchase.organizationId],
    }).onDelete("cascade"),
    foreignKey({
      name: "purchase_line_product_fk",
      columns: [t.productId, t.organizationId],
      foreignColumns: [product.id, product.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "purchase_line_unit_fk",
      columns: [t.unitId, t.organizationId],
      foreignColumns: [unit.id, unit.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "purchase_line_batch_fk",
      columns: [t.batchId, t.productId],
      foreignColumns: [batch.id, batch.productId],
    }).onDelete("restrict"),
    check(
      "purchase_line_quantities",
      sql`${t.lineNo} > 0 and ${t.packQuantity} between 1 and 100000 and ${t.enteredQuantity} > 0 and ${t.quantity} = ${t.enteredQuantity} * ${t.packQuantity} and ${t.quantity} <= 1000000`,
    ),
    check(
      "purchase_line_money",
      sql`${t.unitCost} >= 0 and ${t.lineTotal} = ${t.unitCost} * ${t.enteredQuantity}`,
    ),
    check("purchase_line_expiry", sql`not (${t.noExpiry} and ${t.expiryDate} is not null)`),
    check("purchase_line_lot_present", sql`${t.lotNumber} is null or btrim(${t.lotNumber}) <> ''`),
  ],
);

/* ------------------------------------------------------------------ */
/* Supplier payments (M04.03)                                            */
/* ------------------------------------------------------------------ */

export const paymentMethod = pgEnum("payment_method", [
  "cash",
  "card",
  "bkash",
  "nagad",
  "bank",
  "cheque",
  "other",
  // Not money: the value of a purchase return set against what the purchase owes (D49).
  "return_credit",
  // Not money: a customer's advance balance spent on a sale (D87).
  "advance",
]);

export const openingBalanceSide = pgEnum("opening_balance_side", ["customer_due", "supplier_due"]);

/**
 * D110: what a customer owed, or was owed to a supplier, before Pharmiqo was used. Append-only: a
 * mistake is undone by a reversal row with the opposite amount.
 */
export const openingBalance = pgTable(
  "opening_balance",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    branchId: uuid("branch_id").notNull(),
    contactId: uuid("contact_id").notNull(),
    side: openingBalanceSide("side").notNull(),
    /** OB<year>/NNNN, per business. */
    refNo: varchar("ref_no", { length: 20 }).notNull(),
    /** Poisha; positive for a balance, negative for its reversal. */
    amount: bigint("amount", { mode: "number" }).notNull(),
    /** Calendar date the balance is stated for (Asia/Dhaka). */
    balanceDate: date("balance_date", { mode: "string" }).notNull(),
    note: varchar("note", { length: 300 }),
    reversesId: uuid("reverses_id"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("opening_balance_id_org_uq").on(t.id, t.organizationId),
    uniqueIndex("opening_balance_ref_uq").on(t.organizationId, t.refNo),
    uniqueIndex("opening_balance_reverses_uq")
      .on(t.reversesId)
      .where(sql`${t.reversesId} is not null`),
    index("opening_balance_contact_idx").on(t.contactId, t.side, t.branchId),
    foreignKey({
      name: "opening_balance_branch_fk",
      columns: [t.branchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "opening_balance_contact_fk",
      columns: [t.contactId, t.organizationId],
      foreignColumns: [contact.id, contact.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "opening_balance_reverses_fk",
      columns: [t.reversesId],
      foreignColumns: [t.id],
    }).onDelete("restrict"),
    check(
      "opening_balance_amount_sign",
      sql`${t.amount} <> 0 and (${t.reversesId} is null) = (${t.amount} > 0)`,
    ),
    check("opening_balance_note_present", sql`${t.note} is null or btrim(${t.note}) <> ''`),
  ],
);

/**
 * Money paid to a supplier for one purchase, or for an opening balance (D43, D110). Append-only (trigger in migration 0010): a
 * mistake is corrected by a reversal row with the opposite amount that points at the original.
 */
export const supplierPayment = pgTable(
  "supplier_payment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    branchId: uuid("branch_id").notNull(),
    supplierId: uuid("supplier_id").notNull(),
    /** What was paid: a purchase or an opening balance, exactly one of the two. */
    purchaseId: uuid("purchase_id"),
    openingBalanceId: uuid("opening_balance_id"),
    /** D112: the cash register the money was taken from; null = paid outside the drawer. */
    registerId: uuid("register_id"),
    /** Poisha; positive for a payment, negative for its reversal. */
    amount: bigint("amount", { mode: "number" }).notNull(),
    method: paymentMethod("method").notNull(),
    /** Calendar date the money was paid (Asia/Dhaka). */
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    /** Cheque number, transaction id and the like. */
    reference: varchar("reference", { length: 60 }),
    note: varchar("note", { length: 300 }),
    /** The payment this row reverses. */
    reversesId: uuid("reverses_id"),
    /** Rows made by one "pay supplier" action share this id. */
    groupId: uuid("group_id"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("supplier_payment_purchase_idx").on(t.purchaseId),
    index("supplier_payment_opening_idx").on(t.openingBalanceId),
    index("supplier_payment_register_idx").on(t.registerId, t.method),
    index("supplier_payment_supplier_idx").on(t.organizationId, t.supplierId, t.paidOn),
    uniqueIndex("supplier_payment_reverses_uq")
      .on(t.reversesId)
      .where(sql`${t.reversesId} is not null`),
    foreignKey({
      name: "supplier_payment_branch_fk",
      columns: [t.branchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "supplier_payment_supplier_fk",
      columns: [t.supplierId, t.organizationId],
      foreignColumns: [contact.id, contact.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "supplier_payment_purchase_fk",
      columns: [t.purchaseId, t.organizationId],
      foreignColumns: [purchase.id, purchase.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "supplier_payment_reverses_fk",
      columns: [t.reversesId],
      foreignColumns: [t.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "supplier_payment_opening_fk",
      columns: [t.openingBalanceId, t.organizationId],
      foreignColumns: [openingBalance.id, openingBalance.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "supplier_payment_register_fk",
      columns: [t.registerId, t.organizationId],
      foreignColumns: [cashRegister.id, cashRegister.organizationId],
    }).onDelete("restrict"),
    check(
      "supplier_payment_target",
      sql`(${t.purchaseId} is null) <> (${t.openingBalanceId} is null)`,
    ),
    check(
      "supplier_payment_credit_no_register",
      sql`${t.registerId} is null or ${t.method}::text <> 'return_credit'`,
    ),
    check(
      "supplier_payment_amount_sign",
      sql`${t.amount} <> 0 and (${t.reversesId} is null) = (${t.amount} > 0)`,
    ),
    check("supplier_payment_method_supplier", sql`${t.method}::text <> 'advance'`),
    check(
      "supplier_payment_reference_present",
      sql`${t.reference} is null or btrim(${t.reference}) <> ''`,
    ),
  ],
);

/**
 * Goods of one received purchase sent back to the supplier (D47). Posted at once and never
 * changed (triggers in migration 0011).
 */
export const purchaseReturn = pgTable(
  "purchase_return",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    branchId: uuid("branch_id").notNull(),
    supplierId: uuid("supplier_id").notNull(),
    purchaseId: uuid("purchase_id").notNull(),
    referenceNo: varchar("reference_no", { length: 30 }).notNull(),
    /** Calendar date of the return (Asia/Dhaka). */
    returnDate: date("return_date", { mode: "string" }).notNull(),
    /** Poisha the supplier owes for the returned goods: the sum of the line amounts. */
    total: bigint("total", { mode: "number" }).notNull(),
    note: varchar("note", { length: 500 }),
    createdBy: text("created_by").references(() => user.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("purchase_return_id_org_uq").on(t.id, t.organizationId),
    uniqueIndex("purchase_return_org_reference_uq").on(
      t.organizationId,
      sql`lower(${t.referenceNo})`,
    ),
    index("purchase_return_purchase_idx").on(t.purchaseId),
    index("purchase_return_list_idx").on(t.organizationId, t.branchId, t.returnDate),
    foreignKey({
      name: "purchase_return_branch_fk",
      columns: [t.branchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "purchase_return_supplier_fk",
      columns: [t.supplierId, t.organizationId],
      foreignColumns: [contact.id, contact.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "purchase_return_purchase_fk",
      columns: [t.purchaseId, t.organizationId],
      foreignColumns: [purchase.id, purchase.organizationId],
    }).onDelete("restrict"),
    check("purchase_return_total_nonneg", sql`${t.total} >= 0`),
    check("purchase_return_note_present", sql`${t.note} is null or btrim(${t.note}) <> ''`),
  ],
);

export const purchaseReturnLine = pgTable(
  "purchase_return_line",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    returnId: uuid("return_id").notNull(),
    lineNo: integer("line_no").notNull(),
    purchaseLineId: uuid("purchase_line_id")
      .notNull()
      .references(() => purchaseLine.id, { onDelete: "restrict" }),
    productId: uuid("product_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    /** Stock units sent back. */
    quantity: integer("quantity").notNull(),
    /** Poisha the supplier owes for them (D48). */
    amount: bigint("amount", { mode: "number" }).notNull(),
  },
  (t) => [
    uniqueIndex("purchase_return_line_no_uq").on(t.returnId, t.lineNo),
    uniqueIndex("purchase_return_line_once_uq").on(t.returnId, t.purchaseLineId),
    index("purchase_return_line_purchase_line_idx").on(t.purchaseLineId),
    foreignKey({
      name: "purchase_return_line_return_fk",
      columns: [t.returnId, t.organizationId],
      foreignColumns: [purchaseReturn.id, purchaseReturn.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "purchase_return_line_batch_fk",
      columns: [t.batchId, t.productId],
      foreignColumns: [batch.id, batch.productId],
    }).onDelete("restrict"),
    check("purchase_return_line_quantity_positive", sql`${t.quantity} > 0`),
    check("purchase_return_line_amount_nonneg", sql`${t.amount} >= 0`),
  ],
);

/**
 * What settles a purchase return (D49): a refund received from the supplier, or an adjustment
 * against the parent purchase's due (`method = return_credit`, with the payment row it wrote on
 * the purchase). Append-only, reversed by a linked opposite row, like `supplier_payment`.
 */
export const purchaseReturnSettlement = pgTable(
  "purchase_return_settlement",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    returnId: uuid("return_id").notNull(),
    /** Poisha; positive for a refund or adjustment, negative for its reversal. */
    amount: bigint("amount", { mode: "number" }).notNull(),
    method: paymentMethod("method").notNull(),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    reference: varchar("reference", { length: 60 }),
    note: varchar("note", { length: 300 }),
    reversesId: uuid("reverses_id"),
    /** The row this adjustment (or its reversal) wrote on the parent purchase. */
    supplierPaymentId: uuid("supplier_payment_id").references(() => supplierPayment.id, {
      onDelete: "restrict",
    }),
    createdBy: text("created_by").references(() => user.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("purchase_return_settlement_return_idx").on(t.returnId),
    uniqueIndex("purchase_return_settlement_reverses_uq")
      .on(t.reversesId)
      .where(sql`${t.reversesId} is not null`),
    uniqueIndex("purchase_return_settlement_payment_uq")
      .on(t.supplierPaymentId)
      .where(sql`${t.supplierPaymentId} is not null`),
    foreignKey({
      name: "purchase_return_settlement_return_fk",
      columns: [t.returnId, t.organizationId],
      foreignColumns: [purchaseReturn.id, purchaseReturn.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "purchase_return_settlement_reverses_fk",
      columns: [t.reversesId],
      foreignColumns: [t.id],
    }).onDelete("restrict"),
    check(
      "purchase_return_settlement_amount_sign",
      sql`${t.amount} <> 0 and (${t.reversesId} is null) = (${t.amount} > 0)`,
    ),
    check(
      "purchase_return_settlement_adjustment",
      sql`(${t.method}::text = 'return_credit') = (${t.supplierPaymentId} is not null)`,
    ),
    check(
      "purchase_return_settlement_reference_present",
      sql`${t.reference} is null or btrim(${t.reference}) <> ''`,
    ),
  ],
);

export const auditEvent = pgTable(
  "audit_event",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    organizationId: uuid("organization_id").references(() => organization.id, {
      onDelete: "restrict",
    }),
    branchId: uuid("branch_id").references(() => branch.id, { onDelete: "restrict" }),
    actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "restrict" }),
    action: text("action").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    data: jsonb("data").$type<Record<string, unknown>>(),
    ipAddress: text("ip_address"),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_event_org_created_idx").on(t.organizationId, t.createdAt),
    index("audit_event_entity_idx").on(t.entityType, t.entityId),
  ],
);

/* ------------------------------------------------------------------ */
/* Relations                                                            */
/* ------------------------------------------------------------------ */

export const registerStatus = pgEnum("register_status", ["open", "closed"]);

/**
 * A cash register: one user's shift at one business location (D55). Opening figures never
 * change; closing fills the closing figures once, and a closed row is immutable (D56, enforced
 * by triggers).
 */
export const cashRegister = pgTable(
  "cash_register",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    branchId: uuid("branch_id").notNull(),
    status: registerStatus("status").notNull().default("open"),
    openedBy: text("opened_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
    /** Cash in the drawer at the start, poisha. */
    openingCash: bigint("opening_cash", { mode: "number" }).notNull(),
    openingNote: varchar("opening_note", { length: 300 }),
    closedBy: text("closed_by").references(() => user.id, { onDelete: "restrict" }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    /** Cash the system expected in the drawer at closing, poisha. */
    expectedCash: bigint("expected_cash", { mode: "number" }),
    /** Cash counted at closing, poisha. */
    countedCash: bigint("counted_cash", { mode: "number" }),
    cardSlips: integer("card_slips"),
    cheques: integer("cheques"),
    closingNote: varchar("closing_note", { length: 300 }),
  },
  (t) => [
    uniqueIndex("cash_register_id_org_uq").on(t.id, t.organizationId),
    // D55: at most one open register per user.
    uniqueIndex("cash_register_one_open_uq")
      .on(t.organizationId, t.openedBy)
      .where(sql`${t.status} = 'open'`),
    index("cash_register_branch_idx").on(t.organizationId, t.branchId, t.openedAt),
    foreignKey({
      name: "cash_register_branch_fk",
      columns: [t.branchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    check(
      "cash_register_opening_cash_range",
      sql`${t.openingCash} >= 0 and ${t.openingCash} <= 9999999999`,
    ),
    check(
      "cash_register_closing_complete",
      sql`(${t.status} = 'open' and ${t.closedAt} is null and ${t.closedBy} is null and ${t.expectedCash} is null and ${t.countedCash} is null and ${t.cardSlips} is null and ${t.cheques} is null and ${t.closingNote} is null) or (${t.status} = 'closed' and ${t.closedAt} is not null and ${t.closedBy} is not null and ${t.expectedCash} is not null and ${t.countedCash} is not null and ${t.cardSlips} is not null and ${t.cheques} is not null)`,
    ),
    check(
      "cash_register_closing_range",
      sql`${t.countedCash} is null or (${t.countedCash} >= 0 and ${t.countedCash} <= 9999999999 and ${t.cardSlips} between 0 and 9999 and ${t.cheques} between 0 and 9999 and ${t.closedAt} >= ${t.openedAt})`,
    ),
    check(
      "cash_register_notes_present",
      sql`(${t.openingNote} is null or btrim(${t.openingNote}) <> '') and (${t.closingNote} is null or btrim(${t.closingNote}) <> '')`,
    ),
    // D56: a drawer that holds less than expected is closed with the reason written down.
    check(
      "cash_register_shortage_reason",
      sql`${t.countedCash} is null or ${t.countedCash} >= ${t.expectedCash} or ${t.closingNote} is not null`,
    ),
  ],
);

/* ------------------------------------------------------------------ */
/* Sales (M05.02)                                                        */
/* ------------------------------------------------------------------ */

/**
 * A posted sale (D58). Written once, with its lines, allocations, stock movements and payments,
 * in one transaction; never changed afterwards (triggers in migration 0014). Money is poisha.
 */
export const sale = pgTable(
  "sale",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    branchId: uuid("branch_id").notNull(),
    /** The cashier's open register the sale was posted in. */
    registerId: uuid("register_id").notNull(),
    invoiceNo: varchar("invoice_no", { length: 30 }).notNull(),
    /** Calendar date of the business day (Asia/Dhaka). */
    businessDate: date("business_date", { mode: "string" }).notNull(),
    soldAt: timestamp("sold_at", { withTimezone: true }).notNull().defaultNow(),
    customerId: uuid("customer_id").notNull(),
    soldBy: text("sold_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    /** Sum of the lines after their own discounts. */
    subtotal: bigint("subtotal", { mode: "number" }).notNull(),
    discountType: discountType("discount_type").notNull().default("none"),
    /** Poisha (fixed) or basis points (percent); 0 for none. */
    discountValue: bigint("discount_value", { mode: "number" }).notNull().default(0),
    discountAmount: bigint("discount_amount", { mode: "number" }).notNull().default(0),
    ...chargeColumns(),
    total: bigint("total", { mode: "number" }).notNull(),
    /** Cash handed over by the customer; null when no cash was tendered. */
    cashTendered: bigint("cash_tendered", { mode: "number" }),
    /** Cash given back; the cash payment row is stored net of it. */
    changeGiven: bigint("change_given", { mode: "number" }).notNull().default(0),
    note: varchar("note", { length: 300 }),
    /** D84: for the staff only; never printed. */
    staffNote: varchar("staff_note", { length: 300 }),
    /** D69: the commission agent of the sale and the agent's percentage at that moment. */
    agentId: uuid("agent_id"),
    agentCommissionBp: integer("agent_commission_bp"),
  },
  (t) => [
    uniqueIndex("sale_id_org_uq").on(t.id, t.organizationId),
    uniqueIndex("sale_org_invoice_uq").on(t.organizationId, t.invoiceNo),
    index("sale_branch_date_idx").on(t.organizationId, t.branchId, t.businessDate),
    index("sale_register_idx").on(t.registerId),
    index("sale_customer_idx").on(t.organizationId, t.customerId),
    foreignKey({
      name: "sale_branch_fk",
      columns: [t.branchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "sale_register_fk",
      columns: [t.registerId, t.organizationId],
      foreignColumns: [cashRegister.id, cashRegister.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "sale_customer_fk",
      columns: [t.customerId, t.organizationId],
      foreignColumns: [contact.id, contact.organizationId],
    }).onDelete("restrict"),
    check(
      "sale_totals",
      sql`${t.subtotal} >= 0 and ${t.discountAmount} between 0 and ${t.subtotal} and ${t.total} >= 0 and ${t.total} = ${t.subtotal} - ${t.discountAmount} + ${t.taxAmount} + ${t.shippingAmount} + ${t.roundOff}`,
    ),
    check(
      "sale_charges",
      sql`${t.taxRateBp} between 0 and 10000 and ${t.taxAmount} >= 0 and (${t.taxRateBp} > 0 or ${t.taxAmount} = 0) and ${t.shippingAmount} >= 0 and ${t.roundOff} between -9999 and 9999 and (${t.taxRateId} is null) = (${t.taxName} is null) and (${t.taxRateId} is not null or ${t.taxRateBp} = 0) and (${t.shippingNote} is null or btrim(${t.shippingNote}) <> '')`,
    ),
    foreignKey({
      name: "sale_tax_rate_fk",
      columns: [t.taxRateId, t.organizationId],
      foreignColumns: [taxRate.id, taxRate.organizationId],
    }).onDelete("restrict"),
    check(
      "sale_discount_shape",
      sql`(${t.discountType} = 'none' and ${t.discountValue} = 0 and ${t.discountAmount} = 0) or (${t.discountType} = 'fixed' and ${t.discountValue} = ${t.discountAmount}) or (${t.discountType} = 'percent' and ${t.discountValue} between 0 and 10000)`,
    ),
    check(
      "sale_change",
      sql`${t.changeGiven} >= 0 and (${t.cashTendered} is null and ${t.changeGiven} = 0 or ${t.cashTendered} >= ${t.changeGiven})`,
    ),
    check("sale_note_present", sql`${t.note} is null or btrim(${t.note}) <> ''`),
    check("sale_staff_note_present", sql`${t.staffNote} is null or btrim(${t.staffNote}) <> ''`),
    foreignKey({
      name: "sale_agent_fk",
      columns: [t.agentId, t.organizationId],
      foreignColumns: [commissionAgent.id, commissionAgent.organizationId],
    }).onDelete("restrict"),
    check(
      "sale_agent_snapshot",
      sql`(${t.agentId} is null) = (${t.agentCommissionBp} is null) and (${t.agentCommissionBp} is null or ${t.agentCommissionBp} between 0 and 10000)`,
    ),
  ],
);

/** One product on a sale (D59, D60). Price and pack size are the values at the moment of sale. */
export const saleLine = pgTable(
  "sale_line",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    saleId: uuid("sale_id").notNull(),
    lineNo: integer("line_no").notNull(),
    productId: uuid("product_id").notNull(),
    /** Names as sold, so that a reprint does not change when the product is renamed. */
    productName: varchar("product_name", { length: 150 }).notNull(),
    /** Unit the quantity was entered in: the stock unit or a pack size. */
    unitName: varchar("unit_name", { length: 60 }).notNull(),
    enteredQuantity: integer("entered_quantity").notNull(),
    /** Stock units in one entered unit, as it was at posting. */
    packQuantity: integer("pack_quantity").notNull(),
    /** Stock units sold. */
    quantity: integer("quantity").notNull(),
    /** The product's price per stock unit at posting. */
    listPrice: bigint("list_price", { mode: "number" }).notNull(),
    /** The price per stock unit that was charged. */
    unitPrice: bigint("unit_price", { mode: "number" }).notNull(),
    discountType: discountType("discount_type").notNull().default("none"),
    discountValue: bigint("discount_value", { mode: "number" }).notNull().default(0),
    discountAmount: bigint("discount_amount", { mode: "number" }).notNull().default(0),
    /** quantity × unit price − discount. */
    lineTotal: bigint("line_total", { mode: "number" }).notNull(),
    /** D91: the lot the seller chose for the whole line; null = first-expiry-first-out. */
    chosenBatchId: uuid("chosen_batch_id"),
    /** D91: why that lot was chosen; required with a chosen lot. */
    lotReason: varchar("lot_reason", { length: 200 }),
  },
  (t) => [
    uniqueIndex("sale_line_id_sale_uq").on(t.id, t.saleId),
    uniqueIndex("sale_line_no_uq").on(t.saleId, t.lineNo),
    index("sale_line_product_idx").on(t.organizationId, t.productId),
    foreignKey({
      name: "sale_line_sale_fk",
      columns: [t.saleId, t.organizationId],
      foreignColumns: [sale.id, sale.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "sale_line_product_fk",
      columns: [t.productId, t.organizationId],
      foreignColumns: [product.id, product.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "sale_line_chosen_batch_fk",
      columns: [t.chosenBatchId, t.productId],
      foreignColumns: [batch.id, batch.productId],
    }).onDelete("restrict"),
    check(
      "sale_line_lot_reason",
      sql`(${t.chosenBatchId} is null and ${t.lotReason} is null) or (${t.chosenBatchId} is not null and coalesce(char_length(btrim(${t.lotReason})), 0) >= 3)`,
    ),
    check(
      "sale_line_quantity",
      sql`${t.enteredQuantity} > 0 and ${t.packQuantity} > 0 and ${t.quantity} = ${t.enteredQuantity} * ${t.packQuantity} and ${t.lineNo} > 0`,
    ),
    check(
      "sale_line_totals",
      sql`${t.unitPrice} >= 0 and ${t.listPrice} >= 0 and ${t.discountAmount} between 0 and ${t.quantity} * ${t.unitPrice} and ${t.lineTotal} = ${t.quantity} * ${t.unitPrice} - ${t.discountAmount}`,
    ),
    check(
      "sale_line_discount_shape",
      sql`(${t.discountType} = 'none' and ${t.discountValue} = 0 and ${t.discountAmount} = 0) or (${t.discountType} = 'fixed' and ${t.discountValue} = ${t.discountAmount}) or (${t.discountType} = 'percent' and ${t.discountValue} between 0 and 10000)`,
    ),
  ],
);

/** Which batch the units of a line came out of (D61), with the batch cost at that moment. */
export const saleAllocation = pgTable(
  "sale_allocation",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    saleId: uuid("sale_id").notNull(),
    saleLineId: uuid("sale_line_id").notNull(),
    productId: uuid("product_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    quantity: integer("quantity").notNull(),
    unitCost: bigint("unit_cost", { mode: "number" }).notNull(),
  },
  (t) => [
    uniqueIndex("sale_allocation_line_batch_uq").on(t.saleLineId, t.batchId),
    index("sale_allocation_batch_idx").on(t.batchId),
    foreignKey({
      name: "sale_allocation_line_fk",
      columns: [t.saleLineId, t.saleId],
      foreignColumns: [saleLine.id, saleLine.saleId],
    }).onDelete("restrict"),
    foreignKey({
      name: "sale_allocation_sale_fk",
      columns: [t.saleId, t.organizationId],
      foreignColumns: [sale.id, sale.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "sale_allocation_batch_fk",
      columns: [t.batchId, t.productId],
      foreignColumns: [batch.id, batch.productId],
    }).onDelete("restrict"),
    check("sale_allocation_quantity_positive", sql`${t.quantity} > 0`),
    check("sale_allocation_unit_cost_nonneg", sql`${t.unitCost} >= 0`),
  ],
);

/**
 * D85: money received from a named customer outside a sale (due collection, advance). Taken in the
 * receiver's open register. Append-only (trigger in migration 0017). It pays due sales through
 * `sale_payment` rows that point at it (D86); what it does not pay is advance balance (D90).
 */
export const customerPayment = pgTable(
  "customer_payment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    branchId: uuid("branch_id").notNull(),
    registerId: uuid("register_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    /** CP<year>/NNNN, per business. */
    refNo: varchar("ref_no", { length: 20 }).notNull(),
    method: paymentMethod("method").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    /** Calendar date the money was received (Asia/Dhaka). */
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    reference: varchar("reference", { length: 60 }),
    note: varchar("note", { length: 300 }),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("customer_payment_ref_uq").on(t.organizationId, t.refNo),
    uniqueIndex("customer_payment_id_org_uq").on(t.id, t.organizationId),
    index("customer_payment_customer_idx").on(t.organizationId, t.customerId, t.createdAt),
    index("customer_payment_register_idx").on(t.registerId, t.method),
    foreignKey({
      name: "customer_payment_branch_fk",
      columns: [t.branchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "customer_payment_register_fk",
      columns: [t.registerId, t.organizationId],
      foreignColumns: [cashRegister.id, cashRegister.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "customer_payment_customer_fk",
      columns: [t.customerId, t.organizationId],
      foreignColumns: [contact.id, contact.organizationId],
    }).onDelete("restrict"),
    check("customer_payment_amount_positive", sql`${t.amount} > 0`),
    check(
      "customer_payment_method_money",
      sql`${t.method}::text not in ('return_credit', 'advance')`,
    ),
    check(
      "customer_payment_reference_present",
      sql`${t.reference} is null or btrim(${t.reference}) <> ''`,
    ),
    check("customer_payment_note_present", sql`${t.note} is null or btrim(${t.note}) <> ''`),
  ],
);

/** D110: the part of a customer payment that paid an opening balance; append-only. */
export const customerPaymentOpening = pgTable(
  "customer_payment_opening",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    customerPaymentId: uuid("customer_payment_id").notNull(),
    openingBalanceId: uuid("opening_balance_id").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("customer_payment_opening_payment_idx").on(t.customerPaymentId),
    index("customer_payment_opening_balance_idx").on(t.openingBalanceId),
    foreignKey({
      name: "customer_payment_opening_payment_fk",
      columns: [t.customerPaymentId, t.organizationId],
      foreignColumns: [customerPayment.id, customerPayment.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "customer_payment_opening_balance_fk",
      columns: [t.openingBalanceId, t.organizationId],
      foreignColumns: [openingBalance.id, openingBalance.organizationId],
    }).onDelete("restrict"),
    check("customer_payment_opening_positive", sql`${t.amount} > 0`),
  ],
);

/** D111: advance balance paid back to a customer out of an open register; append-only. */
export const advanceRefund = pgTable(
  "advance_refund",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    branchId: uuid("branch_id").notNull(),
    registerId: uuid("register_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    /** AR<year>/NNNN, per business. */
    refNo: varchar("ref_no", { length: 20 }).notNull(),
    method: paymentMethod("method").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    reference: varchar("reference", { length: 60 }),
    note: varchar("note", { length: 300 }),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("advance_refund_id_org_uq").on(t.id, t.organizationId),
    uniqueIndex("advance_refund_ref_uq").on(t.organizationId, t.refNo),
    index("advance_refund_customer_idx").on(t.customerId, t.createdAt),
    index("advance_refund_register_idx").on(t.registerId, t.method),
    foreignKey({
      name: "advance_refund_branch_fk",
      columns: [t.branchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "advance_refund_register_fk",
      columns: [t.registerId, t.organizationId],
      foreignColumns: [cashRegister.id, cashRegister.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "advance_refund_customer_fk",
      columns: [t.customerId, t.organizationId],
      foreignColumns: [contact.id, contact.organizationId],
    }).onDelete("restrict"),
    check("advance_refund_amount_positive", sql`${t.amount} > 0`),
    check(
      "advance_refund_method_money",
      sql`${t.method}::text not in ('return_credit', 'advance')`,
    ),
    check(
      "advance_refund_texts_present",
      sql`(${t.reference} is null or btrim(${t.reference}) <> '') and (${t.note} is null or btrim(${t.note}) <> '')`,
    ),
  ],
);

/** D111: which customer payments an advance refund gave back; append-only. */
export const advanceRefundSource = pgTable(
  "advance_refund_source",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    advanceRefundId: uuid("advance_refund_id").notNull(),
    customerPaymentId: uuid("customer_payment_id").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
  },
  (t) => [
    index("advance_refund_source_refund_idx").on(t.advanceRefundId),
    index("advance_refund_source_payment_idx").on(t.customerPaymentId),
    foreignKey({
      name: "advance_refund_source_refund_fk",
      columns: [t.advanceRefundId, t.organizationId],
      foreignColumns: [advanceRefund.id, advanceRefund.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "advance_refund_source_payment_fk",
      columns: [t.customerPaymentId, t.organizationId],
      foreignColumns: [customerPayment.id, customerPayment.organizationId],
    }).onDelete("restrict"),
    check("advance_refund_source_positive", sql`${t.amount} > 0`),
  ],
);

/* ------------------------------------------------------------------ */
/* Sale returns and quarantine (M06.01, D94-D98)                       */
/* ------------------------------------------------------------------ */

/** D94: a return of goods from one sale; append-only. */
export const saleReturn = pgTable(
  "sale_return",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    saleId: uuid("sale_id").notNull(),
    /** The sale's location; the returned goods are held there. */
    branchId: uuid("branch_id").notNull(),
    /** The returner's open register: any refund is paid out of it. */
    registerId: uuid("register_id").notNull(),
    refNo: varchar("ref_no", { length: 20 }).notNull(),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    /** D95: what the returned goods are worth at the price paid, poisha. */
    total: bigint("total", { mode: "number" }).notNull(),
    /** D96: the part set against what the sale still owed. */
    creditAmount: bigint("credit_amount", { mode: "number" }).notNull(),
    /** D96: the part paid back in money; null method when nothing was paid back. */
    refundAmount: bigint("refund_amount", { mode: "number" }).notNull(),
    refundMethod: paymentMethod("refund_method"),
    refundReference: varchar("refund_reference", { length: 60 }),
    note: varchar("note", { length: 300 }),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("sale_return_id_org_uq").on(t.id, t.organizationId),
    uniqueIndex("sale_return_ref_uq").on(t.organizationId, t.refNo),
    index("sale_return_sale_idx").on(t.saleId),
    index("sale_return_register_idx").on(t.registerId),
    foreignKey({
      name: "sale_return_sale_fk",
      columns: [t.saleId, t.organizationId],
      foreignColumns: [sale.id, sale.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "sale_return_branch_fk",
      columns: [t.branchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "sale_return_register_fk",
      columns: [t.registerId, t.organizationId],
      foreignColumns: [cashRegister.id, cashRegister.organizationId],
    }).onDelete("restrict"),
    check(
      "sale_return_amounts",
      sql`${t.total} > 0 and ${t.creditAmount} >= 0 and ${t.refundAmount} >= 0 and ${t.creditAmount} + ${t.refundAmount} = ${t.total}`,
    ),
    check(
      "sale_return_refund_method",
      sql`(${t.refundAmount} = 0 and ${t.refundMethod} is null) or (${t.refundAmount} > 0 and ${t.refundMethod} is not null and ${t.refundMethod}::text not in ('return_credit', 'advance'))`,
    ),
    check(
      "sale_return_texts_present",
      sql`(${t.note} is null or btrim(${t.note}) <> '') and (${t.refundReference} is null or btrim(${t.refundReference}) <> '')`,
    ),
  ],
);

/** D94: units returned out of one lot of one sale line. */
export const saleReturnLine = pgTable(
  "sale_return_line",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    saleReturnId: uuid("sale_return_id").notNull(),
    saleId: uuid("sale_id").notNull(),
    saleLineId: uuid("sale_line_id").notNull(),
    productId: uuid("product_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    /** Stock units returned. */
    quantity: integer("quantity").notNull(),
    /** D95: their value, poisha. */
    amount: bigint("amount", { mode: "number" }).notNull(),
  },
  (t) => [
    index("sale_return_line_return_idx").on(t.saleReturnId),
    index("sale_return_line_sale_line_idx").on(t.saleLineId, t.batchId),
    foreignKey({
      name: "sale_return_line_return_fk",
      columns: [t.saleReturnId, t.organizationId],
      foreignColumns: [saleReturn.id, saleReturn.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "sale_return_line_sale_line_fk",
      columns: [t.saleLineId, t.saleId],
      foreignColumns: [saleLine.id, saleLine.saleId],
    }).onDelete("restrict"),
    foreignKey({
      name: "sale_return_line_batch_fk",
      columns: [t.batchId, t.productId],
      foreignColumns: [batch.id, batch.productId],
    }).onDelete("restrict"),
    check("sale_return_line_quantity", sql`${t.quantity} > 0 and ${t.amount} >= 0`),
  ],
);

export const stockHoldType = pgEnum("stock_hold_type", ["sale_return", "release", "write_off"]);

/**
 * D97: stock held in quarantine, per location and lot; append-only (signed quantities). Held units
 * are never sellable and are not in `stock_balance` until released.
 */
export const stockHold = pgTable(
  "stock_hold",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    productId: uuid("product_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    type: stockHoldType("type").notNull(),
    /** Signed stock units: positive into quarantine, negative out of it. */
    quantity: integer("quantity").notNull(),
    saleReturnId: uuid("sale_return_id"),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    note: varchar("note", { length: 300 }),
    actorUserId: text("actor_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("stock_hold_batch_idx").on(t.batchId, t.branchId),
    foreignKey({
      name: "stock_hold_branch_fk",
      columns: [t.branchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "stock_hold_batch_fk",
      columns: [t.batchId, t.productId],
      foreignColumns: [batch.id, batch.productId],
    }).onDelete("restrict"),
    foreignKey({
      name: "stock_hold_return_fk",
      columns: [t.saleReturnId, t.organizationId],
      foreignColumns: [saleReturn.id, saleReturn.organizationId],
    }).onDelete("restrict"),
    check(
      "stock_hold_shape",
      sql`${t.quantity} <> 0 and ((${t.type} = 'sale_return' and ${t.quantity} > 0 and ${t.saleReturnId} is not null) or (${t.type} <> 'sale_return' and ${t.quantity} < 0))`,
    ),
  ],
);

/**
 * Money received for a sale (D63). Append-only (trigger in migration 0014). A cash row is what
 * stayed in the drawer: the amount handed over less the change.
 */
export const salePayment = pgTable(
  "sale_payment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    saleId: uuid("sale_id").notNull(),
    /** The register the money was taken in. */
    registerId: uuid("register_id").notNull(),
    method: paymentMethod("method").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    /** Calendar date the money was received (Asia/Dhaka). */
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    /** Card slip number, transaction id and the like. */
    reference: varchar("reference", { length: 60 }),
    /** D84: the payment note typed on this row. */
    note: varchar("note", { length: 200 }),
    /**
     * D86/D87: the customer payment this row spends (a due collected later, or advance used at the
     * POS). Such rows are not new money in the drawer: the customer payment itself is (D88).
     */
    customerPaymentId: uuid("customer_payment_id"),
    /** D96: the sale return this row sets against the sale's due (method `return_credit`). */
    saleReturnId: uuid("sale_return_id"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("sale_payment_sale_idx").on(t.saleId),
    index("sale_payment_register_idx").on(t.registerId, t.method),
    foreignKey({
      name: "sale_payment_sale_fk",
      columns: [t.saleId, t.organizationId],
      foreignColumns: [sale.id, sale.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "sale_payment_register_fk",
      columns: [t.registerId, t.organizationId],
      foreignColumns: [cashRegister.id, cashRegister.organizationId],
    }).onDelete("restrict"),
    check("sale_payment_amount_positive", sql`${t.amount} > 0`),
    check(
      "sale_payment_method_money",
      sql`(${t.method}::text = 'return_credit') = (${t.saleReturnId} is not null)`,
    ),
    foreignKey({
      name: "sale_payment_sale_return_fk",
      columns: [t.saleReturnId, t.organizationId],
      foreignColumns: [saleReturn.id, saleReturn.organizationId],
    }).onDelete("restrict"),
    check(
      "sale_payment_reference_present",
      sql`${t.reference} is null or btrim(${t.reference}) <> ''`,
    ),
    check("sale_payment_note_present", sql`${t.note} is null or btrim(${t.note}) <> ''`),
    index("sale_payment_customer_payment_idx").on(t.customerPaymentId),
    foreignKey({
      name: "sale_payment_customer_payment_fk",
      columns: [t.customerPaymentId, t.organizationId],
      foreignColumns: [customerPayment.id, customerPayment.organizationId],
    }).onDelete("restrict"),
    check(
      "sale_payment_advance_has_source",
      sql`${t.method}::text <> 'advance' or ${t.customerPaymentId} is not null`,
    ),
  ],
);

/* ------------------------------------------------------------------ */
/* Saved carts: drafts, quotations, suspended sales (M05.06, D79-D81)  */
/* ------------------------------------------------------------------ */

export const saleDraftKind = pgEnum("sale_draft_kind", ["draft", "quotation", "suspended"]);
export const saleDraftStatus = pgEnum("sale_draft_status", ["open", "sold"]);

/** One line of a saved cart, as the POS sends it (validated like a sale line). */
export type SaleDraftLine = {
  productId: string;
  /** A pack size; null = the stock unit. */
  unitId: string | null;
  quantity: number;
  /** Poisha per stock unit when the seller changed the price; null = the product's price. */
  unitPrice: number | null;
  discount: { type: "none" | "fixed" | "percent"; value: number };
  /** As saved (D83): names, pack size, price charged per stock unit, discount and line total. */
  productName: string;
  unitName: string;
  packQuantity: number;
  price: number;
  discountAmount: number;
  lineTotal: number;
};

/**
 * D79: a cart kept without selling it. Takes no stock, money or invoice number. Once sold (D80)
 * the row is frozen by trigger (migration 0016) and points at its sale.
 */
export const saleDraft = pgTable(
  "sale_draft",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    branchId: uuid("branch_id").notNull(),
    kind: saleDraftKind("kind").notNull(),
    /** DR2026/0001, QT2026/0001 or SP2026/0001. */
    refNo: varchar("ref_no", { length: 30 }).notNull(),
    status: saleDraftStatus("status").notNull().default("open"),
    customerId: uuid("customer_id").notNull(),
    agentId: uuid("agent_id"),
    lines: jsonb("lines").$type<SaleDraftLine[]>().notNull(),
    discountType: discountType("discount_type").notNull().default("none"),
    discountValue: bigint("discount_value", { mode: "number" }).notNull().default(0),
    ...chargeColumns(),
    /** Units as entered, added up, and the total when it was last saved (a guide only). */
    items: integer("items").notNull(),
    total: bigint("total", { mode: "number" }).notNull(),
    note: varchar("note", { length: 300 }),
    staffNote: varchar("staff_note", { length: 300 }),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    /** The sale it became (D80). */
    saleId: uuid("sale_id"),
  },
  (t) => [
    uniqueIndex("sale_draft_org_ref_uq").on(t.organizationId, t.refNo),
    uniqueIndex("sale_draft_sale_uq").on(t.saleId),
    index("sale_draft_branch_kind_idx").on(t.organizationId, t.branchId, t.kind, t.createdAt),
    index("sale_draft_creator_idx").on(t.createdBy, t.kind, t.status),
    foreignKey({
      name: "sale_draft_branch_fk",
      columns: [t.branchId, t.organizationId],
      foreignColumns: [branch.id, branch.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "sale_draft_customer_fk",
      columns: [t.customerId, t.organizationId],
      foreignColumns: [contact.id, contact.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "sale_draft_agent_fk",
      columns: [t.agentId, t.organizationId],
      foreignColumns: [commissionAgent.id, commissionAgent.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "sale_draft_sale_fk",
      columns: [t.saleId, t.organizationId],
      foreignColumns: [sale.id, sale.organizationId],
    }).onDelete("restrict"),
    check("sale_draft_sold", sql`(${t.status} = 'sold') = (${t.saleId} is not null)`),
    check(
      "sale_draft_lines",
      sql`jsonb_typeof(${t.lines}) = 'array' and jsonb_array_length(${t.lines}) between 1 and 100`,
    ),
    check(
      "sale_draft_charges",
      sql`${t.taxRateBp} between 0 and 10000 and ${t.taxAmount} >= 0 and (${t.taxRateBp} > 0 or ${t.taxAmount} = 0) and ${t.shippingAmount} >= 0 and ${t.roundOff} between -9999 and 9999 and (${t.taxRateId} is null) = (${t.taxName} is null) and (${t.taxRateId} is not null or ${t.taxRateBp} = 0) and (${t.shippingNote} is null or btrim(${t.shippingNote}) <> '')`,
    ),
    foreignKey({
      name: "sale_draft_tax_rate_fk",
      columns: [t.taxRateId, t.organizationId],
      foreignColumns: [taxRate.id, taxRate.organizationId],
    }).onDelete("restrict"),
    check("sale_draft_figures", sql`${t.items} > 0 and ${t.total} >= 0`),
    check(
      "sale_draft_discount_shape",
      sql`(${t.discountType} = 'none' and ${t.discountValue} = 0) or (${t.discountType} = 'fixed' and ${t.discountValue} > 0) or (${t.discountType} = 'percent' and ${t.discountValue} between 1 and 10000)`,
    ),
    check("sale_draft_note_present", sql`${t.note} is null or btrim(${t.note}) <> ''`),
    check(
      "sale_draft_staff_note_present",
      sql`${t.staffNote} is null or btrim(${t.staffNote}) <> ''`,
    ),
  ],
);

export const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
  memberships: many(membership),
}));
export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, { fields: [session.userId], references: [user.id] }),
}));
export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, { fields: [account.userId], references: [user.id] }),
}));
export const organizationRelations = relations(organization, ({ many }) => ({
  branches: many(branch),
  roles: many(role),
  memberships: many(membership),
}));
export const branchRelations = relations(branch, ({ one }) => ({
  organization: one(organization, {
    fields: [branch.organizationId],
    references: [organization.id],
  }),
}));
export const roleRelations = relations(role, ({ one, many }) => ({
  organization: one(organization, { fields: [role.organizationId], references: [organization.id] }),
  permissions: many(rolePermission),
}));
export const rolePermissionRelations = relations(rolePermission, ({ one }) => ({
  role: one(role, { fields: [rolePermission.roleId], references: [role.id] }),
}));
export const membershipRelations = relations(membership, ({ one, many }) => ({
  user: one(user, { fields: [membership.userId], references: [user.id] }),
  role: one(role, { fields: [membership.roleId], references: [role.id] }),
  organization: one(organization, {
    fields: [membership.organizationId],
    references: [organization.id],
  }),
  branches: many(membershipBranch),
}));
export const membershipBranchRelations = relations(membershipBranch, ({ one }) => ({
  membership: one(membership, {
    fields: [membershipBranch.membershipId],
    references: [membership.id],
  }),
  branch: one(branch, { fields: [membershipBranch.branchId], references: [branch.id] }),
}));
