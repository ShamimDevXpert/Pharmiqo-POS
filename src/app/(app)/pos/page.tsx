import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { PosScreen } from "@/components/pos/pos-screen";
import { businessDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { localName } from "@/lib/i18n/locale";
import { requireStaff } from "@/server/auth/page-guard";
import { posCustomers, posOptions, posProducts } from "@/server/domain/pos";
import { expiryAlertDays } from "@/server/domain/settings";
import { currentRegister } from "@/server/domain/registers";
import { receiptSetup } from "@/server/domain/receipt-setup";
import { chargeOptions } from "@/server/domain/charges";
import { getDb } from "@/server/db/client";
import { suspendedSales } from "@/server/domain/sale-drafts";
import { canChangePrice, canChooseLot, canDiscount, canSell } from "@/server/domain/sales";

export const metadata: Metadata = { title: "POS" };
export const dynamic = "force-dynamic";

/** The counter (D66): sells from the location of the user's open register. */
export default async function Page(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const open = (await props.searchParams).open;
  const ctx = await requireStaff();
  if (!canSell(ctx)) return <Forbidden />;
  const register = await currentRegister(ctx);
  if (!register) {
    return (
      <div className="mx-auto flex max-w-xl flex-col gap-4">
        <h1 className="text-2xl font-semibold text-navy">{t("pos.title")}</h1>
        <div className="rounded-xl border border-line bg-white p-5 shadow-sm">
          <p id="pos-no-register" className="text-sm">
            {t("pos.noRegister")}
          </p>
          <Link
            href="/registers/current"
            className="mt-4 inline-flex h-11 items-center rounded-md bg-navy px-4 text-sm font-semibold text-white hover:bg-slate-800"
          >
            {t("pos.openRegister")}
          </Link>
        </div>
      </div>
    );
  }
  const [options, products, customers, suspended, charges, setup, alertDays] = await Promise.all([
    posOptions(ctx),
    posProducts(ctx, { q: "", category: null, brand: null, limit: 24 }),
    posCustomers(ctx, { q: "", limit: 1 }),
    suspendedSales(ctx),
    chargeOptions(getDb(), ctx.organization.id),
    receiptSetup(ctx.organization.id, register.branchId),
    expiryAlertDays(ctx.organization.id),
  ]);
  const place = ctx.branches.find((b) => b.id === register.branchId);
  const walkIn = customers.items.find((c) => c.isDefault);
  // Every business has its Walk-in Customer; without it nothing can be sold for cash.
  if (!walkIn) throw new Error("The Walk-in Customer is missing");
  return (
    <PosScreen
      register={{ id: register.id, branchName: place ? localName(place) : register.branchName }}
      otherBranch={
        ctx.currentBranch && ctx.currentBranch.id !== register.branchId
          ? localName(ctx.currentBranch)
          : null
      }
      walkIn={walkIn}
      agents={options.agents}
      categories={options.categories}
      brands={options.brands}
      products={products.items}
      canPrice={canChangePrice(ctx)}
      charges={charges}
      expiryAlertDays={alertDays}
      printer={setup.printer}
      canDiscount={canDiscount(ctx)}
      canChooseLot={canChooseLot(ctx)}
      today={businessDate(new Date())}
      suspendedCount={suspended.length}
      openDraftId={typeof open === "string" && /^[0-9a-f-]{36}$/i.test(open) ? open : null}
    />
  );
}
