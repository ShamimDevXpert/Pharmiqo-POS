import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { DEFAULT_RECEIPT_LAYOUT, type Paper, type ReceiptSetup } from "@/lib/receipt-layout";
import { getDb } from "@/server/db/client";
import { branch, businessSetting, invoiceLayout, receiptPrinter } from "@/server/db/schema";

/** How a location prints: its layout (else the business's default), details and printer. */
export async function receiptSetup(org: string, branchId: string): Promise<ReceiptSetup> {
  const db = getDb();
  const [[business], [layout], [printer]] = await Promise.all([
    db
      .select({
        address: businessSetting.address,
        phone: businessSetting.phone,
        email: businessSetting.email,
        website: businessSetting.website,
        taxNumber: businessSetting.taxNumber,
        licenseNo: businessSetting.licenseNo,
      })
      .from(businessSetting)
      .where(eq(businessSetting.organizationId, org)),
    db
      .select({
        headerText: invoiceLayout.headerText,
        footerText: invoiceLayout.footerText,
        showBangla: invoiceLayout.showBangla,
        showTaxNumber: invoiceLayout.showTaxNumber,
        showLicense: invoiceLayout.showLicense,
        showCustomerMobile: invoiceLayout.showCustomerMobile,
        showSeller: invoiceLayout.showSeller,
        showLots: invoiceLayout.showLots,
        showWords: invoiceLayout.showWords,
      })
      .from(invoiceLayout)
      .innerJoin(
        branch,
        and(eq(branch.id, branchId), eq(branch.organizationId, invoiceLayout.organizationId)),
      )
      .where(
        and(
          eq(invoiceLayout.organizationId, org),
          sql`(${invoiceLayout.id} = ${branch.invoiceLayoutId} or (${branch.invoiceLayoutId} is null and ${invoiceLayout.isDefault}))`,
        ),
      ),
    db
      .select({
        name: receiptPrinter.name,
        paper: receiptPrinter.paper,
        autoPrint: receiptPrinter.autoPrint,
      })
      .from(receiptPrinter)
      .where(
        and(
          eq(receiptPrinter.organizationId, org),
          eq(receiptPrinter.branchId, branchId),
          eq(receiptPrinter.isDefault, true),
        ),
      ),
  ]);
  return {
    layout: layout ?? DEFAULT_RECEIPT_LAYOUT,
    business: business ?? {
      address: null,
      phone: null,
      email: null,
      website: null,
      taxNumber: null,
      licenseNo: null,
    },
    printer: printer ? { ...printer, paper: printer.paper as Paper } : null,
  };
}
