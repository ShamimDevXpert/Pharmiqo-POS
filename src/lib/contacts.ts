import { businessDate, formatDisplayDate } from "@/lib/dates";

/** "30 Days" / "2 Months" / "" (V01 Pay term column). */
export function payTermText(value: number | null, unit: "days" | "months" | null): string {
  if (value === null || unit === null) return "";
  return `${value} ${unit === "days" ? (value === 1 ? "Day" : "Days") : value === 1 ? "Month" : "Months"}`;
}

/** "Added On" as DD-MM-YYYY in the business time zone. */
export function addedOn(iso: string): string {
  return formatDisplayDate(businessDate(new Date(iso)));
}
