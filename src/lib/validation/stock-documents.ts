import { z } from "zod";
import { MAX_LINE_QUANTITY } from "@/lib/stock";
import {
  ADJUSTMENT_DIRECTIONS,
  ADJUSTMENT_REASONS,
  ADJUSTMENT_STATUSES,
  MAX_DOCUMENT_LINES,
  REASONS_OF,
  TRANSFER_STATUSES,
} from "@/lib/stock-documents";
import { filterDate, idOrAll, optionalText, pageFields, searchField } from "@/lib/validation/lists";

const units = (min: 0 | 1) =>
  z
    .string("Quantity is required")
    .trim()
    .transform((v, ctx) => {
      if (!/^\d{1,7}$/.test(v) || Number(v) < min || Number(v) > MAX_LINE_QUANTITY) {
        ctx.addIssue({ code: "custom", message: `Enter a whole number of ${min} or more` });
        return z.NEVER;
      }
      return Number(v);
    });

const lines = z
  .array(z.object({ batchId: z.uuid("Choose a lot"), quantity: units(1) }))
  .min(1, "Add at least one medicine")
  .max(MAX_DOCUMENT_LINES, `At most ${MAX_DOCUMENT_LINES} lines at a time`)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    list.forEach((l, i) => {
      if (seen.has(l.batchId)) {
        ctx.addIssue({
          code: "custom",
          path: [i, "quantity"],
          message: "This lot is already in the list",
        });
      }
      seen.add(l.batchId);
    });
  });

/** The version the user saw: nobody changes, sends or approves what they have not seen. */
const version = z.coerce.number("Version is required").int().min(1);
export const VersionInput = z.object({ version });

export const TransferInput = z
  .object({
    fromBranchId: z.uuid("Choose the location it leaves"),
    toBranchId: z.uuid("Choose the location it goes to"),
    note: optionalText(300),
    lines,
  })
  .refine((v) => v.fromBranchId !== v.toBranchId, {
    path: ["toBranchId"],
    message: "Choose another location",
  });
export type TransferInput = z.infer<typeof TransferInput>;
export const CreateTransferInput = z.intersection(
  TransferInput,
  z.object({ send: z.boolean().optional().default(false) }),
);
export type CreateTransferInput = z.infer<typeof CreateTransferInput>;
export const UpdateTransferInput = z.intersection(TransferInput, VersionInput);
export type UpdateTransferInput = z.infer<typeof UpdateTransferInput>;

/** What arrived, by line id. Every line of the transfer has to be named. */
export const ReceiveTransferInput = z.object({
  version,
  received: z.record(z.uuid(), units(0)),
  note: optionalText(300),
});
export type ReceiveTransferInput = z.infer<typeof ReceiveTransferInput>;
export const CancelTransferInput = z.object({
  version,
  note: z
    .string("Say why")
    .trim()
    .min(3, "Say why, in a few words")
    .max(300, "At most 300 characters"),
});
export type CancelTransferInput = z.infer<typeof CancelTransferInput>;

export const AdjustmentInput = z
  .object({
    branchId: z.uuid("Choose a business location"),
    direction: z.enum(ADJUSTMENT_DIRECTIONS, "Choose increase or decrease"),
    reason: z.enum(ADJUSTMENT_REASONS, "Choose a reason"),
    note: optionalText(300),
    lines,
  })
  .superRefine((v, ctx) => {
    if (!REASONS_OF[v.direction].includes(v.reason)) {
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "This reason does not fit the type of adjustment",
      });
    }
    if (v.reason === "other" && !v.note) {
      ctx.addIssue({ code: "custom", path: ["note"], message: "Say what happened" });
    }
  });
export type AdjustmentInput = z.infer<typeof AdjustmentInput>;
export const UpdateAdjustmentInput = z.intersection(AdjustmentInput, VersionInput);
export type UpdateAdjustmentInput = z.infer<typeof UpdateAdjustmentInput>;

export const DecideAdjustmentInput = z
  .object({
    version,
    decision: z.enum(["approve", "reject", "withdraw"], "Choose what to do"),
    note: optionalText(300),
  })
  .refine((v) => v.decision !== "reject" || (v.note?.length ?? 0) >= 3, {
    path: ["note"],
    message: "Say why, in a few words",
  });
export type DecideAdjustmentInput = z.infer<typeof DecideAdjustmentInput>;

const listFields = {
  q: searchField,
  branch: idOrAll("Invalid business location"),
  from: filterDate,
  to: filterDate,
  ...pageFields,
  dir: z.enum(["asc", "desc"]).optional().default("desc"),
};
export const TransferListQuery = z.object({
  ...listFields,
  status: z
    .enum(["all", ...TRANSFER_STATUSES])
    .optional()
    .default("all"),
  sort: z
    .enum(["date", "reference", "source", "target", "status", "units"])
    .optional()
    .default("date"),
});
export type TransferListQuery = z.infer<typeof TransferListQuery>;
export const AdjustmentListQuery = z.object({
  ...listFields,
  status: z
    .enum(["all", ...ADJUSTMENT_STATUSES])
    .optional()
    .default("all"),
  direction: z
    .enum(["all", ...ADJUSTMENT_DIRECTIONS])
    .optional()
    .default("all"),
  reason: z
    .enum(["all", ...ADJUSTMENT_REASONS])
    .optional()
    .default("all"),
  sort: z.enum(["date", "reference", "location", "status", "units"]).optional().default("date"),
});
export type AdjustmentListQuery = z.infer<typeof AdjustmentListQuery>;

/** Lots at one location, to put on a transfer or an adjustment. */
export const LotSearchQuery = z.object({
  branchId: z.uuid("Choose a business location"),
  q: searchField,
  /** What the lots are for decides which ones are offered. */
  use: z.enum(["transfer", "increase", "decrease"]),
  /** Every expired lot that still holds stock, without a search text. */
  expired: z.enum(["0", "1"]).optional().default("0"),
});
export type LotSearchQuery = z.infer<typeof LotSearchQuery>;

export const PositionInput = z.object({
  branchId: z.uuid("Choose a business location"),
  rack: optionalText(30),
  rowName: optionalText(30),
  position: optionalText(30),
});
export type PositionInput = z.infer<typeof PositionInput>;
