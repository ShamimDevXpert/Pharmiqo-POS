# Pharmiqo API v1

Base path `/api/v1`. JSON only. Shared by the web app and the Android client (M11).

## Conventions

- **Auth:** Better Auth session cookie (`pharmiqo.session_token`) for the web. Bearer tokens for Android are added in M11.
- **CSRF:** a cookie-authenticated `POST/PUT/PATCH/DELETE` must send an `Origin` header equal to the app origin, otherwise `403 CSRF`.
- **Authorization:** decided on the server on every request from the session → active membership → role permissions → granted active branches. Client-supplied branch or organization ids are never trusted.
- **Errors:** `{"error": {"code": "...", "message": "...", "details"?: [...]}}` with `Cache-Control: no-store`.

| Status | code               | When                                                                                   |
| ------ | ------------------ | -------------------------------------------------------------------------------------- |
| 400    | `BAD_JSON`         | body is not valid JSON                                                                 |
| 401    | `UNAUTHENTICATED`  | no session, expired or revoked, or membership disabled                                 |
| 403    | `FORBIDDEN`        | missing permission                                                                     |
| 403    | `BRANCH_FORBIDDEN` | branch not granted, closed, another organization's, or unknown (same response for all) |
| 403    | `CSRF`             | cross-site cookie request                                                              |
| 422    | `VALIDATION`       | `details: [{path, message}]`                                                           |
| 500    | `INTERNAL`         | unexpected; details are logged server-side only                                        |

## Endpoints

### `GET /api/v1/health`

Public. `200 {"status":"ok","db":"ok"}` or `503 {"status":"degraded","db":"unreachable"}`.

### `GET /api/v1/me`

Any signed-in staff.

```json
{
  "user": { "id": "…", "name": "Rina", "email": "rina@example.test", "username": "rina" },
  "organization": { "id": "uuid", "name": "Nirvana Demo Pharmacy", "nameBn": "…" },
  "role": { "id": "uuid", "name": "Cashier" },
  "permissions": ["dashboard.view"],
  "branches": [{ "id": "uuid", "code": "MAIN", "name": "Main Branch", "nameBn": "…" }],
  "currentBranch": { "id": "uuid", "code": "MAIN", "name": "Main Branch", "nameBn": "…" }
}
```

### `PUT /api/v1/me/branch`

Any signed-in staff. Body `{"branchId": "uuid"}`. Sets the `pharmiqo.branch` cookie (HttpOnly, 12 h) and writes audit event `session.branch_switched`. `200 {"currentBranch": {...}}`; `403 BRANCH_FORBIDDEN`; `422 VALIDATION`.

### Auth (Better Auth, `/api/auth/*`)

`POST /sign-in/username` `{username, password}` · `POST /sign-in/email` `{email, password}` · `POST /sign-out` · `GET /get-session`. Sign-up is disabled. Sign-in is limited to `AUTH_SIGNIN_RATE_MAX` (default 10) attempts per IP per minute → `429`. A disabled staff member gets `403 {"code":"ACCOUNT_DISABLED"}`.

## Users (M02.01)

All bodies and errors use the uniform shape. Writes need `users.manage`; reads need `users.view`. Every query is scoped to the caller's organization; another organization's id is `404`.

