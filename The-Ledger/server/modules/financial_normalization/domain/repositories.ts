import type { RecordType } from "./values";

// The records an approval makes, as the use cases see them. Every amount and every time of a record is
// copied from the approved rows by the database (§3.9, "Copied in SQL"): none is an argument here.

export interface RecordRef {
  readonly recordType: RecordType;
  readonly recordId: string;
}

export interface NewRecords {
  readonly submissionId: string;
  /** The person whose work it is, as the approval names them; null for a direct cost. */
  readonly workerId: string | null;
}

export interface RecordRepository<Unit> {
  /** The records of a submission, an entry before its client charge, then by line. */
  listOfSubmission(unit: Unit, submissionId: string): Promise<readonly RecordRef[]>;
  /** The header of an approved timesheet. */
  insertTimesheetHeader(unit: Unit, records: NewRecords, recordId: string): Promise<void>;
  /** Answers the work date. */
  insertTimesheetEntry(
    unit: Unit,
    entry: { readonly recordId: string; readonly submissionId: string; readonly classification: string },
  ): Promise<string>;
  /** The headers of an approved cost, and of its client charge where `lineId` is given. */
  insertExpenseHeaders(unit: Unit, records: NewRecords, entryId: string, lineId: string | null): Promise<void>;
  insertExpenseEntry(
    unit: Unit,
    entry: { readonly recordId: string; readonly submissionId: string; readonly receiptFileId: string | null },
  ): Promise<void>;
  insertInvoiceLine(
    unit: Unit,
    line: { readonly recordId: string; readonly sourceRecordId: string; readonly submissionId: string },
  ): Promise<void>;
}
