import "server-only";
import { sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { StaffContext } from "@/server/auth/context";
import type { getDb } from "@/server/db/client";
import { auditEvent, documentSequence } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";

/** Small pieces every simple list of records (settings and later modules) needs. */
export type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

export const like = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** True while the row is still the one the user saw (optimistic lock). */
export const unchangedSince = (column: AnyColumn, expected: string): SQL =>
  sql`date_trunc('milliseconds', ${column}) = ${new Date(expected).toISOString()}::timestamptz`;

export const stale = () =>
  new DomainError(409, "STALE", "Someone else changed this. Reload and try again.");

export const invalid = (path: string, message: string) =>
  new DomainError(422, "VALIDATION", "Some fields are invalid.", [{ path, message }]);

/** Did the database refuse because of this SQLSTATE (and, if given, this constraint)? */
export function violates(err: unknown, code: "23505" | "23503", constraint?: string): boolean {
  const e = err as { code?: string; constraint_name?: string; cause?: unknown } | null;
  if (e?.code === code && (!constraint || e.constraint_name === constraint)) return true;
  return e?.cause ? violates(e.cause, code, constraint) : false;
}

export async function audit(
  tx: Tx,
  ctx: StaffContext,
  action: string,
  entityType: string,
  entityId: string,
  data: Record<string, unknown>,
  branchId: string | null = null,
) {
  await tx.insert(auditEvent).values({
    organizationId: ctx.organization.id,
    branchId,
    actorUserId: ctx.user.id,
    action,
    entityType,
    entityId,
    data,
  });
}

/** The next number of a yearly document series; the sequence row takes concurrent callers in turn. */
export async function nextNumber(tx: Tx, org: string, kind: string, year: number) {
  const [r] = await tx
    .insert(documentSequence)
    .values({ organizationId: org, kind, year, lastNumber: 1 })
    .onConflictDoUpdate({
      target: [documentSequence.organizationId, documentSequence.kind, documentSequence.year],
      set: { lastNumber: sql`${documentSequence.lastNumber} + 1` },
    })
    .returning({ n: documentSequence.lastNumber });
  return r!.n;
}

/** Which of these fields differ. */
export function changedFields<T extends object>(before: T, after: T, fields: (keyof T)[]) {
  return fields.filter((f) => before[f] !== after[f]);
}
