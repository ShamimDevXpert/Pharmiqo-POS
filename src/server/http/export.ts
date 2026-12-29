import "server-only";
import { toCsv } from "@/lib/csv";
import { businessDate } from "@/lib/dates";
import { formatTaka } from "@/lib/money";
import { toXlsx, type XlsxCell } from "@/lib/xlsx";

export type ExportFormat = "csv" | "xlsx";

export function exportFormat(url: string): ExportFormat {
  return new URL(url).searchParams.get("format") === "xlsx" ? "xlsx" : "csv";
}

/** Poisha as an amount in taka: a number in Excel, "1,234.50" in CSV. */
export const exportMoney = (format: ExportFormat) => (poisha: number) =>
  format === "xlsx" ? poisha / 100 : formatTaka(poisha, { symbol: false });

/** File download response for list exports (dated by the Asia/Dhaka business date). */
export function exportResponse(
  format: ExportFormat,
  baseName: string,
  sheetName: string,
  header: string[],
  rows: XlsxCell[][],
): Response {
  const date = businessDate(new Date());
  if (format === "xlsx") {
    return new Response(Buffer.from(toXlsx(sheetName, header, rows)), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${baseName}-${date}.xlsx"`,
      },
    });
  }
  return new Response(toCsv(header, rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${baseName}-${date}.csv"`,
    },
  });
}
