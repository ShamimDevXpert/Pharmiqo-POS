import "server-only";
import { and, eq } from "drizzle-orm";
import type { PositionParts } from "@/lib/stock-documents";
import type { PositionInput } from "@/lib/validation/stock-documents";
import type { StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { product, productPosition } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";
import { audit, changedFields, invalid } from "@/server/domain/records";
import { forbidden, worksAt } from "@/server/domain/stock-lots";

export type BranchPosition = PositionParts & { branchId: string; branchName: string };

/** D119: where the product stands at each location the reader works in. */
export async function productPositions(
  ctx: StaffContext,
  productId: string,
): Promise<BranchPosition[]> {
  const rows = await getDb()
    .select()
    .from(productPosition)
    .where(
      and(
        eq(productPosition.productId, productId),
        eq(productPosition.organizationId, ctx.organization.id),
      ),
    );
  return ctx.branches.map((b) => {
    const r = rows.find((x) => x.branchId === b.id);
    return {
      branchId: b.id,
      branchName: b.name,
      rack: r?.rack ?? null,
      rowName: r?.rowName ?? null,
      position: r?.position ?? null,
    };
  });
}

/** Sets the rack, row and position at one location; all three empty removes them. */
export async function setPosition(ctx: StaffContext, productId: string, input: PositionInput) {
  if (!ctx.permissions.has("catalog.manage")) throw forbidden();
  if (!worksAt(ctx, input.branchId)) {
    throw invalid("branchId", "Choose a business location you work in");
  }
  const org = ctx.organization.id;
  const { branchId, ...next } = input;
  await getDb().transaction(async (tx) => {
    // The product row takes two people changing the same place in turn.
    const [p] = await tx
      .select({ id: product.id })
      .from(product)
      .where(and(eq(product.id, productId), eq(product.organizationId, org)))
      .for("update");
    if (!p) throw new DomainError(404, "NOT_FOUND", "Product not found.");
    const at = and(
      eq(productPosition.productId, productId),
      eq(productPosition.branchId, branchId),
    );
    const [old] = await tx.select().from(productPosition).where(at);
    const before = {
      rack: old?.rack ?? null,
      rowName: old?.rowName ?? null,
      position: old?.position ?? null,
    };
    if (!changedFields(before, next, ["rack", "rowName", "position"]).length) return;
    if (!next.rack && !next.rowName && !next.position) {
      await tx.delete(productPosition).where(at);
    } else {
      await tx
        .insert(productPosition)
        .values({ organizationId: org, productId, branchId, ...next })
        .onConflictDoUpdate({
          target: [productPosition.productId, productPosition.branchId],
          set: { ...next, updatedAt: new Date() },
        });
    }
    await audit(
      tx,
      ctx,
      "product.position_set",
      "product",
      productId,
      { before, after: next },
      branchId,
    );
  });
  return { productId, branchId, ...next };
}
