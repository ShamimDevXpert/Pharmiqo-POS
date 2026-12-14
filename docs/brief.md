# Pharmiqo POS — product brief

- **Product:** Pharmiqo POS. **Tagline:** Smarter Pharmacy. Simpler Business. **Attribution:** Powered by Quantovest.
- **Kickoff:** Monday 14-12-2026, Asia/Dhaka. **Web release target window:** 14-12-2026 → 20-12-2026, conditional on passing QA and owner release approval.
- **Delivery order:** responsive web app first (M00–M10), Android (React Native + Expo proposed) second (M11).
- **Hard limits from the owner:** no public deployment and no Google Play submission without explicit owner authorization; no placeholder features; no fake test results; one step at a time with full QA; persistent tracker in `docs/status.md`.

## Explicit owner requirements

1. Master prompt (thread root, 14-12-2026) — the governing spec.
2. Roadmap phases 00–11 (owner message 14-12-2026).
3. Stack: Next.js + TypeScript, Tailwind CSS, PostgreSQL, versioned REST APIs, React Native + Expo (Android), Playwright, GitHub Actions.
4. Brand: gradient #00E5F5 → #357FFF → #9520FF, navy #031336, Montserrat headings, supplied logo files.
5. Locale defaults: Bangladesh, BDT (৳), Asia/Dhaka, DD-MM-YYYY, English first with Bangla-ready keys.

## Observed behaviour (reference)

See `reference-map.md` (S01–S24, V01, D01).

## Proposed defaults (pending owner confirmation — see decisions.md D-Q*)

Listed in `decisions.md`; they are used in development and fixtures but stay flagged until confirmed.

## Out of launch scope unless the owner confirms

Subscription billing, online payment gateways, SMS/e-mail sending, courier APIs, offline sales,
HRM, Essentials (to-do, calendar, documents, memos), multi-organization onboarding,
Variable/Combo products, warranties, shipments, subscriptions (recurring invoices),
sales orders, requisitions. Each stays in the backlog (implementation-plan.md §Backlog) and is
not deleted from scope without owner agreement.