| Method | Path                       | Notes                                                                                                                                                                            |
| ------ | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/users`            | `q`, `page`, `pageSize` (10/25/50/100), `sort` (username/name/role/email/status), `dir`, `status` (all/active/disabled) → `{items,total,page,pageSize}`                          |
| POST   | `/api/v1/users`            | Create (S23 fields). `201 {id, username}`. `409 EMAIL_TAKEN/USERNAME_TAKEN`, `403 ROLE_ESCALATION/BRANCH_ESCALATION`, `422`                                                      |
| GET    | `/api/v1/users/:id`        | Detail incl. `updatedAt` (concurrency token), `hasPassword`                                                                                                                      |
| PATCH  | `/api/v1/users/:id`        | Full form + `expectedUpdatedAt`. Blank password keeps it; a new one ends the user's sessions. `409 STALE/LAST_OWNER`, `403 SELF_CHANGE/OWNER_PROTECTED`, `422 PASSWORD_REQUIRED` |
| PUT    | `/api/v1/users/:id/status` | `{active, expectedUpdatedAt}`. Disable ends all sessions at once                                                                                                                 |
| GET    | `/api/v1/users/export`     | CSV (UTF-8 BOM, formula cells neutralised), same filters as the list, all pages                                                                                                  |
| GET    | `/api/v1/users/options`    | Roles and locations the caller may assign                                                                                                                                        |

Percent fields are strings `"0"`–`"100"` with up to 2 decimals and are stored as basis points.

## Roles (M02.02)

All need `roles.manage`. `GET /api/v1/roles` (`q`, `page`, `pageSize`, `dir`) → `{items:[{id,name,isSystem,userCount,manageable}], total, page, pageSize, catalog}`. `POST /api/v1/roles` `{name, permissions[]}` → `201 {id}`. `GET /api/v1/roles/:id`. `PATCH /api/v1/roles/:id` `{name, permissions[], expectedUpdatedAt}`. `DELETE /api/v1/roles/:id` → `204`. Errors: `409 ROLE_NAME_TAKEN | ROLE_IN_USE | STALE`, `403 SYSTEM_ROLE | OWN_ROLE | ROLE_ESCALATION`, `422 VALIDATION`.

## Sales commission agents (M02.03)

`GET /api/v1/agents` (`agents.view`; `q`, `page`, `pageSize`, `sort` name/email/address/commission, `dir`). `POST /api/v1/agents` (`agents.manage`) `{prefix?, firstName, lastName?, email?, mobile?, address?, commissionPercent}` → `201`. `GET|PATCH|DELETE /api/v1/agents/:id` (PATCH needs `expectedUpdatedAt`; `409 STALE`). `GET /api/v1/agents/export?format=csv|xlsx`. `GET /api/v1/users/export` also accepts `format=xlsx`.

## Contacts and customer groups (M02.04)

Contact permissions depend on the contact's type: `suppliers.view|manage` for suppliers, `customers.view|manage` for customers, and both manage permissions for a contact of type `both`. A contact the caller may not view is `404`.

| Method | Path                          | Notes                                                                                                                                                                                                          |
| ------ | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/contacts`            | `side` (supplier/customer, required), `q`, `status` (all/active/inactive), `group` (uuid or `none`, customers), `page`, `pageSize`, `sort` (code/name/business/email/added/creditLimit), `dir`                 |
| POST   | `/api/v1/contacts`            | `{type, kind, code?, prefix?, firstName?, middleName?, lastName?, businessName?, mobile, alternateNumber?, email?, taxNumber?, address?, payTermValue?, payTermUnit?, creditLimit?, customerGroupId?}` → `201` |
| GET    | `/api/v1/contacts/:id`        | Detail incl. `updatedAt` (concurrency token), `creditLimit` in poisha                                                                                                                                          |
| PATCH  | `/api/v1/contacts/:id`        | Full form + `expectedUpdatedAt`. `409 STALE / CONTACT_ID_TAKEN / SYSTEM_CONTACT`                                                                                                                               |
| PUT    | `/api/v1/contacts/:id/status` | `{active, expectedUpdatedAt}`                                                                                                                                                                                  |
| DELETE | `/api/v1/contacts/:id`        | `204`; `409 CONTACT_IN_USE / SYSTEM_CONTACT`                                                                                                                                                                   |
| GET    | `/api/v1/contacts/export`     | `side`, `format=csv                                                                                                                                                                                            | xlsx`, same filters and sort as the list, all pages |

Form values are strings: `creditLimit` in taka with up to 2 decimals (`""` = no limit), `payTermValue` a whole number 1–3650 with `payTermUnit` `days|months`.

Customer groups all need `customer_groups.manage`: `GET /api/v1/customer-groups` (`q`, `page`, `pageSize`, `sort` name/discount, `dir`), `POST` `{name, discountPercent}` → `201`, `GET|PATCH|DELETE /api/v1/customer-groups/:id` (PATCH needs `expectedUpdatedAt`), `GET /api/v1/customer-groups/export?format=csv|xlsx`. Errors: `409 GROUP_NAME_TAKEN | GROUP_IN_USE | STALE`.

## Units (M03.01)

All need `catalog.manage`. `GET /api/v1/units` (`q`, `page`, `pageSize`, `sort` name/shortName, `dir`). `POST /api/v1/units` `{name, shortName, allowDecimal, baseUnitId?, baseMultiplier?}` → `201`; a multiple needs both `baseUnitId` (a plain unit) and `baseMultiplier` (2–100000). `GET|PATCH|DELETE /api/v1/units/:id` (PATCH needs `expectedUpdatedAt`). `GET /api/v1/units/export?format=csv|xlsx`. Errors: `409 UNIT_NAME_TAKEN | UNIT_IN_USE | STALE`, `422 VALIDATION`.

## Categories and brands (M03.02)

All need `catalog.manage`. `GET /api/v1/categories` (`q`, `page`, `pageSize`, `sort` name/code, `dir`). `POST /api/v1/categories` `{name, code?, description?}` → `201`. `GET|PATCH|DELETE /api/v1/categories/:id` (PATCH needs `expectedUpdatedAt`). `GET /api/v1/categories/export?format=csv|xlsx`. Errors: `409 CATEGORY_NAME_TAKEN | CATEGORY_CODE_TAKEN | CATEGORY_IN_USE | STALE`, `422 VALIDATION`.

`/api/v1/brands` has the same shape with `{name, description?}` (`sort` name) and errors `409 BRAND_NAME_TAKEN | BRAND_IN_USE | STALE`.

## Products (M03.03)

Reading needs `products.view` or `catalog.manage`; writing needs `catalog.manage`. `purchasePrice` is `null` and `costVisible` is `false` unless the caller has `catalog.manage`.

`GET /api/v1/products` (`q` matches name, generic name, strength, SKU and extra barcodes; `status` all/active/inactive; `page`, `pageSize`, `sort` name/sku/category/brand/sellingPrice/purchasePrice/added, `dir`). `POST /api/v1/products` → `201` with `{name, genericName?, strength?, sku?, barcodeType, unitId, categoryId?, brandId?, alertQuantity?, purchasePrice?, sellingPrice, rackLocation?, description?, packs: [{unitId, quantity}], barcodes: [code]}`; amounts are strings in taka with at most 2 decimals and are returned as integer poisha per stock unit. `GET|PATCH|DELETE /api/v1/products/:id` (PATCH needs `expectedUpdatedAt`; a blank `sku` keeps the current one). `PUT /api/v1/products/:id/status` `{active, expectedUpdatedAt}`. `GET /api/v1/products/export?format=csv|xlsx`. Errors: `409 PRODUCT_CODE_TAKEN | PRODUCT_IN_USE | STALE`, `422 VALIDATION` (paths such as `packs.0.quantity`, `barcodes.2`).

