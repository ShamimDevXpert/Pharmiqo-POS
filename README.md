# Pharmiqo POS

Smarter Pharmacy. Simpler Business. — Powered by Quantovest.

Pharmacy point of sale for Bangladesh: batch and expiry-aware stock, FEFO checkout, receipts,
returns, register close and daily reports. Web first; Android (React Native + Expo) after the
web release.

## Requirements

- Node.js 22, npm 10+
- PostgreSQL 16

## Local setup

```bash
cp .env.example .env.local          # fill in real local values; never commit .env.local
createdb pharmiqo_dev && createdb pharmiqo_test
npm ci
npm run dev                         # http://localhost:3000
```

## Quality gates

| Command                    | What it checks                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------- |
| `npm run format:check`     | Prettier                                                                              |
| `npm run lint`             | ESLint, zero warnings                                                                 |
| `npm run typecheck`        | TypeScript strict + `noUncheckedIndexedAccess`                                        |
| `npm run test:unit`        | Pure domain logic (money, dates, …)                                                   |
| `npm run test:integration` | Against the real `TEST_DATABASE_URL` (must end in `_test`)                            |
| `npm run build`            | Production build                                                                      |
| `npm run test:e2e`         | Playwright on the built app at 1366, 1920, 768 and 360 px (run `npm run build` first) |

CI runs all of the above on every pull request (`.github/workflows/ci.yml`).

## Project documents

`docs/status.md` (live tracker) · `docs/brief.md` · `docs/reference-map.md` ·
`docs/decisions.md` · `docs/implementation-plan.md` · `docs/erd.md` · `docs/qa/` (evidence per slice)

## Conventions

- Money is integer poisha (`src/lib/money.ts`); never floats.
- Instants are UTC; business dates and expiries are dates in Asia/Dhaka (`src/lib/dates.ts`).
- All business rules live server-side; `/api/v1` is shared by web and Android.
