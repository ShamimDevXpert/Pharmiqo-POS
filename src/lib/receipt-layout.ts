/** What a receipt shows around the sale; a business without a layout of its own uses these. */
export const RECEIPT_FLAGS = [
  "showBangla",
  "showTaxNumber",
  "showLicense",
  "showCustomerMobile",
  "showSeller",
  "showLots",
  "showWords",
] as const;
export type ReceiptFlag = (typeof RECEIPT_FLAGS)[number];
export type ReceiptLayout = Record<ReceiptFlag, boolean> & {
  headerText: string | null;
  footerText: string | null;
};
export const DEFAULT_RECEIPT_LAYOUT: ReceiptLayout = {
  headerText: null,
  footerText: null,
  showBangla: true,
  showTaxNumber: true,
  showLicense: true,
  showCustomerMobile: true,
  showSeller: true,
  showLots: true,
  showWords: true,
};
export type ReceiptBusiness = {
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  taxNumber: string | null;
  licenseNo: string | null;
};
export type Paper = "80mm" | "a4";
export type ReceiptSetup = {
  layout: ReceiptLayout;
  business: ReceiptBusiness;
  /** The location's default printer; null when none is set up. */
  printer: { name: string; paper: Paper; autoPrint: boolean } | null;
};
