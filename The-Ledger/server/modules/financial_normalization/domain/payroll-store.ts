// What an export holds and the reads and writes it is made of (Phase 5 spec §3.6, §4.9, §5.6). Money
// is decimal text and never a JavaScript number; a sort position is text, to the microsecond.

/** What the CEO is shown of the entries an export would take, and sends back to take them (§4.9). */
export interface SelectionTotals {
  readonly entryCount: number;
  readonly grossValue: string;
  /** SHA-256 over every selected record id with its count of corrections, in record id order. */
  readonly selectionDigest: string;
}

/** Counted over a selection, or over an export's entries, when asked. */
export interface SelectionMarks {
  readonly pendingRequests: number;
  readonly hoursAboveShift: number;
}

export interface UnexportedEntry {
  readonly recordId: string;
  readonly workerId: string;
  readonly classification: string;
  readonly jobId: string;
  readonly workDate: string;
  readonly workedSeconds: number;
  readonly billableSeconds: number;
  readonly grossValue: string;
  readonly requestWaiting: boolean;
  readonly hoursAboveShift: boolean;
}

export interface UnexportedPosition {
  readonly workDate: string;
  readonly recordId: string;
}

export interface UnexportedPage extends SelectionTotals, SelectionMarks {
  readonly entries: readonly UnexportedEntry[];
}

export interface NewExport {
  readonly exportId: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly createdBy: string;
}

export interface StoredExport extends NewExport, SelectionMarks {
  readonly createdAt: Date;
  readonly entryCount: number;
  readonly grossValue: string;
}

export interface ExportPosition {
  readonly createdAt: string;
  readonly exportId: string;
}

export interface PayrollRecordPosition {
  readonly workerId: string;
  readonly classification: string;
}

export interface StoredPayrollRecord {
  readonly payrollRecordId: string;
  readonly workerId: string;
  readonly classification: string;
  readonly workedSeconds: number;
  readonly billableSeconds: number;
  readonly grossValue: string;
  readonly entryCount: number;
  readonly correctedSinceExport: boolean;
  readonly requestWaiting: boolean;
}

/** One row of a file before names and titles (§4.9): every figure is the export's own. */
export interface FileRecord {
  readonly workerId: string;
  readonly workedSeconds: number;
  readonly billableSeconds: number;
  readonly grossValue: string;
  readonly entryCount: number;
  readonly jobIds: readonly string[];
  readonly earliestWorkDate: string;
}

export interface CorrectedAfterExportPosition {
  readonly workerId: string;
  readonly workDate: string;
  readonly recordId: string;
}

export interface CorrectedAfterExport extends CorrectedAfterExportPosition {
  readonly jobId: string;
  readonly exportId: string;
  readonly exportedGross: string;
  readonly currentGross: string;
  readonly lastCorrectedAt: Date;
}

/** The claim on an exported entry, as the audit of a later correction names it (§8). */
export interface ExportedEntry {
  readonly exportId: string;
  readonly payrollRecordId: string;
  readonly grossValue: string;
}

export interface PayrollStore<U> {
  /** A page of the entries not yet exported up to a date, with the whole selection's totals. */
  listUnexported(
    uow: U,
    periodEnd: string,
    page: { readonly after: UnexportedPosition | null; readonly limit: number },
  ): Promise<UnexportedPage>;
  /** Takes the entries not yet exported up to a date `FOR NO KEY UPDATE`, in record id order. */
  lockUnexported(uow: U, periodEnd: string): Promise<readonly string[]>;
  /**
   * Which of the locked entries an export still takes, with their totals: asked in a statement of its
   * own, after the locks, so that it sees what was committed while they were waited for (§4.13).
   */
  selectLocked(
    uow: U,
    periodEnd: string,
    locked: readonly string[],
  ): Promise<SelectionTotals & { readonly recordIds: readonly string[] }>;
  /** False where the id is already taken. */
  insertExport(uow: U, made: NewExport): Promise<boolean>;
  /** One payroll record per worker and class, then one claim per entry, from exactly these ids. */
  insertPayroll(uow: U, exportId: string, recordIds: readonly string[]): Promise<{ readonly payrollRecords: number }>;
  findExport(uow: U, exportId: string): Promise<StoredExport | null>;
  /** The dates of an export, with nothing counted over its entries. */
  findPeriod(uow: U, exportId: string): Promise<Pick<StoredExport, "periodStart" | "periodEnd"> | null>;
  listExports(
    uow: U,
    page: { readonly after: ExportPosition | null; readonly limit: number },
  ): Promise<readonly (StoredExport & { readonly position: string })[]>;
  listPayrollRecords(
    uow: U,
    exportId: string,
    page: { readonly after: PayrollRecordPosition | null; readonly limit: number },
  ): Promise<readonly StoredPayrollRecord[]>;
  listFileRecords(uow: U, exportId: string, classification: string): Promise<readonly FileRecord[]>;
  listCorrectedAfterExport(
    uow: U,
    page: {
      readonly exportId: string | null;
      readonly workerId: string | null;
      readonly after: CorrectedAfterExportPosition | null;
      readonly limit: number;
    },
  ): Promise<readonly CorrectedAfterExport[]>;
  findExportedEntry(uow: U, recordId: string): Promise<ExportedEntry | null>;
}
