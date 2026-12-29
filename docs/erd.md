# ERD (proposed, M00) — evolves per module; migrations are the source of truth

```mermaid
erDiagram
  organization ||--o{ branch : has
  organization ||--o{ membership : has
  user ||--o{ membership : holds
  role ||--o{ membership : grants
  role ||--o{ role_permission : has
  membership ||--o{ membership_branch : "scoped to"
  branch ||--o{ membership_branch : ""
  user ||--o{ session : has
  organization ||--o{ audit_event : logs
  organization ||--o{ contact : "suppliers and customers"
  organization ||--o{ customer_group : has
  customer_group ||--o{ contact : "customers in"
  organization ||--o{ agent : has
  organization ||--o{ unit : has
  unit ||--o{ unit : "multiple of"
  organization ||--o{ category : has
  organization ||--o{ brand : has
  organization ||--o{ product : has
  unit ||--o{ product : "stock unit of"
  category ||--o{ product : groups
  brand ||--o{ product : makes
  product ||--o{ product_pack : "pack sizes"
  unit ||--o{ product_pack : "pack unit"
  product ||--o{ product_barcode : "extra codes"
  product ||--o{ batch : "received as"
  batch ||--o{ stock_movement : "ledger"
  batch ||--o{ stock_balance : "on hand per branch"
  branch ||--o{ stock_balance : holds
  contact ||--o{ purchase : "supplier of"
  branch ||--o{ purchase : "received at"
  purchase ||--o{ purchase_line : has
  product ||--o{ purchase_line : bought
  unit ||--o{ purchase_line : "entered in"
  purchase_line |o--o| batch : "creates when received"
  organization ||--o{ document_sequence : numbers
  purchase ||--o{ supplier_payment : "paid by"
  contact ||--o{ supplier_payment : "paid to"
  supplier_payment |o--o| supplier_payment : reverses
  purchase ||--o{ purchase_return : "returned by"
  purchase_return ||--o{ purchase_return_line : has
  purchase_line ||--o{ purchase_return_line : "returned from"
  purchase_return ||--o{ purchase_return_settlement : "settled by"
  purchase_return_settlement |o--o| supplier_payment : "adjustment writes"
  branch ||--o{ cash_register : "shift at"
  user ||--o{ cash_register : "opens, closes"
  cash_register ||--o{ sale : records
  agent ||--o{ sale : "commission on"
  sale ||--o{ sale_line : has
  sale_line ||--o{ sale_allocation : "lot allocation"
  sale ||--o{ sale_payment : "paid by"
  cash_register ||--o{ sale_payment : "taken in"
  batch ||--o{ sale_allocation : "sold from"
  sale ||--o{ sale_return : reversed
  cash_register ||--o{ cash_movement : has
  transfer ||--o{ transfer_line : has
  adjustment ||--o{ adjustment_line : has
  expense }o--|| expense_category : in
```

Invariants: money = bigint poisha; quantity = integer stock units (D35); `stock_movement` is the
authoritative ledger (append-only), `stock_balance` is a cache reconciled against it;
`sale` has unique `(organization_id, invoice_no)`; a retried posting is recognised by the shared
`idempotency_key` table (D38);
posted documents are immutable; reversals are linked compensating rows.
A received `purchase` and its lines are refused any change by database triggers (D39);
`purchase.total = subtotal − discount_amount` and `purchase_line.quantity = entered_quantity × pack_quantity`
are CHECK constraints.
`supplier_payment` is append-only by trigger (D43): a payment has a positive amount, a reversal a negative
one and a unique `reverses_id`; paid and due of a purchase are sums over it and are stored nowhere else.
`purchase_return`, its lines and its settlements are append-only by trigger (D47, D49); a return's `total`
must equal the sum of its lines when the transaction commits; a settlement with method `return_credit` must
point at its `supplier_payment` row and no other settlement may.
`cash_register` (D55, D56) is one user's shift at one branch: a partial unique index allows one open row
per user and organization; a trigger allows exactly one change, the closing, which must leave the opening
figures as they were; a closed row is refused every change and no row is ever deleted. CHECK constraints
keep an open row free of closing figures and a closed row complete. `expected_cash` is stored at closing. A closed row with
`counted_cash < expected_cash` must carry a `closing_note` (CHECK, migration 0013).
`sale`, `sale_line`, `sale_allocation` and `sale_payment` (D58–D63, migration 0014) are append-only by
trigger. CHECK constraints keep `sale.total = subtotal − discount_amount`, the discount shapes, change only
with cash tendered, `sale_line.quantity = entered_quantity × pack_quantity` and
`line_total = quantity × unit_price − discount_amount`, and keep `return_credit` out of sale payments.
Deferred constraint triggers check at commit that a sale's subtotal equals the sum of its lines (at least
one), every line is fully allocated to batches of its own product, and the payments are not above the
total. `sale_line` keeps the product name, unit name, pack size and list price as they were at posting;
`sale_allocation` keeps the batch cost. `sale.agent_id` with `agent_commission_bp` (D69, migration 0015) names a commission agent of the same organization and the percentage of that moment; both are set or both are null (CHECK), and the foreign key refuses deleting such an agent. Stock leaves through `stock_movement` type `sale`.
`opening_balance` (D110), `customer_payment_opening`, `advance_refund` and `advance_refund_source` (D111, migration 0021) are append-only by trigger. A reversal is the exact opposite of its opening balance; at commit an opening
balance may not be overpaid, a customer payment may not be spent beyond its amount (sales, opening balances and
advance refunds together), and an advance refund must equal its sources. `supplier_payment` points to a purchase or
to an opening balance, never both, and to the cash register the money came from, if any (D112).
`stock_transfer` and `stock_transfer_line` (D114, D115), `stock_adjustment` and `stock_adjustment_line` (D117, migration 0022): triggers allow only the steps of each state, lines are fixed once a transfer is sent or an adjustment is decided, and a deferred check compares them with `stock_movement` (`transfer_id`, `adjustment_id`) at commit. `product_position` (D119) holds rack, row and position per product and location.
