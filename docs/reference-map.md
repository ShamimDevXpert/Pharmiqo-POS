# Reference map (M00)

Audit date: 14-12-2026 (Asia/Dhaka). Auditor: Claude (lead engineer).
Repository baseline: `ace8f6d` (README only, greenfield).

The reference product is a third-party pharmacy POS. It is **design evidence for workflow
and layout only**. Its name, logos, demo data, phone numbers, addresses, e-mails and URLs
must never appear in Pharmiqo. Originals and extracted frames stay outside the repository.

## 1. Source inventory

| ID | File | Size (px) | Readable | Content | Disposition |
|---|---|---|---|---|---|
| S01 | download (1).png | 1906×779 | Yes | Sales Commission Agents list (shell, sidebar, header, table, exports) | M01 shell, M02.04 agents |
| S02 | download (2).png | 827×651 | Yes | Add sales commission agent modal | M02.04 |
| S03 | download (3).png | 270×195 | Yes | Contacts submenu: Suppliers, Customers, Customer Groups, Import Contacts | Nav tree, M02 |
| S04 | download (4).png | 270×479 | Yes | Products submenu (12 items) | Nav tree, M03 |
| S05 | download (5).png | 279×230 | Yes | Purchases submenu: Requisition, Order, List, Add, List Purchase Return | Nav tree, M04 |
| S06 | download (6).png | 280×557 | Yes | Sell submenu (14 items) | Nav tree, M05/M06 |
| S07 | download (7).png | 274×116 | Yes | Stock Transfers: List, Add | M07 |
| S08 | download (8).png | 278×121 | Yes | Stock Adjustment: List, Add | M07 |
| S09 | download (9).png | 277×156 | **No** | Fully transparent PNG (all pixels alpha 0) | BLOCKED: re-export needed; probably Expenses submenu, which V01 covers |
| S10 | download (10).png | 284×715 | Yes | Reports submenu (18 reports) | M08 |
| S11 | download (11).png | 281×302 | Yes | Settings submenu (7 items) | M09 |
| S12 | download (12).png | 1650×87 | Yes | Header bar: menu toggle, info, clock-in, quick-add, calculator, SALE, daily profit, date, language, bell, user | M01 shell |
| S13 | download (13).png | 724×177 | Yes | Quick-add dropdown: Calendar, Add To Do, Application Tour | Deferred (Essentials) |
| S14 | download (14).png | 777×400 | **No** | Fully transparent PNG | BLOCKED: re-export needed |
| S15 | download (15).png | 1907×902 | Yes | POS screen, empty cart | M05 |
| S16 | download (16).png | 1913×900 | Yes | POS with 2 lines (lot/expiry select, unit select, qty ±, subtotal, remove) | M05 |
| S17 | download (17).png | 1197×868 | Yes | Payment modal (multiple pay): amount, method, note, add row, sell/staff note, summary panel | M05 |
| S18 | download (18).png | 802×417 | **No** | Fully transparent PNG | BLOCKED: re-export needed |
| S19 | download (19).png | 1894×897 | Yes | List POS: filters + table + exports | M05 |
| S20 | download (54).png | 280×900 | Yes | Full top-level sidebar | Nav tree |
| S21 | download.png | 1901×849 | **No** | Fully transparent PNG | BLOCKED: re-export needed |
| S22 | screencapture …pos-create….png | 1919×1097 | Yes | Register Details modal (close register) | M05 shift close |
| S23 | screencapture …users-create….png | 1920×3022 | Yes | Add user full form | M02.01 |
| S24 | Screenshot_1.png | 1037×900 | Yes | A4 sale receipt print preview | M05 receipt |
| V01 | New recording - #074.mp4 | 1920×1080, 304.2 s, ~25 fps | Yes, **no audio track** | Full menu walkthrough + POS cart, expense modal, register details | All modules |
| D01 | user manual PDF | 62 A4 pages | Text extractable | 13 chapters: dashboard → essentials | All modules |
| B01 | Pharmiqo-POS.svg | vector | Yes | Logo (gradient P + cross + navy wordmark) | Brand |
| B02 | Pharmiqo-POS.png | 2360×440 | Yes | Logo raster | Brand |
| B03 | Pharmiqo-POS (1).png | 2360×440 | Yes | **Duplicate of B02** (same MD5) | Ignored |
| B04 | Pharmiqo-POS-Tagline.png | 2360×440 | Yes | Logo with tagline | Sign-in page |
| B05 | Pharmiqo POS medical gradient logo.png | 2172×724 | Yes | Alternate logo render | Brand |
| X01 | mermaid-diagram.png | 820×1284 | Yes | Owner's QA loop: analyse → develop → QA → pass? → evidence / fix | QA contract |