### Filters and Update Price (M03.04)

`GET /api/v1/products` and its export also take `category` and `brand` (an id or `none`) and `unit` (a stock unit id). `PUT /api/v1/products/prices` (`catalog.manage`) `{items: [{id, expectedUpdatedAt, purchasePrice?, sellingPrice}]}` with 1–100 distinct products → `{updated}`; all-or-nothing. Errors: `422 VALIDATION` (`items.2.sellingPrice`), `409 STALE` with `details` naming each stale or missing row (`items.1`).

### Product search and labels (M03.05)

`GET /api/v1/products/search?q=&limit=` (`products.view` or `catalog.manage`; `q` 1–100 characters, `limit` 1–20, default 10) → `{items: [{id, name, genericName, strength, sku, barcodeType, unitShortName, sellingPrice, exact}]}`. Active products of the caller's organization only; every word of `q` must appear in the name, generic name, strength, SKU or a barcode. A product whose SKU or barcode equals `q` (any case) comes first with `exact: true`. The purchase price is never returned. Errors: `422 VALIDATION`.

Print Labels has no write API: `/products/labels` builds a request in the URL (`items=<id>:<n>,…`, `layout`, `show`, `start`) and `/products/labels/preview` renders it. Since M04.06 an item can name a batch (`items=<id>:<n>:<batchId>`, one row per product and batch) and `show` also takes `expiry` and `lot`; a batch that is not the product's own is ignored. Limits: 500 labels per row, 1000 labels and 50 rows per print.

## Stock (M04.01)

Quantities are whole stock units. Every posting endpoint needs an `Idempotency-Key` header (16–64 letters, digits, `-` or `_`): the first request answers `201`, a retry with the same key and body answers `200` with the same result and posts nothing, the same key with another body answers `409 IDEMPOTENCY_KEY_REUSED`.

- `GET /api/v1/products/{id}/stock` (`stock.view`) → `{productId, unitShortName, costVisible, total, branches: [{id, name, quantity}], batches: [{id, branchId, branchName, lotNumber, expiryDate, expiry, quantity, unitCost, source, receivedOn, reversible}]}`. Only the branches the caller works in; batches with stock, first to expire first; `expiry` is `none`, `expired`, `soon` (within 90 days) or `ok`; `unitCost` is null without `catalog.manage`.
- `POST /api/v1/products/{id}/opening-stock` (`stock.opening`) `{branchId, lines: [{quantity, unitCost, lotNumber?, expiryDate}]}` with 1–20 lines; `expiryDate` is `YYYY-MM-DD` or `null` for goods that do not expire (leaving it out is an error) → `{productId, branchId, batches: [{id, quantity}]}`. Errors: `422 VALIDATION` (`lines.1.quantity`, `branchId`), `404`, `409 PRODUCT_INACTIVE`.
- `POST /api/v1/stock/batches/{id}/reverse` (`stock.opening`) → `204`. Only opening stock that nothing else has touched; otherwise `409 STOCK_ALREADY_USED`.
- `GET /api/v1/products` items carry `stock`: quantity at the caller's selected branch, or `null` without `stock.view`.
- `PATCH /api/v1/products/{id}` answers `409 PRODUCT_HAS_STOCK` when the stock unit would change after stock has moved.

## Purchases (M04.02)

Money is poisha in answers; requests carry amounts as typed ("12.50"). The server computes every total; figures sent by a client are ignored. A user sees the purchases of the branches they work in.

- `GET /api/v1/purchases` (`purchases.view`) `?q&branch&supplier&status=all|ordered|received&from&to&sort=date|reference|location|supplier|status|total|added&dir&page&pageSize` → `{items, total, grandTotal, page, pageSize}`. `from`/`to` accept `DD-MM-YYYY` or `YYYY-MM-DD`; `grandTotal` covers every match, all pages.
- `POST /api/v1/purchases` (`purchases.manage`, `Idempotency-Key`) `{branchId, supplierId, referenceNo?, purchaseDate, status: ordered|received, payTermValue?, payTermUnit?, discount: {type: none|fixed|percent, value}, note?, lines: [{productId, unitId, quantity, unitCost, lotNumber?, expiryDate?, noExpiry?}]}` with 1–100 lines → `201 {id, referenceNo, status}` (`200` on a replay). `unitId` is the product's stock unit or one of its pack sizes; `unitCost` is per that unit, 0 for free goods. With `status: received` every line needs `expiryDate` or `noExpiry: true`, and the stock is posted in the same transaction. Errors: `422 VALIDATION` (`supplierId`, `lines.2.unitId`, `discount.value`, …), `409 REFERENCE_TAKEN`, `409 IDEMPOTENCY_KEY_REUSED`.
- `GET /api/v1/purchases/{id}` (`purchases.view`) → the purchase with its lines (`packQuantity`, `enteredQuantity`, `quantity` in stock units, `batchId` once received).
- `PATCH /api/v1/purchases/{id}` (`purchases.manage`): the POST body plus `expectedUpdatedAt`; only while Ordered; an empty `referenceNo` keeps the current one; `status: received` saves and receives. Errors: `409 PURCHASE_RECEIVED`, `409 STALE`.
- `POST /api/v1/purchases/{id}/receive` (`purchases.manage`) `{expectedUpdatedAt}` → the received purchase. Errors: `409 ALREADY_RECEIVED`, `EXPIRY_MISSING`, `PRODUCT_INACTIVE`, `PURCHASE_UNITS_CHANGED`, `STALE`.
- `DELETE /api/v1/purchases/{id}` (`purchases.manage`) → `204`; only while Ordered.
- `GET /api/v1/purchases/export?format=csv|xlsx` (`purchases.view`): the list's filters and sort, all pages.
- `GET /api/v1/purchases/products?q&limit` (`purchases.manage`) → `{items: [{id, name, genericName, strength, sku, purchasePrice, units: [{id, name, shortName, quantity}], exact}]}`: active products for the form's picker; the stock unit comes first.

