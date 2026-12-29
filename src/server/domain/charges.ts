import "server-only";
import { and, asc, eq } from "drizzle-orm";
import type { Charges } from "@/lib/charges";
import { AuthError, type StaffContext } from "@/server/auth/context";
import type { getDb } from "@/server/db/client";
import { businessSetting, taxRate } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";
import type { Tx } from "@/server/domain/stock";

type Reader = Tx | ReturnType<typeof getDb>;
export type TaxOption = { id: string; name: string; rateBp: number };

/** What the counter needs to work out a total: the taxes in use, the default and the rounding. */
export type ChargeOptions = {
  taxRates: TaxOption[];
  defaultTaxId: string | null;
  roundTo: number;
};

export async function chargeOptions(db: Reader, org: string): Promise<ChargeOptions> {
  // One after the other: a transaction has a single connection.
  const [s] = await db
    .select({ defaultTaxId: businessSetting.defaultTaxId, roundTo: businessSetting.roundTo })
    .from(businessSetting)
    .where(eq(businessSetting.organizationId, org));
  const taxRates = await db
    .select({ id: taxRate.id, name: taxRate.name, rateBp: taxRate.rateBp })
    .from(taxRate)
    .where(and(eq(taxRate.organizationId, org), eq(taxRate.isActive, true)))
    .orderBy(asc(taxRate.name));
  return { taxRates, defaultTaxId: s?.defaultTaxId ?? null, roundTo: s?.roundTo ?? 0 };
}

/** The columns every document with charges keeps (a copy of the tax as it was). */
export type ChargeSnapshot = {
  taxRateId: string | null;
  taxName: string | null;
  taxRateBp: number;
  shippingNote: string | null;
};

const badTax = () =>
  new DomainError(422, "VALIDATION", "Some fields are invalid.", [
    { path: "taxRateId", message: "Choose a tax rate that is in use" },
  ]);

/**
 * D100: the charges of a sale. Left out, the tax is the business's default; another one (or none)
 * is as much a change of price as D59, so it needs the same permission. The rounding is the
 * business's own setting.
 */
export async function saleCharges(
  tx: Tx,
  ctx: StaffContext,
  input: { taxRateId?: string | null; shippingAmount: number; shippingNote: string | null },
): Promise<{ charges: Charges; snapshot: ChargeSnapshot }> {
  const options = await chargeOptions(tx, ctx.organization.id);
  const wanted = input.taxRateId === undefined ? options.defaultTaxId : input.taxRateId;
  if (wanted !== options.defaultTaxId && !ctx.permissions.has("sales.price")) {
    throw new AuthError(403, "TAX_NOT_ALLOWED", "You are not allowed to change the tax of a sale.");
  }
  const tax = wanted ? options.taxRates.find((x) => x.id === wanted) : null;
  if (tax === undefined) throw badTax();
  return {
    charges: {
      taxRateBp: tax?.rateBp ?? 0,
      shippingAmount: input.shippingAmount,
      roundTo: options.roundTo,
    },
    snapshot: {
      taxRateId: tax?.id ?? null,
      taxName: tax?.name ?? null,
      taxRateBp: tax?.rateBp ?? 0,
      shippingNote: input.shippingNote,
    },
  };
}

/** The charges of a purchase, as they stand on the supplier's invoice (D101). */
export async function purchaseCharges(
  tx: Tx,
  org: string,
  input: {
    taxRateId: string | null;
    shippingAmount: number;
    shippingNote: string | null;
    roundOff: number;
  },
): Promise<{ charges: Charges; snapshot: ChargeSnapshot }> {
  let tax: TaxOption | null = null;
  if (input.taxRateId) {
    const [found] = await tx
      .select({ id: taxRate.id, name: taxRate.name, rateBp: taxRate.rateBp })
      .from(taxRate)
      .where(
        and(
          eq(taxRate.organizationId, org),
          eq(taxRate.id, input.taxRateId),
          eq(taxRate.isActive, true),
        ),
      )
      .for("share");
    if (!found) throw badTax();
    tax = found;
  }
  return {
    charges: {
      taxRateBp: tax?.rateBp ?? 0,
      shippingAmount: input.shippingAmount,
      roundOff: input.roundOff,
    },
    snapshot: {
      taxRateId: tax?.id ?? null,
      taxName: tax?.name ?? null,
      taxRateBp: tax?.rateBp ?? 0,
      shippingNote: input.shippingNote,
    },
  };
}