Video coverage: overview frames every 3 s (101 frames) reviewed in full; native-resolution
frames reviewed at 0:03 (dashboard), 4:11 (POS agent selector), 4:50 (register details).
No narration exists to review.

## 2. V01 timeline

| Time | Screen observed |
|---|---|
| 0:00–0:09 | Dashboard: location select, date filter, KPI cards (Sales, Purchase, Expense, Profit, Payable, Receivable, Stock value), top-5 products pie, top-10 customers |
| 0:09–0:18 | Users list, Sales Commission Agents, Suppliers list (opening/advance balance, purchase due columns) |
| 0:18–0:27 | Customer Groups (calculation %), Import Contacts, Products list (filters, stock report tab) |
| 0:27–0:36 | Add Product form (leave-site dialog), Print Labels, Import Products |
| 0:36–0:45 | Selling Price Group, Categories, Warranties |
| 0:45–0:54 | Purchase Requisition, Purchases list, Purchase Return list |
| 0:54–1:09 | Sales Order, Add Sale (full form), List POS, Add Draft, List quotations |
| 1:09–1:21 | Quotations, Shipments, Subscriptions |
| 1:21–1:45 | Import Sales, Stock Transfers list/add, Stock Adjustments, Expenses list |
| 1:45–2:21 | Expense Categories, Purchase & Sale report, Tax report, Customer Group report, Stock Expiry report, Stock Adjustment report, Trending products, Product Purchase report, Register report, Sales Representative report, Activity Log |
| 2:21–2:36 | Notification Templates (Send Ledger e-mail template), user manual opened, Business Settings |
| 2:36–3:24 | Barcode settings, Tax rates/groups, HRM dashboard, leave, holiday, departments, designations, sales targets, Essentials & HRM settings, Business Locations, Invoice Settings, Receipt Printers, Payroll |
| 3:24–4:03 | Essentials To-Do, Calendar, calculator popup |
| 4:03–4:30 | POS: agent dropdown, invoice layout select, add 3 items; Total Payable updates 7 → 19 → 26 |
| 4:30–4:42 | Add Expense modal from POS (location, category, ref no, date, expense for, tax, total, payment row) |
| 4:42–5:01 | Register Details: payment-method table, totals, cash in hand / card slips / cheques inputs, products sold by product and by brand, Close Register |
| 5:01–5:04 | Leave-site confirm dialog when navigating away from POS |

## 3. Navigation tree (observed)

Home · User Management (Users, Roles, Sales Commission Agents) · Contacts (Suppliers,
Customers, Customer Groups, Import Contacts) · Products (List, Add, Update Price, Print
Labels, Variations, Import Products, Import Opening Stock, Selling Price Group, Units,
Categories, Brands, Warranties) · Purchases (Requisition, Order, List, Add, List Purchase
Return) · Sell (Sales Order, All sales, Add Sale, List POS, POS, Add Draft, List Drafts, Add
Quotation, List quotations, List Sell Return, Shipments, Discounts, Subscriptions, Import
Sales) · Stock Transfers (List, Add) · Stock Adjustment (List, Add) · Expenses (List, Add,
Expense Categories — from V01; S09 unreadable) · Reports (Profit/Loss, Purchase & Sale, Tax,
Supplier & Customer, Customer Groups, Stock, Stock Expiry, Stock Adjustment, Trending
Products, Items, Product Purchase, Product Sell, Purchase Payment, Sell Payment, Expense,
Register, Sales Representative, Activity Log) · Notification Templates · User Manual ·
Settings (Business Settings, Business Locations, Invoice Settings, Barcode Settings, Receipt
Printers, Tax Rates, Package Subscription) · HRM · Essentials.