### Supplier payments (M04.03)

Every purchase in a list or on its own carries `paid`, `due`, `dueDate` (purchase date + pay term, or null) and `paymentStatus: none|paid|due|partial|overdue|partial_overdue` (`none` until it is received). The list also takes `payment=all|unpaid|paid|due|partial|overdue|partial_overdue` and `sort=due`, and answers `paidTotal` and `dueTotal` next to `grandTotal`. `POST`/`PATCH /api/v1/purchases` accept `payment: {amount, method}` with `status: received` (needs `purchases.pay`; at most the grand total; dated with the purchase; error path `payment.amount`).

- `GET /api/v1/purchases/{id}/payments` (`purchases.view`) → `{purchaseId, total, paid, due, dueDate, paymentStatus, payments: [{id, amount, method, paidOn, reference, note, reversesId, reversed, addedBy, createdAt}]}`; a reversal has a negative `amount` and `reversesId`.
- `POST /api/v1/purchases/{id}/payments` (`purchases.pay`, `Idempotency-Key`) `{amount, method: cash|card|bkash|nagad|bank|cheque|other, paidOn, reference?, note?}` → `201 {id, purchaseId, amount, due}` (`200` on a replay). Errors: `422 VALIDATION` (`amount` above the due, `paidOn` in the future, …), `409 PURCHASE_NOT_RECEIVED`, `409 IDEMPOTENCY_KEY_REUSED`.
- `POST /api/v1/supplier-payments/{id}/reverse` (`purchases.pay`) `{reason}` (3–300 characters) → `201 {id, purchaseId, amount, due}`. Errors: `409 ALREADY_REVERSED`, `409 NOT_REVERSIBLE` (a reversal).
- `GET /api/v1/contacts/{id}/supplier-payments` (`purchases.view`) → `{supplierId, due, purchases: [{id, referenceNo, purchaseDate, total, paid, due, dueDate, paymentStatus}]}`: unpaid received purchases at the caller's branches, oldest first.
- `POST /api/v1/contacts/{id}/supplier-payments` (`purchases.pay`, `Idempotency-Key`): the payment body → `201 {supplierId, groupId, amount, allocations: [{purchaseId, referenceNo, amount}], due}`; the amount is spread over those purchases, oldest first, one payment row each. `422` when it is more than the due.

### Purchase returns (M04.04)

A supplier payment's `method` can also be `return_credit` (a return set against the purchase); it cannot be chosen when paying and is reversed only from its return (`409 RETURN_CREDIT` otherwise).

- `GET /api/v1/purchases/{id}/returnable` (`purchases.view`) → `{purchaseId, referenceNo, purchaseDate, branchId, branchName, supplierId, supplierName, lines: [{purchaseLineId, lineNo, productId, productName, sku, unitShortName, lotNumber, expiryDate, quantity, returned, inStock, returnable, net, batchId, batchUnitCost}]}`. `409 PURCHASE_NOT_RECEIVED` for an ordered purchase.
- `POST /api/v1/purchase-returns` (`purchases.return`, `Idempotency-Key`) `{purchaseId, returnDate, note?, lines: [{purchaseLineId, quantity}]}` → `201 {id, referenceNo, total}` (`200` on a replay). Errors: `422 VALIDATION` (`purchaseId`, `returnDate`, `lines.N.purchaseLineId`, `lines.N.quantity`), `409 PURCHASE_NOT_RECEIVED`, `409 IDEMPOTENCY_KEY_REUSED`.
- `GET /api/v1/purchase-returns` (`purchases.view`): `q, branch, supplier, purchase, payment=all|unpaid|due|partial|paid, from, to, page, pageSize, sort=date|reference|parent|location|supplier|total|due|added, dir` → `{items: [{id, referenceNo, returnDate, purchaseId, purchaseReferenceNo, branchId, branchName, supplierId, supplierName, total, settled, due, paymentStatus: paid|partial|due, addedBy, createdAt}], total, grandTotal, dueTotal, page, pageSize}`.
- `GET /api/v1/purchase-returns/export?format=csv|xlsx` (`purchases.view`): the list's filters and sort, all pages.
- `GET /api/v1/purchase-returns/{id}` (`purchases.view`) → the row plus `supplierCode, supplierMobile, supplierAddress, note, purchaseDue, lines: [{id, lineNo, productId, productName, sku, unitShortName, lotNumber, expiryDate, quantity, amount}], settlements: [{id, amount, method, paidOn, reference, note, reversesId, reversed, addedBy, createdAt}]`.
- `POST /api/v1/purchase-returns/{id}/settlements` (`purchases.pay`, `Idempotency-Key`) `{kind: refund|adjustment, amount, method (refund only), paidOn, reference?, note?}` → `201 {id, returnId, amount, due}`. `422` when the amount is above what the return is due, or (adjustment) above what the purchase owes.
- `POST /api/v1/purchase-return-settlements/{id}/reverse` (`purchases.pay`) `{reason}` → `201 {id, returnId, amount, due}`; an adjustment is undone on the purchase in the same step. Errors: `409 ALREADY_REVERSED`, `409 NOT_REVERSIBLE`.

