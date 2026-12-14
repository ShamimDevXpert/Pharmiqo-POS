# Decisions log

| ID  | Date       | Decision                                                                                                                                           | Reason / source                                                         | Status                        |
| --- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------- |
| D01 | 14-12-2026 | Next.js 16 App Router + TypeScript (strict) + Tailwind CSS v4, single deployable app                                                               | Owner stack; master prompt §4                                           | Accepted                      |
| D02 | 14-12-2026 | PostgreSQL 16 + Drizzle ORM, versioned SQL migrations committed under `drizzle/`                                                                   | Owner stack; typed queries, plain SQL migrations reviewable             | Accepted                      |
| D03 | 14-12-2026 | Better Auth (email + password, sign-up disabled, admin invites) for sessions                                                                       | "Use a supported authentication solution"; DB-backed revocable sessions | Accepted                      |
| D04 | 14-12-2026 | REST API under `/api/v1`, Zod schemas, one domain layer used by both web pages and API                                                             | Android reuse (M11)                                                     | Accepted                      |
| D05 | 14-12-2026 | Money stored as integer poisha (`bigint`, 1 ৳ = 100); quantity stored in base units as integer                                                     | No floating point money; master prompt §4                               | Accepted                      |
| D06 | 14-12-2026 | Instants in UTC (`timestamptz`); business date and expiry as `date`, computed in Asia/Dhaka                                                        | Master prompt §4                                                        | Accepted                      |
| D07 | 14-12-2026 | Vitest for unit + integration against real `pharmiqo_test` DB; Playwright for e2e                                                                  | Owner stack; no mocked success                                          | Accepted                      |
| D08 | 14-12-2026 | One organization, many branches (reference "Business Locations"); `organization_id` on all tenant rows from day one                                | Master prompt §4                                                        | Accepted                      |
| D09 | 14-12-2026 | Reference UI hierarchy kept (dark sidebar, header shortcuts, pale workspace, white panels) with original Pharmiqo components, icons (lucide), copy | Master prompt §2                                                        | Accepted                      |
| D10 | 14-12-2026 | Transparent S09/S14/S18/S21 recorded as unreadable; not blocking because V01 covers the same areas                                                 | Audit                                                                   | Accepted, re-export requested |
| D11 | 14-12-2026 | HRM, Essentials, Subscriptions, Shipments, Courier, SMS, Package Subscription → backlog, hidden at launch                                          | Master prompt §4 "keep outside launch unless confirmed"                 | Proposed, owner may override  |

## Business questions for the owner (one consolidated ask, 14-12-2026)

Defaults are used until answered; none is shipped to live use unconfirmed.

| ID  | Question                                                        | Proposed default                                                                                                        |
| --- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Q1  | VAT/tax: are shelf prices VAT-inclusive, and what rate applies? | Prices inclusive, 0% tax line; tax module off                                                                           |
| Q2  | Discount order                                                  | Line discount first, then invoice discount on the net; round once to whole ৳0.01 at invoice total; "Round off" disabled |
| Q3  | Commission basis for agents                                     | Commission = % × net sale (after discounts and returns), reported only, not posted as payable                           |
| Q4  | Month-only expiry (e.g. "06/2027")                              | Treat as last day of that month; lot not sellable on/after expiry date                                                  |
| Q5  | Returns                                                         | Within 7 days, original invoice required, returned stock goes to quarantine until a manager releases or writes off      |
| Q6  | Branches and users at launch                                    | 1 organization, 1–2 branches, owner + manager + cashiers                                                                |
| Q7  | Payment methods at launch                                       | Cash, card (recorded manually), bKash/Nagad recorded manually, credit sale to named customer                            |
| Q8  | Receipt                                                         | 80 mm thermal + A4, shop name in English and Bangla, BIN/trade licence number shown if supplied                         |

## Engineering decisions (continued)

| ID  | Date       | Decision                                                                                                      | Reason                                                                                                                                                 | Status                  |
| --- | ---------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| D12 | 14-12-2026 | Next.js `cacheComponents` disabled; every app route is request-time                                           | POS screens read session + live stock/money; nothing financial may be served from a cache                                                              | Accepted                |
| D13 | 14-12-2026 | Accept 4 moderate advisories (esbuild ≤0.24.2 dev-server CORS, GHSA-67mh-4wv8-2f99) pulled in via drizzle-kit | Only exploitable while running an esbuild dev server; never runs in production. CI fails on high/critical. Revisit when drizzle-kit drops @esbuild-kit | Accepted, review at M10 |
| D14 | 14-12-2026 | Fonts self-hosted via @fontsource (Inter, Montserrat, Noto Sans Bengali)                                      | Reproducible offline builds; Bangla glyph support                                                                                                      | Accepted                |
| D15 | 14-12-2026 | TypeScript `noUncheckedIndexedAccess` on                                                                      | Catches undefined array/record access in money and stock code                                                                                          | Accepted                |
| D16 | 14-12-2026 | Integration tests refuse any database whose name does not end in `_test`                                      | Protects real data from destructive test setup                                                                                                         | Accepted                |