Header: menu toggle, help/info, clock-in, quick-add (Calendar, To-Do, Tour), calculator,
SALE (opens POS), daily-profit, business date, language, notifications, user menu
(profile, sign out).

## 4. Workflow catalogue

| WF | Source | Actor / prereq | Screen and fields | Interaction / expected state | Rules / side effects | Route / API (Pharmiqo) | Acceptance test | Confidence |
|---|---|---|---|---|---|---|---|---|
| WF01 Sign in | D01 §1.2, S23 | Invited user with "allow login" | Username/e-mail, password | Valid → dashboard; invalid → error, no detail leak | Inactive user denied | `/sign-in`, `POST /api/auth/*` | e2e sign-in ok/fail/inactive | Proposed (no reference screen) |
| WF02 Dashboard | V01 0:00, D01 §1.3 | Signed-in | Location filter, date filter, KPI cards, top products, expiry and stock alerts | Filters recompute KPIs | "Profit" formula not verified | `/` , `GET /api/v1/dashboard` | KPI equals ledger fixture | Observed layout; formulas unverified |
| WF03 Roles | D01 §2.1 | Admin | Role name, permission checkboxes | Save role, assign to user | Server-side checks | `/users/roles` | Denied action returns 403 | Observed (manual), screen unseen |
| WF04 Add user | S23 | Admin | Prefix, first/last name, e-mail, active, allow login, username, password, role, access locations, commission %, max discount % | Save → appears in Users list | Location scope; password confirm | `/users/new` | Branch scope enforced via API | Observed |
| WF05 Agents | S01, S02, V01 0:12 | Admin | Prefix, first*, last, e-mail, contact, address, commission % | Add/Edit/Delete; search, sort, page size, CSV/Excel/Print/PDF, column visibility | Delete behaviour and commission basis unverified | `/users/agents` | CRUD + export + validation 0–100 | Observed |
| WF06 Contacts | S03, D01 §3, V01 0:15 | Staff | Type (supplier/customer/both), individual/business, mobile, e-mail, opening balance, pay term | Ledger, pay due | Balance derived from transactions | `/contacts/*` | Ledger sums | Observed list; form from manual |
| WF07 Units & multi-unit | D01 §4.1 | Admin | Name, short name, allow decimal, multiple of base unit | Used in product and POS unit select (S16) | Conversion stored at posting | `/products/units` | Fixture 3 | Observed (manual) |
| WF08 Product | D01 §4.3, V01 0:27 | Admin | Name, SKU (auto), barcode type, unit, brand, category, alert qty, purchase/selling price | Save; opening stock | Restricted cost fields | `/products/*` | Duplicate SKU rejected | Observed |
| WF09 Purchase / receive | D01 §5, V01 0:48 | Purchaser | Supplier, ref, date, status Received, location, pay term, lines with lot+expiry, discount, payment, external | Stock only on Received | Supplier due; register effect unless external | `/purchases/*` | Fixture 1 receipt | Observed |
| WF10 Purchase return | D01 §5.6 | Purchaser | Supplier, location, products, qty | Due until supplier refund | ≤ received qty | `/purchases/returns` | Over-return rejected | Observed (manual) |
| WF11 Open register | D01 §6.5 | Cashier | Opening cash, location | Required before POS sale | Register per user/location | `POST /api/v1/registers` | Fixture 5 | Observed (manual) |
| WF12 POS sale | S15, S16, V01 4:03 | Cashier w/ open register | Customer (walk-in default), search/scan, product grid by category/brand, line lot & expiry select, unit select, qty ±, subtotal, discount, order tax, shipping, round off, agent, price group | Total payable live; Cash / Card / Credit Sale / Multiple Pay / Draft / Quotation / Suspend / Cancel | FEFO default lot; repeated scan +1 | `/pos`, `POST /api/v1/sales` | Fixtures 1, 3, 4 | Observed |
| WF13 Payment | S17 | Cashier | Amount, method, note, add row, sell note, staff note; summary items/payable/paying/change/balance | Finalize → invoice | Change = paying − payable (cash only) | in WF12 | Fixture 1 change ৳75 | Observed |
| WF14 Receipt | S24 | Cashier | Header text, shop name, address, mobile, invoice no, date, customer, lines (qty × price), subtotal, total, amount in words, footer | Print / reprint never creates sale | Thermal + A4 | `/sales/[id]/receipt` | Fixture 9 | Observed |
| WF15 Sales list | S19 | Manager | Filters (location, customer, payment status, date, user, agent, shipping status); columns incl. invoice, totals, due, return due | Actions menu (view, print, return) | Branch scope | `/sales` | Filter totals equal ledger | Observed |
| WF16 Sell return | D01 §6.4 | Manager | Return qty per line | Refund | ≤ allocation; quarantine | `POST /api/v1/sales/{id}/returns` | Fixture 2 | Observed (manual) |
| WF17 Close register | S22, V01 4:50 | Cashier | Per-method sell/expense, totals, cash in hand, card slips, cheques, products sold | Close → register report | Shortage needs reason (owner rule) | `POST /api/v1/registers/{id}/close` | Fixture 5 | Observed |
| WF18 Expense | D01 §8, V01 4:30 | Staff | Location, category, ref, date, expense for, contact, tax, total, payment row, external | Reduces drawer unless external | Category required | `/expenses` | Fixture 5 | Observed |
| WF19 Stock transfer | D01 §7.1, V01 1:33 | Manager | Date, ref, status, from, to, products, shipping, notes | Status flow | In-transit not sellable | `/stock/transfers` | Fixture 6 | Observed; status values unverified |
| WF20 Stock adjustment | D01 §7.2, V01 1:42 | Manager | Location, type (normal/abnormal), products, qty, amount recovered, reason | Decrease stock | Reason required | `/stock/adjustments` | Ledger movement | Observed |
| WF21 Reports | S10, V01 1:48–2:21 | Manager | Date/branch filters, exports | Drill-down | No unverified formulas | `/reports/*` | Totals = source rows | Observed list; formulas unverified |
| WF22 Settings | S11, V01 2:30 | Owner | Business, locations, invoice layout/scheme, barcode, printers, tax rates | Audited changes | — | `/settings/*` | Audit row written | Observed |
| WF23 Notification templates | V01 2:21 | Owner | Subject, CC/BCC, body, tags | Preview only at launch | No external sends | `/settings/notifications` | No send in tests | Observed |
| WF24 Leave-site guard | V01 0:30, 5:01 | Any | Browser confirm | Unsaved cart/form protected | — | client | e2e | Observed |

## 5. Data observed that must NOT be reused
Shop name, logos, demo addresses, phone numbers, e-mails, agent names, product names
(they are real brand names), URLs and the vendor attribution seen in S01, S16, S22, S24, V01.
Pharmiqo uses synthetic fixtures only.

## 6. Missing evidence and open items
- S09, S14, S18, S21 are fully transparent images: request re-export (low impact; V01 covers the screens they likely showed).
- No screen seen for: role permission editor, add customer/supplier form, add product full form (partly), sell return form, purchase form detail, transfer status values, profit formula, thermal (80 mm) receipt.
- V01 has no audio track.
