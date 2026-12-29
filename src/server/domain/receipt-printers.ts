import "server-only";
import { and, asc, count, desc, eq, ilike, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import type { Paper } from "@/lib/receipt-layout";
import type {
  ReceiptPrinterInput,
  SettingsListQuery,
  UpdateReceiptPrinterInput,
} from "@/lib/validation/settings";
import { requireBranch, type StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { branch, receiptPrinter } from "@/server/db/schema";
import { DomainError } from "./errors";
import { audit, changedFields, like, stale, unchangedSince, violates, type Tx } from "./records";

const cols = {
  id: receiptPrinter.id,
  branchId: receiptPrinter.branchId,
  branchName: branch.name,
  name: receiptPrinter.name,
  paper: sql<Paper>`${receiptPrinter.paper}`,
  autoPrint: receiptPrinter.autoPrint,
  isDefault: receiptPrinter.isDefault,
  updatedAt: receiptPrinter.updatedAt,
};
const out = <T extends { updatedAt: Date }>(r: T) => ({
  ...r,
  updatedAt: r.updatedAt.toISOString(),
});
/** Only printers of the locations this person works at. */
const mine = (ctx: StaffContext): SQL[] => [
  eq(receiptPrinter.organizationId, ctx.organization.id),
  inArray(
    receiptPrinter.branchId,
    ctx.branches.map((b) => b.id),
  ),
];

export async function listReceiptPrinters(
  ctx: StaffContext,
  q: SettingsListQuery,
  opts: { all?: boolean } = {},
) {
  const where = mine(ctx);
  if (q.q) {
    where.push(or(ilike(receiptPrinter.name, like(q.q)), ilike(branch.name, like(q.q)))!);
  }
  const base = getDb()
    .select(cols)
    .from(receiptPrinter)
    .innerJoin(branch, eq(branch.id, receiptPrinter.branchId))
    .where(and(...where))
    .orderBy(
      (q.dir === "desc" ? desc : asc)(sql`lower(${receiptPrinter.name})`),
      asc(receiptPrinter.id),
    );
  const items = opts.all
    ? await base.limit(10000)
    : await base.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const [n] = await getDb()
    .select({ n: count() })
    .from(receiptPrinter)
    .innerJoin(branch, eq(branch.id, receiptPrinter.branchId))
    .where(and(...where));
  return { items: items.map(out), total: n?.n ?? 0, page: q.page, pageSize: q.pageSize };
}

export async function getReceiptPrinter(ctx: StaffContext, id: string) {
  const [r] = await getDb()
    .select(cols)
    .from(receiptPrinter)
    .innerJoin(branch, eq(branch.id, receiptPrinter.branchId))
    .where(and(eq(receiptPrinter.id, id), ...mine(ctx)));
  if (!r) throw new DomainError(404, "NOT_FOUND", "Receipt printer not found.");
  return out(r);
}

function taken(err: unknown): never {
  if (violates(err, "23505", "receipt_printer_branch_name_uq")) {
    throw new DomainError(409, "NAME_TAKEN", "This location already has a printer of that name.", [
      { path: "name", message: "This name is already used" },
    ]);
  }
  throw err;
}

const values = (i: ReceiptPrinterInput) => ({
  branchId: i.branchId,
  name: i.name,
  paper: i.paper,
  autoPrint: i.autoPrint,
  isDefault: i.isDefault,
});

/** One default per location: the last one chosen wins. The location row serialises the change. */
async function clearDefault(tx: Tx, branchId: string, exceptId?: string) {
  await tx
    .select({ id: branch.id })
    .from(branch)
    .where(eq(branch.id, branchId))
    .for("no key update");
  await tx
    .update(receiptPrinter)
    .set({ isDefault: false })
    .where(
      and(
        eq(receiptPrinter.branchId, branchId),
        eq(receiptPrinter.isDefault, true),
        ...(exceptId ? [ne(receiptPrinter.id, exceptId)] : []),
      ),
    );
}

export async function createReceiptPrinter(ctx: StaffContext, input: ReceiptPrinterInput) {
  requireBranch(ctx, input.branchId);
  const id = await getDb()
    .transaction(async (tx) => {
      if (input.isDefault) await clearDefault(tx, input.branchId);
      const [r] = await tx
        .insert(receiptPrinter)
        .values({ organizationId: ctx.organization.id, ...values(input) })
        .returning({ id: receiptPrinter.id });
      if (!r) throw new Error("Receipt printer insert failed");
      await audit(tx, ctx, "receipt_printer.created", "receipt_printer", r.id, values(input));
      return r.id;
    })
    .catch(taken);
  return getReceiptPrinter(ctx, id);
}

export async function updateReceiptPrinter(
  ctx: StaffContext,
  id: string,
  input: UpdateReceiptPrinterInput,
) {
  const before = await getReceiptPrinter(ctx, id);
  requireBranch(ctx, input.branchId);
  const next = values(input);
  await getDb()
    .transaction(async (tx) => {
      if (next.isDefault) await clearDefault(tx, next.branchId, id);
      const [r] = await tx
        .update(receiptPrinter)
        .set(next)
        .where(
          and(
            eq(receiptPrinter.id, id),
            eq(receiptPrinter.organizationId, ctx.organization.id),
            unchangedSince(receiptPrinter.updatedAt, input.expectedUpdatedAt),
          ),
        )
        .returning({ id: receiptPrinter.id });
      if (!r) throw stale();
      const fields = changedFields<typeof next>(before, next, [
        "branchId",
        "name",
        "paper",
        "autoPrint",
        "isDefault",
      ]);
      if (fields.length) {
        await audit(tx, ctx, "receipt_printer.updated", "receipt_printer", id, { fields });
      }
    })
    .catch(taken);
  return getReceiptPrinter(ctx, id);
}

export async function deleteReceiptPrinter(ctx: StaffContext, id: string) {
  const current = await getReceiptPrinter(ctx, id);
  await getDb().transaction(async (tx) => {
    await tx
      .delete(receiptPrinter)
      .where(
        and(eq(receiptPrinter.id, id), eq(receiptPrinter.organizationId, ctx.organization.id)),
      );
    await audit(tx, ctx, "receipt_printer.deleted", "receipt_printer", id, {
      name: current.name,
      branchId: current.branchId,
    });
  });
}
