/** Business timezone for every branch at launch (decision D06). */
export const BUSINESS_TZ = "Asia/Dhaka";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DISPLAY_DATE = /^(\d{2})-(\d{2})-(\d{4})$/;

/** Calendar date (YYYY-MM-DD) of an instant in the business timezone. */
export function businessDate(instant: Date, timeZone: string = BUSINESS_TZ): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** "2026-12-14" → "14-12-2026" */
export function formatDisplayDate(isoDate: string): string {
  const m = ISO_DATE.exec(isoDate);
  if (!m || !isValidIsoDate(isoDate)) throw new RangeError(`Invalid date: ${isoDate}`);
  return `${m[3]}-${m[2]}-${m[1]}`;
}

/** "14-12-2026" → "2026-12-14"; rejects impossible dates such as 31-02-2026. */
export function parseDisplayDate(display: string): string {
  const m = DISPLAY_DATE.exec(display.trim());
  if (!m) throw new RangeError("Use the format DD-MM-YYYY");
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  if (!isValidIsoDate(iso)) throw new RangeError("That date does not exist");
  return iso;
}

export function isValidIsoDate(isoDate: string): boolean {
  const m = ISO_DATE.exec(isoDate);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** "14-12-2026 09:05 PM" for an instant, in the business timezone. */
export function formatDisplayDateTime(instant: Date, timeZone: string = BUSINESS_TZ): string {
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(instant);
  return `${formatDisplayDate(businessDate(instant, timeZone))} ${time}`;
}

/** The ISO date `days` calendar days after (or, when negative, before) an ISO date. */
export function shiftIsoDate(iso: string, days: number): string {
  if (!isValidIsoDate(iso)) throw new RangeError(`Invalid date: ${iso}`);
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}
