# Implementation plan

Slices move PLANNED → IN PROGRESS → QA → PASS / FAIL / BLOCKED. Only one slice is IN PROGRESS.
Each slice gets `docs/qa/<slice>.md`. A module closes only after its module gate (`<module>.GATE`).

## Calendar (targets only; gates decide)

| Day | Date           | Target                                                                    |
| --- | -------------- | ------------------------------------------------------------------------- |
| 1   | Mon 14-12-2026 | M00 audit, M01 foundation (scaffold, DB, auth, roles/branch scope, shell) |
| 2   | Tue 15-12-2026 | M02 people, M03 catalog                                                   |
| 3   | Wed 16-12-2026 | M04 receiving, lots, conversions, ledger                                  |
| 4   | Thu 17-12-2026 | M05 POS, receipts, concurrency; M06 returns; shift close                  |
| 5   | Fri 18-12-2026 | M07 transfers/adjustments, M08 expenses + daily reports, M09 settings     |
| 6   | Sat 19-12-2026 | Freeze, full regression, printer/device tests, staff UAT                  |
| 7   | Sun 20-12-2026 | Go/no-go review; deploy **only with owner authorization**                 |

Realistic assessment: the full reference set (≈90 screens) does not fit 7 days. The critical path
is M01→M03→M04→M05→M06→M08(daily)→M10. Proposed first release = single organization,
1–2 branches, catalog, purchase receipt with lots/expiry, FEFO cash/card POS, receipts,
returns, register open/close, expenses, daily reports, audit, backups. Everything else stays
in the backlog until the owner decides.

## M01 Foundation

| Slice    | Scope                                                                                                                                                                             | Refs                    | Acceptance                                                                          |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ----------------------------------------------------------------------------------- |
| M01.01   | Next.js+TS+Tailwind scaffold, lint/format/typecheck, Drizzle + PG connection, migration runner, env template, CI workflow, brand assets & tokens, health endpoint                 | B01–B05, D01–D02        | clean install builds; `GET /api/v1/health` returns DB ok from real PG; CI green     |
| M01.02   | Schema: organizations, branches, users/auth tables, roles, permissions, memberships, audit_events; seed script (synthetic)                                                        | WF03, WF04              | migrations apply on empty DB and are idempotent; constraints tested                 |
| M01.03   | Sign-in/out with Better Auth, disabled sign-up, inactive/revoked session denied, rate-limit                                                                                       | WF01                    | e2e sign-in ok / wrong password / inactive user / revoked session → 401             |
| M01.04   | Authorization layer: permission check + branch scope helper used by API and pages; forbidden/empty/error states                                                                   | WF03                    | API denies cross-branch & missing permission (integration tests)                    |
| M01.05   | App shell: sidebar (reference ordering, only released items), header (date Asia/Dhaka, branch switcher, user menu), responsive 360→1920, dashboard skeleton with real (zero) KPIs | S01, S12, S20, V01 0:00 | Playwright screenshots at 1366, 1920, 768, 390; keyboard nav; axe no serious issues |
| M01.GATE | Module gate                                                                                                                                                                       | —                       | all above + regression                                                              |

## M02–M10 (slices refined when each module starts)

M02 People: users, roles editor, agents (S01/S02), suppliers, customers, customer groups.
M03 Catalog: units + multi-unit, categories, brands, medicines (generic, strength, form, manufacturer), SKU/barcode, search. Branch prices moved to the backlog (D31).
M04 Receiving: purchases with lots/expiry, opening stock, stock ledger + balances, supplier due/payments, purchase returns.
M05 POS: register open, search/scan, grid, cart, FEFO allocation, discounts with permission, tenders (cash/card/multi/credit), idempotent `POST /api/v1/sales`, receipt (A4 + 80 mm), reprint, drafts/suspend, register close.
M06 Corrections: sell return/refund with quarantine, customer due payments.
M07 Inventory: transfers (dispatch/receive/discrepancy), adjustments, low-stock & expiry views.
M08 Expenses & reports: expense categories/expenses, register report, sales, purchases, stock, expiry, agent totals, profit only after owner formula approval.
M09 Settings & support: business, branches, invoice layout, tax rates (if Q1 says so), notification template preview (no sends), user manual page.
M10 Release: staging rehearsal, backups/restore drill, UAT, deployment on approval.
M11 Android: Expo app on `/api/v1`.

## Backlog (not deleted, hidden until approved)

Sales orders, quotations, shipments, subscriptions, import sales/products/contacts, print labels, variations, selling price groups, warranties, purchase requisition/order, HRM, Essentials, courier/SMS settings, package subscription, application tour, calculator, clock-in.
