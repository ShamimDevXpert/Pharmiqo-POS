# QA — UI.01 Dashboard redesign and public landing page

- State: **PASS** (16-12-2026), pending the owner's review of the look.
- Asked by the owner on 15-12-2026: "full dashboard ui design will be more premium design. and also
  make landing page on this project."

## What changed

- **App shell** (every signed-in page): white, blurred header with a bordered branch picker and an
  initials avatar; navy sidebar with a soft gradient and an aurora bar on the active link. Controls,
  labels and keyboard behaviour are unchanged.
- **Dashboard** (`/dashboard`): navy hero with the long date, the greeting, pharmacy / branch / role,
  and quick actions shown only to those allowed (Open POS `pos.sell`, Add purchase
  `purchases.manage`, Stock report `stock.view`, All sales when the user sees any sales).
- **Sales figures** for the selected location, from `dashboardSales`
  (`src/server/domain/dashboard.ts`), with the sales list's visibility (D65): today's sales against
  yesterday, invoices today with the average, paid and due on today's invoices, a 7-day bar chart
  by business date (hover tooltip, screen-reader table), and the six latest sales with payment
  status. Users without `sales.view` are told the figures count only their own sales.
- Stock and expiry alert panels keep their content, counts and links; restyled only.
- **Landing page** (`/`): header with section links, hero with the brand tagline and a sample POS
  cart marked "Sample screen", features, the daily flow, Bangladesh specifics, a sign-in band and
  the Quantovest attribution. Every feature claim matches a built slice (M03–M05, D60–D63, D85–D86).
  No pricing, contact or demo-request button: no real contact details exist yet (no placeholder
  buttons, rule 9).

## Evidence

- Typecheck, lint, Prettier: clean.
- Unit: 241 passed (new `shiftIsoDate` cases). Integration: 273 passed.
- New `e2e/dashboard.spec.ts`: 12 passed (4 viewports): KPIs, 7-row chart table, quick actions,
  cashier own-sales note, landing sections, one "Staff sign in" link, no overflow, axe clean.
- Full e2e (4 viewports): 291 passed, 3 failed, all at phone-360 on page overflow of 6 to 17 px
  once the test data held 76 sales (chart day labels and grid tracks too wide). Fixed with
  `min-w-0` tracks and smaller phone labels; the three specs then passed at phone-360 and
  tablet-768 (26 passed).
- Screenshots: `docs/qa/evidence/UI.01/`.
