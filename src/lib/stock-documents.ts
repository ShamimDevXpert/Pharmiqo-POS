/** Shared by stock transfers (D114) and stock adjustments (D117). */
export const MAX_DOCUMENT_LINES = 100;

export const TRANSFER_STATUSES = ["pending", "in_transit", "received", "cancelled"] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

export const ADJUSTMENT_STATUSES = ["pending", "applied", "rejected", "withdrawn"] as const;
export type AdjustmentStatus = (typeof ADJUSTMENT_STATUSES)[number];
export const ADJUSTMENT_DIRECTIONS = ["increase", "decrease"] as const;
export type AdjustmentDirection = (typeof ADJUSTMENT_DIRECTIONS)[number];
export const ADJUSTMENT_REASONS = [
  "expired",
  "damaged",
  "lost",
  "found",
  "count",
  "other",
] as const;
export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number];

/** Which reasons go with which direction; the database holds the same rule. */
export const REASONS_OF: Record<AdjustmentDirection, readonly AdjustmentReason[]> = {
  decrease: ["expired", "damaged", "lost", "count", "other"],
  increase: ["found", "count", "other"],
};

export type PositionParts = {
  rack: string | null;
  rowName: string | null;
  position: string | null;
};
/** "A / 2 / 5": rack, row and position at a location, else the product's general shelf text. */
export function positionText(p: PositionParts, general: string | null = null): string | null {
  return [p.rack, p.rowName, p.position].filter(Boolean).join(" / ") || general;
}
