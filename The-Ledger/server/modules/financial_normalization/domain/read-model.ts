import type { CostModel, CorrectionKind, RecordStatus, RecordType, RequestStatus } from "./values";

// The financial records as the reads see them (§5.6). Every figure is decimal text, as the database
// holds it, and every time a record is sorted by is also kept as text, to the microsecond. Nothing
// here decides what a reader may see: `access-policy.ts` does, and the views obey it.

/** A record as approved: what its kind holds (§3.3). */
export type StoredDetail =
  | {
      readonly recordType: "timesheet_entry";
      readonly shiftId: string;
      /** From the shift's start to its end, rounded up to a second. */
      readonly shiftSpanSeconds: number;
      readonly startedAt: Date;
      readonly endedAt: Date;
      readonly workDate: string;
      readonly breakMinutes: number;
      readonly workedSeconds: number;
      readonly billableSeconds: number;
      readonly rate: string;
      readonly rateSource: string;
      readonly classification: string;
      readonly pmClosed: boolean;
      readonly billableAdjustmentReason: string | null;
    }
  | {
      readonly recordType: "expense_entry";
      readonly category: string;
      readonly dateIncurred: string;
      readonly description: string;
      readonly billableToClient: boolean;
      readonly receiptFileId: string | null;
      readonly receiptOverrideReason: string | null;
      readonly directReason: string | null;
    }
  | {
      readonly recordType: "inventory_mutation";
      readonly stockItemId: string;
      readonly quantity: string;
      readonly unit: string;
      readonly locationId: string;
      readonly unitCost: string;
    }
  | {
      readonly recordType: "equipment_usage_record";
      readonly assetId: string;
      readonly durationMinutes: number;
      readonly costModel: CostModel;
      readonly costRate: string;
    }
  | {
      readonly recordType: "invoice_line_item";
      readonly sourceRecordId: string;
      readonly description: string;
      readonly inclusionStatus: string;
    };

/** What a record is now (§3.5): its latest correction's state, else its own. */
export interface StoredCurrent {
  /** Billable seconds, stock quantity or minutes; null for a cost and its charge. */
  readonly quantity: string | null;
  /** Rate, unit cost or cost rate. */
  readonly unitValue: string | null;
  readonly workedSeconds: number | null;
  readonly category: string | null;
  readonly dateIncurred: string | null;
  readonly description: string | null;
}

export interface StoredRecord {
  readonly recordId: string;
  readonly jobId: string;
  readonly submissionId: string;
  readonly lineNo: number;
  readonly workerId: string | null;
  readonly submittedBy: string;
  readonly isDirect: boolean;
  readonly currency: string;
  readonly originalAmount: string;
  readonly currentAmount: string;
  readonly status: RecordStatus;
  /** How many corrections it has had. */
  readonly sequence: number;
  readonly pendingRequestId: string | null;
  readonly approvedBy: string;
  readonly approvedAt: Date;
  /** `approvedAt` as the list sorts and resumes by it. */
  readonly position: string;
  readonly detail: StoredDetail;
  readonly current: StoredCurrent;
  /** The cost and its client charge, on both records, as they are now; else null. */
  readonly charge: {
    readonly expenseRecordId: string;
    readonly expenseAmount: string;
    readonly lineRecordId: string;
    readonly chargeAmount: string;
  } | null;
  readonly payrollRecordId: string | null;
}

export interface StoredCorrection {
  readonly correctionId: string;
  readonly requestId: string;
  readonly sequence: number;
  readonly kind: CorrectionKind;
  readonly previousAmount: string;
  readonly correctedAmount: string;
  readonly delta: string;
  readonly correctedQuantity: string | null;
  readonly correctedUnitValue: string | null;
  readonly correctedWorkedSeconds: number | null;
  readonly correctedCategory: string | null;
  readonly correctedDateIncurred: string | null;
  readonly correctedDescription: string | null;
  readonly reason: string;
  readonly approvedBy: string;
  readonly approvedAt: Date;
}

export interface StoredRequest {
  readonly requestId: string;
  readonly kind: CorrectionKind;
  readonly reason: string;
  readonly newQuantity: string | null;
  readonly newWorkedSeconds: number | null;
  readonly newUnitValue: string | null;
  readonly newAmount: string | null;
  readonly newCategory: string | null;
  readonly newDateIncurred: string | null;
  readonly newDescription: string | null;
  readonly baseSequence: number;
  readonly requestedBy: string;
  readonly requestedAt: Date;
  readonly status: RequestStatus;
  readonly decidedBy: string | null;
  readonly decidedAt: Date | null;
  readonly decisionNote: string | null;
}

export interface Chain {
  readonly requests: readonly StoredRequest[];
  readonly corrections: readonly StoredCorrection[];
}

export interface CorrectionCandidate {
  readonly correctionId: string;
  readonly recordId: string;
  readonly recordType: RecordType;
  readonly jobId: string;
  readonly workerId: string | null;
  readonly submissionId: string;
  readonly approvedAt: Date;
  readonly position: string;
  /** For a stock record, what its quantity was before this correction and after it. */
  readonly stock: {
    readonly stockItemId: string;
    readonly locationId: string;
    readonly previousQuantity: string;
    readonly correctedQuantity: string;
  } | null;
}

/** A record as its usage was approved, which is what its event said (§7). */
export interface UsageCandidate {
  readonly recordId: string;
  readonly jobId: string;
  readonly workerId: string;
  readonly submissionId: string;
  readonly approvedAt: Date;
  readonly position: string;
  readonly usage:
    | {
        readonly recordType: "inventory_mutation";
        readonly stockItemId: string;
        readonly locationId: string;
        readonly quantity: string;
      }
    | { readonly recordType: "equipment_usage_record"; readonly assetId: string; readonly durationMinutes: number };
}

export interface RecordPosition {
  readonly approvedAt: string;
  readonly recordId: string;
}

export interface RecordFilter {
  /** Null: every job of the company. An empty list: no record. */
  readonly jobIds: readonly string[] | null;
  readonly workerId: string | null;
  readonly recordType: RecordType | null;
  readonly status: RecordStatus | null;
  readonly chargeDiffers: boolean;
  readonly payrollRecordId: string | null;
  readonly after: RecordPosition | null;
  readonly limit: number;
}

export interface JobSums {
  readonly sums: readonly { readonly recordType: RecordType; readonly currency: string; readonly amount: string }[];
  readonly pendingRequests: number;
}

export interface RecordReadRepository<Unit> {
  /** Newest approved first, one statement. */
  listRecords(unit: Unit, filter: RecordFilter): Promise<readonly StoredRecord[]>;
  findRecord(unit: Unit, recordId: string): Promise<StoredRecord | null>;
  /** A record's requests, oldest first, and its corrections in sequence, from one snapshot. */
  readChain(unit: Unit, recordId: string): Promise<Chain>;
  /** Approved stock and equipment records older than the check waits, newest first (§4.8). */
  listUsageCandidates(
    unit: Unit,
    page: { readonly after: RecordPosition | null; readonly limit: number },
  ): Promise<readonly UsageCandidate[]>;
  /** Every correction approved more than 15 minutes ago, newest first: those that moved no stock too. */
  listCorrectionCandidates(
    unit: Unit,
    page: { readonly after: RecordPosition | null; readonly limit: number },
  ): Promise<readonly CorrectionCandidate[]>;
  /** The current amounts of a job by kind and currency, summed by the database, one statement. */
  sumJob(unit: Unit, jobId: string): Promise<JobSums>;
}
