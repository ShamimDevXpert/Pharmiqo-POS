import { isValidIsoDate } from "@/lib/dates";

export const MAX_OPENING_LINES = 20;
export const MAX_LINE_QUANTITY = 1_000_000;
/** A batch that expires within this many days is flagged "expires soon"; set in Settings. */
export const EXPIRY_SOON_DAYS = 90;

/**
 * Expiry as typed at the counter → ISO date. Accepts DD-MM-YYYY and, as printed on most
 * medicine packs, MM-YYYY (the last day of that month). Separators: - / . or space.
 */
export function parseExpiryInput(text: string): string {
  const parts = text.trim().split(/[-/.\s]+/);
  if (parts.length === 3 && /^\d{1,2}$/.test(parts[0]!) && /^\d{1,2}$/.test(parts[1]!)) {
    const iso = `${year(parts[2]!)}-${parts[1]!.padStart(2, "0")}-${parts[0]!.padStart(2, "0")}`;
    if (!isValidIsoDate(iso)) throw new RangeError("That date does not exist");
    return iso;
  }
  if (parts.length === 2 && /^\d{1,2}$/.test(parts[0]!)) {
    const y = year(parts[1]!);
    const month = Number(parts[0]);
    if (month < 1 || month > 12) throw new RangeError("That month does not exist");
    const lastDay = new Date(Date.UTC(Number(y), month, 0)).getUTCDate();
    return `${y}-${String(month).padStart(2, "0")}-${lastDay}`;
  }
  throw new RangeError("Use DD-MM-YYYY or MM-YYYY");
}

function year(text: string): string {
  if (!/^\d{4}$/.test(text) || Number(text) < 2000 || Number(text) > 2100) {
    throw new RangeError("Use a four-digit year from 2000 to 2100");
  }
  return text;
}

export type ExpiryState = "none" | "expired" | "soon" | "ok";

/**
 * State of an expiry date on business day `today` (both ISO dates). Q4 / D62: a batch is expired
 * from the morning of its expiry date, the same cutoff a sale uses (`isSellable`).
 */
export function expiryState(
  expiryDate: string | null,
  today: string,
  soonDays: number = EXPIRY_SOON_DAYS,
): ExpiryState {
  if (expiryDate === null) return "none";
  if (expiryDate <= today) return "expired";
  const days =
    (Date.parse(`${expiryDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
  return days <= soonDays ? "soon" : "ok";
}