### Stock views (M04.05)

Read-only; all need `stock.view`. Rows cover only the locations the caller works in. `value` and `valueTotal` are `null` without `catalog.manage`.

- `GET /api/v1/stock/report`: `q, branch, category (id or none), brand (id or none), unit, view=all|in|alert|out, page, pageSize, sort=name|sku|location|category|brand|quantity|expiry|value, dir` → `{items: [{productId, productName, sku, branchId, branchName, categoryName, brandName, unitShortName, quantity, alertQuantity, status: in|low|out, nextExpiry, expiry, value}], total, valueTotal, costVisible, page, pageSize}`. `sort=value` without cost access sorts by name.
- `GET /api/v1/stock/report/export?format=csv|xlsx`: the report's filters and sort, all pages; the Stock Value column only with cost access.
- `GET /api/v1/stock/expiry`: `q, branch, category, brand, unit, view=all|attention|expired|d30|d60|d90|none, page, pageSize, sort=expiry|name|sku|location|quantity|lot, dir` → `{items: [{productId, productName, sku, branchName, unitShortName, quantity, lotNumber, expiryDate, expiry, daysLeft}], total, page, pageSize}`. `attention` = expired or expiring within 90 days.
- `GET /api/v1/stock/expiry/export?format=csv|xlsx`: the same filters and sort, all pages.

## Cash registers (M05.01)

A register is one user's shift at one business location (D55). Amounts are poisha in answers and taka text in requests.

