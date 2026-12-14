/**
 * CSV for spreadsheet download. Cells that a spreadsheet would treat as a formula
 * (= + - @ tab CR) are prefixed with an apostrophe (OWASP CSV injection guidance). Only text is
 * guarded; numeric cells are written as numbers.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: unknown): string {
  // A number is never text someone typed: a negative one stays a number in the sheet.
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  let s = value === null || value === undefined ? "" : String(value);
  if (FORMULA_START.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s) || s.startsWith("'")) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** Full CSV document with a UTF-8 BOM so Excel opens Bangla text correctly; CRLF rows. */
export function toCsv(header: string[], rows: unknown[][]): string {
  const lines = [header, ...rows].map((r) => r.map(csvCell).join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}
