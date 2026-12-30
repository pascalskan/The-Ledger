import type { CostModel, RecordType } from "./values";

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
  /** Answers whether the approved cost is billed to the client. */
  insertExpenseEntry(
    unit: Unit,
    entry: { readonly recordId: string; readonly submissionId: string; readonly receiptFileId: string | null },
  ): Promise<boolean>;
  insertInvoiceLine(
    unit: Unit,
    line: { readonly recordId: string; readonly sourceRecordId: string; readonly submissionId: string },
  ): Promise<void>;
}

/** A stock line of a report as priced: its place and cost. Its quantity and unit stay with the line. */
export interface StockPrice {
  readonly recordId: string;
  readonly lineNo: number;
  readonly locationId: string;
  readonly unitCost: string;
  readonly currency: string;
}

/** An equipment line of a report as priced. Its minutes stay with the line. */
export interface EquipmentPrice {
  readonly recordId: string;
  readonly lineNo: number;
  readonly costModel: CostModel;
  readonly costRate: string;
  readonly currency: string;
}

/** A stock record as the database holds it. */
export interface StockRecord extends StockPrice {
  readonly stockItemId: string;
  readonly quantity: string;
  readonly amount: string;
}

export interface EquipmentRecord extends EquipmentPrice {
  readonly assetId: string;
  readonly durationMinutes: number;
  readonly amount: string;
}

export interface UsageRecords {
  readonly stock: readonly StockRecord[];
  readonly equipment: readonly EquipmentRecord[];
}

export interface UsageRecordRepository<Unit> {
  /**
   * Whether the report has its records, and each of its frozen lines: kind, number and the item or
   * asset it names, as one word each. One statement.
   */
  readReport(unit: Unit, submissionId: string): Promise<{ readonly recorded: boolean; readonly lines: readonly string[] }>;
  /** By line. */
  listUsage(unit: Unit, submissionId: string): Promise<UsageRecords>;
  /**
   * The headers and rows of every line at once: quantity, unit and minutes come from the line, and the
   * amount is worked out from them by the database. Answers what was written, by line.
   */
  insertUsage(
    unit: Unit,
    records: NewRecords,
    stock: readonly StockPrice[],
    equipment: readonly EquipmentPrice[],
  ): Promise<UsageRecords>;
}