- `GET /api/v1/registers` (`pos.sell`: own registers; `registers.manage`: every register at the caller's locations): `branch, user, status=all|open|closed, from, to (YYYY-MM-DD, day opened in Asia/Dhaka), page, pageSize, sort=opened|closed|location|user|opening|expected|counted|difference, dir` → `{items: [Register], total, page, pageSize, all}`.
- `POST /api/v1/registers` (`pos.sell`) `{branchId, openingCash, note?}` → `201 Register`. Errors: `409 REGISTER_OPEN` when the caller already has an open register, `422` for a location that is not the caller's or an amount outside 0 to 99,999,999.99.
- `GET /api/v1/registers/current` (`pos.sell`) → `{register: Register | null}`.
- `GET /api/v1/registers/{id}` → `Register`; `404` for a register the caller may not see.
- `POST /api/v1/registers/{id}/close` (own register with `pos.sell`, or `registers.manage` at the register's location) `{countedCash, cardSlips, cheques, note?}` → `200 Register`. Errors: `409 REGISTER_CLOSED`, `403`, `422` (also when the count is below the expected cash and `note` is empty: the shortage needs a reason).

`Register`: `{id, status: open|closed, branchId, branchName, openedById, openedByName, openedAt, openingCash, openingNote, cashSales, expectedCash, closedByName, closedAt, countedCash, difference, cardSlips, cheques, closingNote, mine}`. `expectedCash` is what the drawer should hold now (open) or held at closing (closed); `difference` = counted − expected, `null` while open.
`cashSales` is the cash kept from the shift's sales (after change); `expectedCash` = `openingCash` + `cashSales` (D64).

## Sales (M05.02)

A sale is posted in the caller's own open register (D58). Amounts are poisha in answers and taka text in requests; percentages are per cent text (`"10"`, `"2.5"`).

- `POST /api/v1/sales` (`pos.sell`, header `Idempotency-Key` 16 to 64 characters) `{customerId?, agentId?, expectedTotal?, lines: [{productId, unitId?, quantity, unitPrice?, discount?: {type: none|fixed|percent, value}}], discount?, payments?: [{method: cash|card|bkash|nagad|bank|cheque|other, amount, reference?}], note?}` → `201 {id, invoiceNo, total, paid, due, change}`; the same key and request again → `200` with the first answer and nothing posted. The server takes prices from the products, recalculates every total and chooses the lots first-expiry-first-out (D61). At most 100 lines and 6 payments.
  - `409 REGISTER_REQUIRED` no open register; `403 BRANCH_ACCESS` the caller no longer works at the register's location.
  - `409 INSUFFICIENT_STOCK` with `details: [{path: "lines.N.quantity", message: "Only 50 Tablet of X can be sold (8 more are expired)"}]`; nothing is posted.
  - `403 PRICE_OVERRIDE` another price without `sales.price`; `403 DISCOUNT_NOT_ALLOWED` without `sales.discount`; `403 DISCOUNT_LIMIT` above the caller's personal maximum (D60). A percentage on the invoice up to the customer's group discount needs neither (D70).
  - `409 TOTAL_CHANGED` with `details: {total, expectedTotal}` when `expectedTotal` (taka text, what the seller was shown) is given and is not the server's total (D72); nothing is posted.
  - `409 CREDIT_LIMIT` with `details: {creditLimit, due, wanted}`.
  - `409 IDEMPOTENCY_KEY_REUSED` the key was used for another request; `422` without a key or with one outside 16 to 64 characters.
  - `422` with `details` per field: unknown or inactive product, a unit the product is not sold in, a customer that is not an active customer of the business, payments above the total, cash entered twice, an unpaid part for the Walk-in Customer.
- `GET /api/v1/sales` (`pos.sell`: own sales; `sales.view`: every sale at the caller's locations): `q, branch, customer, payment=all|paid|partial|due, seller (user id), agent, from, to (DD-MM-YYYY or ISO business dates), page, pageSize=10|25|50|100, sort=date|invoice|customer|location|total|paid|due|items|seller, dir` → `{items: [{id, invoiceNo, businessDate, soldAt, branchName, customerName, customerMobile, paymentStatus, methods, total, paid, due, items, soldByName, agentName, note}], total, grandTotal, paidTotal, dueTotal, page, pageSize}` (D77). `GET /api/v1/sales/export?format=csv|xlsx` takes the same filters and returns every match.
- `GET /api/v1/sales/{id}` (`pos.sell`: own sales; `sales.view`: every sale at the caller's locations; otherwise `404`) → `Sale`.

`Sale`: `{id, invoiceNo, businessDate, soldAt, organizationName, organizationNameBn, branchId, branchName, branchNameBn, branchAddress, branchPhone, registerId, customerId, customerName, customerCode, customerMobile, agentName, agentCommissionBp, soldByName, gross, lineDiscounts, subtotal, discountType, discountValue, discountAmount, total, cashTendered, change, paid, due, note, lines: [{id, lineNo, productId, productName, unitName, enteredQuantity, packQuantity, quantity, listPrice, unitPrice, discountType, discountValue, discountAmount, lineTotal, lots: [{batchId, lotNumber, expiryDate, quantity}]}], payments: [{id, method, amount, paidOn, reference}]}`. The cash payment is what was kept; `cashTendered` and `change` say what was handed over and given back. `unitPrice` and `listPrice` are per stock unit; a pack line's price is `unitPrice × packQuantity`. The business and branch names, address and phone are read when the sale is opened (they head the receipt, D73).

Receipt page (not an API): `/sales/{id}/receipt?paper=80mm|a4` (any other value is 80 mm; `autoprint=1` opens the print dialog once loaded). Same access as `GET /api/v1/sales/{id}`. It is the only page that may be framed, and only by the site itself (`X-Frame-Options: SAMEORIGIN`, `frame-ancestors 'self'`); every other page sends `DENY` (D76).

`unitId` may be the product's own stock unit or one of its pack sizes. `agentId` names a commission agent of the business; the sale keeps the agent's percentage of that moment (D69). `422 agentId` for an agent that is not the business's.

## POS lookups (M05.03)

For the counter screen; both need `pos.sell`. Neither returns a cost.

- `GET /api/v1/pos/products?q=&category=&brand=&limit=` (limit 1 to 60, default 24) → `{items: [{id, name, genericName, strength, sku, unitId, unitName, unitShortName, sellingPrice, packs: [{unitId, unitName, quantity}], sellable, expired, nextExpiry, exact}]}`: active products of the business with the stock at the location of the caller's open register. `sellable` leaves out batches on or after their expiry date (D62); `expired` counts them; `nextExpiry` is the earliest expiry among the sellable batches. `q` matches every word in name, generic name, strength, SKU or a barcode; `exact` is true when the whole text is the SKU or a barcode (a scan), and such products come first. `409 REGISTER_REQUIRED` without an open register.
- `GET /api/v1/pos/customers?q=&limit=` (limit 1 to 20, default 8) → `{items: [{id, name, code, mobile, isDefault, groupName, groupDiscountBp, creditLimit, due}]}`: active customers of the business by name, customer id or mobile, the Walk-in Customer first; `due` is what the customer owes over all sales.
- `DELETE /api/v1/agents/{id}` now answers `409 AGENT_IN_USE` for an agent named on a sale.

## Saved carts: drafts, quotations, suspended sales (M05.06)

A saved cart is a draft (`DR<year>/NNNN`), a quotation (`QT<year>/NNNN`) or a suspended sale (`SP<year>/NNNN`). It takes no stock, no money and no invoice number (D79). Visibility (D81): one's own with `pos.sell`; everyone's at one's locations with `sales.view`; otherwise `404 DRAFT_NOT_FOUND`.

- `POST /api/v1/sale-drafts` (`pos.sell`, header `Idempotency-Key`) `{kind: draft|quotation|suspended, customerId?, agentId?, lines, discount?, note?, staffNote?}` (lines and discount as for a sale) → `201 SaleDraft`. Needs the caller's open register; the cart belongs to its location. Refused like a sale: `403 PRICE_OVERRIDE`, `403 DISCOUNT_NOT_ALLOWED`, `403 DISCOUNT_LIMIT`, `422` per field.
- `PUT /api/v1/sale-drafts/{id}` (`pos.sell`, own and open only, header `Idempotency-Key`), same body. Same kind keeps the number; another kind gets a new number, the old one is deleted and the answer has `replaced`. `409 DRAFT_SOLD`, `409 DRAFT_OTHER_BRANCH`.
- `DELETE /api/v1/sale-drafts/{id}` (visible and open) → `204`; a sold one answers `409 DRAFT_SOLD`.
- `GET /api/v1/sale-drafts?kind=…&q=&branch=&customer=&seller=&status=open|sold|all&from=&to=&page=&pageSize=` → `{items, total, page, pageSize}`; `GET /api/v1/sale-drafts/export?kind=…&format=csv|xlsx` with the same filters.
- `GET /api/v1/sale-drafts/{id}` → `SaleDraft` (stored lines with their figures as saved).
- `GET /api/v1/sale-drafts/{id}/cart` (`pos.sell`, own, open, the register's location) → `{draft, customer, products}`: the products as they are now, for loading into the POS (D80).
- `GET /api/v1/pos/recent` (`pos.sell`) → the caller's last 10 sales, quotations and drafts at the register's location.
- `GET /api/v1/pos/suspended` (`pos.sell`) → the caller's open suspended sales at the register's location.
- `POST /api/v1/sales` also takes `draftId` (the opened saved cart; it is marked sold with the sale in the same transaction, `404 DRAFT_NOT_FOUND` / `409 DRAFT_SOLD` / `409 DRAFT_OTHER_BRANCH`), `staffNote` (max 300, never printed) and `payments[].note` (max 200) (D84). `Sale` gains `staffNote`, `draftRef` and `payments[].note`.

Quotation print page (not an API): `/sales/drafts/{id}/print?paper=80mm|a4` for quotations the caller may see; framed by the site itself only, like the receipt page (D76, D83).

## Customer payments (M05.07)

Money received from a named customer outside a sale (D85). It is taken in the caller's own open register; due and advance balance are always derived (D90).

- `POST /api/v1/customer-payments` (`pos.sell`, header `Idempotency-Key`) `{customerId, saleId?, amount, method: cash|card|bkash|nagad|bank|cheque|other, reference?, note?}` → `201 {id, refNo: "CP<year>/NNNN", amount, method, paid: [{saleId, invoiceNo, amount}], toAdvance, due, advance}` (replay `200`). Without `saleId` it pays the customer's due sales oldest first and keeps the rest as advance (D86); with `saleId` it pays that sale only.
  - `409 REGISTER_REQUIRED`; `403 BRANCH_ACCESS`; `404 NOT_FOUND` a sale the caller may not open; `409 SALE_PAID`; `422 customerId` (Walk-in Customer, a supplier, another business); `422 saleId` another customer's sale; `422 amount` more than the sale's due; `409 IDEMPOTENCY_KEY_REUSED`.
- `POST /api/v1/sales` accepts `payments[].method = "advance"` (once, named customer, at most the balance; `422 payments.N.amount` otherwise). It is spent from the oldest customer payments first (D87).
- `Sale.payments[]` gains `receiptRef` (the CP number) and `atSale` (paid when the sale was posted). Receipts print only `atSale` payments, so a reprint stays the same.
- `GET /api/v1/pos/customers` and `GET /api/v1/contacts?side=customer` items gain `advance` (and `due` for contacts).
- `GET /api/v1/registers/current` and register views gain `cashReceipts`; `expectedCash` = opening + cash at sales + cash receipts (D88).

## Choosing the lot at the counter (M05.08)

- `GET /api/v1/pos/products/{id}/lots` (`pos.sell` and `sales.lot`) → `{items: [{batchId, lotNumber, expiryDate, available}]}`: the lots of the product that can be sold today at the location of the caller's open register, first expiry first; expired lots are never listed (D62). No cost. `409 REGISTER_REQUIRED`; `403 FORBIDDEN` without `sales.lot`.
- `POST /api/v1/sales` lines take `batchId?` and `lotReason?` (3 to 200 characters, required with `batchId`; a reason without a lot is dropped). The whole line comes out of that lot (D91).
  - `403 LOT_NOT_ALLOWED` without `sales.lot`; `422 lines.N.lotReason` no or too short a reason.
  - `409 INSUFFICIENT_STOCK` with `details: [{path: "lines.N.batchId", message}]` for a lot that is expired, holds too little, or has no stock at the register's location (also a lot of another product or business); nothing is posted.
- `Sale.lines[]` gains `lotReason` (null for first-expiry-first-out lines). It is never printed (D92).
- Saved carts (`/api/v1/sale-drafts`) never keep `batchId` or `lotReason` (D93).

## Sale returns (M06.01)

- `GET /api/v1/sales/{id}/returns` (`sales.return`) → `{sale: {id, invoiceNo, businessDate, branchId, customerName, total, paid, due, returnedTotal}, lines: [{saleLineId, productId, net, quantity, returned}], lots: [{saleLineId, lineNo, productName, unitName, batchId, lotNumber, expiryDate, sold, returned}]}`: what can still come back, per sold lot. `404` for a sale the caller may not open.
- `POST /api/v1/sales/{id}/returns` (`sales.return` and `pos.sell`, `Idempotency-Key`) body `{lines: [{saleLineId, batchId, quantity}], refundMethod?: cash|card|bkash|nagad|bank_transfer|cheque|other (default cash), refundReference?, note?}` → `201 {id, refNo, saleId, invoiceNo, total, creditAmount, refundAmount, refundMethod}` (`200` on a replay).
  - Value per D95; `creditAmount` lowers the sale's due through a `return_credit` sale payment, `refundAmount` is paid back from the caller's open register (D96). Returned units are held in quarantine (D97).
  - `409 REGISTER_REQUIRED` no open register; `409 RETURN_OTHER_BRANCH` the sale is from another location; `409 RETURN_TOO_MANY` with `details: [{path: "lines.N.quantity", message}]`; `422 lines.N.batchId` a lot the line did not sell or entered twice; `409 IDEMPOTENCY_KEY_REUSED`.
- `GET /api/v1/sale-returns/{id}` → the return with `lines: [{productName, lotNumber, expiryDate, quantity, unitName, amount}]`, for whoever may open its sale.
- `Sale` gains `returns[]`, `returnedTotal`, `unitsSold`, `unitsReturned`; `payments[]` gains `returnRef` and may have method `return_credit` (never at sale, never printed).

## Returns, accounts and dues (P2)

Every list takes `q`, `page`, `pageSize`, `sort`, `dir` and has an `/export?format=csv|xlsx` with the same filters.

- `GET /api/v1/sale-returns` (`pos.sell` or `sales.view`, as for the sale) `?branch=&from=&to=` → `{items, total, grandTotal, refundTotal}`.
- `GET /api/v1/stock/quarantine` (`stock.view` or `stock.release`) `?view=held|history&branch=&expiry=all|ok|expired` → what is held, or everything that went in and out.
- `POST /api/v1/stock/quarantine` (`stock.release`, `Idempotency-Key`) `{action: release|write_off, branchId, batchId, quantity, reason}` → `201 {batchId, branchId, held}` (D108). `404 NOT_FOUND` nothing held; `409 LOT_EXPIRED`; `422 quantity`.
- `GET /api/v1/accounts` (`accounts.view`) → totals, counts and the five largest dues of customers and suppliers.
- `GET /api/v1/accounts/customers`, `GET /api/v1/accounts/suppliers` (`accounts.view`) `?show=open|due|credit|all` → `{items: [{id, code, name, mobile, due, credit, net}], total, dueTotal, creditTotal}`.
- `GET /api/v1/accounts/customers/{id}/ledger`, `GET /api/v1/accounts/suppliers/{id}/ledger` (`accounts.view`) `?from=&to=` → `{contact, broughtForward, rows, added, taken, closing, partial}`; with `format=csv|xlsx` a file (D113).
- `GET /api/v1/accounts/opening-balances` (`accounts.view`) `?side=&branch=&status=all|unpaid|paid|reversed`.
- `POST /api/v1/accounts/opening-balances` (`accounts.manage`, `Idempotency-Key`) `{side: customer_due|supplier_due, contactId, branchId, amount, balanceDate, note?}` → `201 {id, refNo, amount}`. `409 OPENING_EXISTS`.
- `POST /api/v1/accounts/opening-balances/{id}/reverse` (`accounts.manage`) `{reason}`. `409 OPENING_PAID`, `409 ALREADY_REVERSED`.
- `POST /api/v1/contacts/{id}/advance-refunds` (`accounts.manage`, `Idempotency-Key`) `{amount, method, reference?, note?}` → `201 {id, refNo, amount, method, advance}` (D111). `409 REGISTER_REQUIRED`, `409 REGISTER_SHORT`, `422 amount`.
- Supplier payments take `fromRegister?: boolean` (D112), with the same register errors; `422 paidOn` unless today. Paying a supplier pays opening balances first (`allocations[].purchaseId` is null for them).
- `POST /api/v1/customer-payments` answers also with `paidOpening: [{id, refNo, amount}]`.
- Registers gain `cashSuppliers` and `cashAdvances`; `expectedCash` is less by both. `GET /api/v1/registers/export`.

## Stock transfers, stock adjustments, positions (P3)

Posting endpoints need an `Idempotency-Key` header. `version` is the one last read; an older one answers
409 `STALE`. A repeated request answers 200 with the first result.

| Method and path                              | Permission                                | Notes                                                                                          |
| -------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| GET `/api/v1/stock/lots`                     | transfers.create or adjustments.create    | `branchId`, `use=transfer\|increase\|decrease`, `q`, `expired=1`                               |
| GET `/api/v1/stock-transfers`, `/export`     | any `transfers.*`                         | Filters `branch` (either end), `status`, `from`, `to`, `q`                                     |
| POST `/api/v1/stock-transfers`               | transfers.create                          | `{ fromBranchId, toBranchId, note, lines: [{ batchId, quantity }], send? }`                    |
| GET, PATCH `/api/v1/stock-transfers/{id}`    | any `transfers.*`; PATCH transfers.create | PATCH only while pending                                                                       |
| POST `/api/v1/stock-transfers/{id}/send`     | transfers.create                          | 409 `LINES_NOT_POSSIBLE` when a lot expired or ran short                                       |
| POST `/api/v1/stock-transfers/{id}/receive`  | transfers.receive                         | `{ version, received: { lineId: quantity }, note }`; every line; a note when units are missing |
| POST `/api/v1/stock-transfers/{id}/cancel`   | transfers.create                          | `{ version, note }`; 409 `TRANSFER_STATE` once received                                        |
| GET `/api/v1/stock-adjustments`, `/export`   | any `adjustments.*`                       | Filters `branch`, `status`, `direction`, `reason`, `from`, `to`, `q`                           |
| POST `/api/v1/stock-adjustments`             | adjustments.create                        | Applied at once with adjustments.approve, else `pending`                                       |
| GET, PATCH `/api/v1/stock-adjustments/{id}`  | any `adjustments.*`; PATCH its author     | PATCH only while pending                                                                       |
| POST `/api/v1/stock-adjustments/{id}/decide` | adjustments.approve; withdraw: its author | `{ version, decision: approve\|reject\|withdraw, note }`; 409 `ADJUSTMENT_DECIDED`             |
| POST `/api/v1/products/{id}/position`        | catalog.manage                            | `{ branchId, rack, rowName, position }`; all empty removes it                                  |
