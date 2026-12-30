import { divideRounded, fromUnits } from "./decimal";

// The one file of an export and a classification (Phase 5 spec §4.9): a CSV of every cell quoted, with
// text that a spreadsheet would read as a formula made harmless. Hours are for reading; pay is never
// computed from them. Names and titles are the caller's; every figure is the export's own.

export interface PayrollFileHeader {
  readonly exportId: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly classification: string;
  readonly generatedAt: Date;
}

export interface PayrollFileRow {
  readonly workerId: string;
  readonly workerName: string;
  readonly workedSeconds: number;
  readonly billableSeconds: number;
  readonly grossValue: string;
  readonly entryCount: number;
  /** The title of every job of the row's entries, in any order and possibly repeated. */
  readonly jobTitles: readonly string[];
  readonly earliestWorkDate: string;
}

const COLUMNS = [
  "Export ID",
  "Period Start",
  "Period End",
  "Classification",
  "Worker ID",
  "Worker Name",
  "Total Hours",
  "Billable Hours",
  "Labour Cost (GBP)",
  "Timesheet Count",
  "Jobs",
  "Earliest Work Date",
  "Generated At",
] as const;

// First characters a spreadsheet takes for the start of a formula, after any leading spaces.
const FORMULA_START = /^ *[=+\-@＝＋－＠\t\r\n]/;

export const neutralised = (text: string): string => (FORMULA_START.test(text) ? `'${text}` : text);

/** The distinct titles in title order; a `;` inside one is written `,` so that the list reads back. */
export function jobsCell(titles: readonly string[]): string {
  const distinct = [...new Set(titles)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return neutralised(distinct.map((title) => neutralised(title.replaceAll(";", ","))).join("; "));
}

/** Seconds as hours to two places, half up. */
export const hours = (seconds: number): string => fromUnits(divideRounded(BigInt(seconds) * 100n, 3600n), 2);

const line = (cells: readonly string[]): string =>
  `${cells.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(",")}\r\n`;

/** The header and one line for each row, in the order given. With no row, the header alone. */
export function payrollCsv(header: PayrollFileHeader, rows: readonly PayrollFileRow[]): string {
  const generatedAt = header.generatedAt.toISOString();
  const lines = rows.map((row) =>
    line([
      header.exportId,
      header.periodStart,
      header.periodEnd,
      header.classification,
      row.workerId,
      neutralised(row.workerName),
      hours(row.workedSeconds),
      hours(row.billableSeconds),
      row.grossValue,
      String(row.entryCount),
      jobsCell(row.jobTitles),
      row.earliestWorkDate,
      generatedAt,
    ]),
  );
  return line(COLUMNS) + lines.join("");
}
