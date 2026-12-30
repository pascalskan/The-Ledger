import { describe, expect, it } from "vitest";
import { hours, jobsCell, neutralised, payrollCsv, type PayrollFileRow } from "./domain/payroll-file";

/** Reads CSV as RFC 4180 does, so that the tests see what a spreadsheet sees. */
function parse(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  for (let at = 0; at < text.length; ) {
    if (text[at] !== '"') throw new Error("every cell is quoted");
    let cell = "";
    for (at += 1; ; at += 1) {
      if (text[at] !== '"') cell += text[at];
      else if (text[at + 1] === '"') cell += text[at++];
      else break;
    }
    row.push(cell);
    at += 1;
    if (text[at] === ",") at += 1;
    else {
      expect(text.slice(at, at + 2)).toBe("\r\n");
      at += 2;
      rows.push(row);
      row = [];
    }
  }
  return rows;
}

const header = {
  exportId: "e",
  periodStart: "2026-10-01",
  periodEnd: "2026-10-31",
  classification: "employee",
  generatedAt: new Date("2026-11-01T09:30:00.000Z"),
};

const row: PayrollFileRow = {
  workerId: "w",
  workerName: "Ada Byron",
  workedSeconds: 27_000,
  billableSeconds: 25_200,
  grossValue: "-0.00",
  entryCount: 2,
  jobTitles: ["Roof", "Attic"],
  earliestWorkDate: "2026-09-29",
};

const STARTS = ["=", "+", "-", "@", "＝", "＋", "－", "＠", "\t", "\r", "\n"];

describe("the payroll file (§4.9)", () => {
  it("has the columns in order, one line a row, and the figures of the row", () => {
    const [columns, line, ...more] = parse(payrollCsv(header, [row]));
    expect(more).toEqual([]);
    expect(columns).toEqual([
      "Export ID", "Period Start", "Period End", "Classification", "Worker ID", "Worker Name",
      "Total Hours", "Billable Hours", "Labour Cost (GBP)", "Timesheet Count", "Jobs",
      "Earliest Work Date", "Generated At",
    ]);
    expect(line).toEqual([
      "e", "2026-10-01", "2026-10-31", "employee", "w", "Ada Byron", "7.50", "7.00", "-0.00", "2",
      "Attic; Roof", "2026-09-29", "2026-11-01T09:30:00.000Z",
    ]);
  });

  it("is the header alone where the class has nobody", () => {
    expect(parse(payrollCsv(header, []))).toHaveLength(1);
  });

  it("quotes, doubling quotes, and keeps one row per record whatever the text holds", () => {
    const name = 'O"Neil, Jo\r\nsecond line';
    const [, line, ...more] = parse(payrollCsv(header, [{ ...row, workerName: name, jobTitles: ['a "b", c'] }]));
    expect(more).toEqual([]);
    expect(line![5]).toBe(name);
    expect(line![10]).toBe('a "b", c');
  });

  it.each(STARTS)("makes a text starting %j harmless, also after spaces", (start) => {
    expect(neutralised(`${start}HYPERLINK(1)`)).toBe(`'${start}HYPERLINK(1)`);
    expect(neutralised(`  ${start}x`)).toBe(`'  ${start}x`);
    const [, line] = parse(payrollCsv(header, [{ ...row, workerName: `${start}x`, jobTitles: [`${start}y`] }]));
    expect([line![5], line![10]!.startsWith("'")]).toEqual([`'${start}x`, true]);
  });

  it("leaves other text as it is", () => {
    expect(["a=b", "x@y", " ", ""].map(neutralised)).toEqual(["a=b", "x@y", " ", ""]);
  });

  it("neutralises each title before joining, writes ; as , and lists a title once", () => {
    expect(jobsCell(["b;c", "=d", "b;c"])).toBe("'=d; b,c");
    expect(jobsCell(["a", "@z"])).toBe("'@z; a");
    expect(jobsCell(["zed", "Able", "=late"])).toBe("'=late; Able; zed");
    // The second title of a cell is made harmless too: a spreadsheet may split the cell.
    expect(jobsCell(["(a)", "-b"])).toBe("(a); '-b");
  });

  it("gives hours as seconds over 3600 to two places", () => {
    expect([0, 17, 18, 3600, 27_000, 3_599_999].map(hours)).toEqual(["0.00", "0.00", "0.01", "1.00", "7.50", "1000.00"]);
  });
});
