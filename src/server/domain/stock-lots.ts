import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { businessDate } from "@/lib/dates";
import { productLabel } from "@/lib/products";
import { expiryState, type ExpiryState } from "@/lib/stock";
import { MAX_DOCUMENT_LINES, positionText } from "@/lib/stock-documents";
import type { LotSearchQuery } from "@/lib/validation/stock-documents";
import { AuthError, type StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { DomainError } from "@/server/domain/errors";
import { like, type Tx } from "@/server/domain/records";
import { expiryAlertDays } from "@/server/domain/settings";

/** The parts stock transfers and stock adjustments share: finding lots and checking them. */

export const forbidden = () =>
  new AuthError(403, "FORBIDDEN", "You do not have permission to do that.");
export const worksAt = (ctx: StaffContext, branchId: string) =>
  ctx.branches.some((b) => b.id === branchId);
export const uuids = (ids: string[]): SQL =>
  ids.length
    ? sql`(${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`
    : sql`(null)`;

export type LotOption = {
  batchId: string;
  productId: string;
  productName: string;
  genericName: string | null;
  sku: string;
  unitName: string;
  lotNumber: string | null;
  expiryDate: string | null;
  expiry: ExpiryState;
  /** On the shelf at the location now, stock units. */
  quantity: number;
  position: string | null;
  /** The search text is exactly this product's barcode or SKU. */
  exact: boolean;
};
type LotRow = {
  batch_id: string;
  product_id: string;
  name: string;
  strength: string | null;
  generic_name: string | null;
  sku: string;
  unit_name: string;
  lot_number: string | null;
  expiry_date: string | null;
  quantity: number;
  rack: string | null;
  row_name: string | null;
  position: string | null;
  rack_location: string | null;
  exact: boolean;
};
const LOT = (
  q: string,
) => sql`select sb.batch_id, p.id product_id, p.name, p.strength, p.generic_name, p.sku,
    u.name unit_name, b.lot_number, b.expiry_date::text expiry_date, sb.quantity,
    pp.rack, pp.row_name, pp.position, p.rack_location,
    (lower(p.sku) = lower(${q}) or exists (select 1 from product_barcode k where k.product_id = p.id and lower(k.code) = lower(${q}))) exact
  from stock_balance sb
  join batch b on b.id = sb.batch_id
  join product p on p.id = sb.product_id
  join unit u on u.id = p.unit_id
  left join product_position pp on pp.product_id = p.id and pp.branch_id = sb.branch_id`;

const toOption = (r: LotRow, today: string, soonDays: number): LotOption => ({
  batchId: r.batch_id,
  productId: r.product_id,
  productName: productLabel({ name: r.name, strength: r.strength }),
  genericName: r.generic_name,
  sku: r.sku,
  unitName: r.unit_name,
  lotNumber: r.lot_number,
  expiryDate: r.expiry_date,
  expiry: expiryState(r.expiry_date, today, soonDays),
  quantity: r.quantity,
  position: positionText(
    { rack: r.rack, rowName: r.row_name, position: r.position },
    r.rack_location,
  ),
  exact: r.exact,
});

/**
 * Lots of one location, first to expire first. A transfer is offered what may still be sold, a
 * decrease everything on the shelf, an increase also the lots that have run out there.
 */
export async function searchLots(
  ctx: StaffContext,
  q: LotSearchQuery,
): Promise<{ items: LotOption[] }> {
  const may =
    q.use === "transfer"
      ? ctx.permissions.has("transfers.create")
      : ctx.permissions.has("adjustments.create");
  if (!may) throw forbidden();
  if (!worksAt(ctx, q.branchId) || (!q.q && q.expired === "0")) return { items: [] };
  const org = ctx.organization.id;
  const today = businessDate(new Date());
  const where: SQL[] = [sql`sb.organization_id = ${org}`, sql`sb.branch_id = ${q.branchId}`];
  if (q.use !== "increase") where.push(sql`sb.quantity > 0`);
  if (q.use === "transfer") {
    where.push(sql`(b.expiry_date is null or b.expiry_date > ${today}::date)`);
  }
  if (q.expired === "1") where.push(sql`b.expiry_date <= ${today}::date`, sql`sb.quantity > 0`);
  if (q.q) {
    const text = like(q.q);
    where.push(sql`(concat_ws(' ', p.name, p.strength) ilike ${text} or p.generic_name ilike ${text}
      or p.sku ilike ${text} or b.lot_number ilike ${text}
      or exists (select 1 from product_barcode k where k.product_id = p.id and k.code ilike ${text}))`);
  }
  const rows = await getDb().execute<LotRow>(sql`${LOT(q.q)}
    where ${sql.join(where, sql` and `)}
    order by exact desc, (sb.quantity > 0) desc, lower(p.name), p.id, b.expiry_date nulls last, b.created_at, b.id
    limit ${q.expired === "1" ? MAX_DOCUMENT_LINES : 20}`);
  const soonDays = await expiryAlertDays(org);
  return { items: rows.map((r) => toOption(r, today, soonDays)) };
}

/** The named lots as they are at the location now, for the edit form. */
export async function lotsAt(
  ctx: StaffContext,
  branchId: string,
  batchIds: string[],
): Promise<LotOption[]> {
  if (!batchIds.length || !worksAt(ctx, branchId)) return [];
  const rows = await getDb().execute<LotRow>(sql`${LOT("")}
    where sb.organization_id = ${ctx.organization.id} and sb.branch_id = ${branchId}
      and sb.batch_id in ${uuids(batchIds)}`);
  const soonDays = await expiryAlertDays(ctx.organization.id);
  const today = businessDate(new Date());
  return rows.map((r) => toOption(r, today, soonDays));
}

export type DocumentLine = { batchId: string; quantity: number };
export type CheckedLine = DocumentLine & { productId: string; unitCost: number };
type Rule = {
  /** The units have to be on the shelf. */
  onHand: boolean;
  expiry?: "refuse" | "require";
};

/**
 * Lines against the lots as they are now. `entered` reports a problem on the line of the form;
 * `saved` in one sentence, because a document that is sent or approved has no form on the screen.
 */
export async function checkLines(
  tx: Tx,
  org: string,
  branchId: string,
  lines: DocumentLine[],
  rule: Rule,
  as: "entered" | "saved",
): Promise<CheckedLine[]> {
  const rows = await tx.execute<{
    batch_id: string;
    product_id: string;
    unit_cost: string;
    quantity: number;
    lot_number: string | null;
    expired: boolean | null;
    name: string;
    strength: string | null;
  }>(sql`select sb.batch_id, sb.product_id, b.unit_cost::text unit_cost, sb.quantity, b.lot_number,
      b.expiry_date <= ${businessDate(new Date())}::date expired, p.name, p.strength
    from stock_balance sb join batch b on b.id = sb.batch_id join product p on p.id = sb.product_id
    where sb.organization_id = ${org} and sb.branch_id = ${branchId}
      and sb.batch_id in ${uuids(lines.map((l) => l.batchId))}`);
  const lots = new Map(rows.map((r) => [r.batch_id, r]));
  const problems: { path: string; message: string; name: string }[] = [];
  const checked = lines.map((l, i): CheckedLine => {
    const lot = lots.get(l.batchId);
    const bad = (message: string) =>
      problems.push({
        path: `lines.${i}.quantity`,
        message,
        name: lot
          ? [productLabel(lot), lot.lot_number && `lot ${lot.lot_number}`]
              .filter(Boolean)
              .join(", ")
          : `Line ${i + 1}`,
      });
    if (!lot) bad("This lot was never at this location");
    else if (rule.expiry === "refuse" && lot.expired) bad("This lot has expired");
    else if (rule.expiry === "require" && !lot.expired) bad("This lot has not expired");
    else if (rule.onHand && l.quantity > lot.quantity) bad(`Only ${lot.quantity} are in stock`);
    return { ...l, productId: lot?.product_id ?? "", unitCost: Number(lot?.unit_cost ?? 0) };
  });
  if (problems.length) {
    if (as === "entered") {
      throw new DomainError(422, "VALIDATION", "Some fields are invalid.", problems);
    }
    const first = problems
      .slice(0, 3)
      .map((p) => `${p.name}: ${p.message}.`)
      .join(" ");
    const more = problems.length > 3 ? ` And ${problems.length - 3} more.` : "";
    throw new DomainError(409, "LINES_NOT_POSSIBLE", `${first}${more}`);
  }
  return checked;
}
