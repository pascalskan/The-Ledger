import type { StoredRequest } from "./read-model";
import type { ValueColumns } from "./correction-state";
import type { CorrectionKind, RecordStatus, RecordType, RequestStatus } from "./values";

// The rows of corrections (§3.4, §3.5), as the use cases see them. A lock is its own statement: what
// was locked is read after it, in a new one, since the statement that waited could hold the old chain.

export interface OwnedRequest extends StoredRequest {
  readonly recordId: string;
}

/** What a decision must know before it can take its locks. */
export interface RequestTarget {
  readonly recordId: string;
  readonly jobId: string;
  readonly recordType: RecordType;
  readonly workerId: string | null;
  readonly submittedBy: string;
  readonly isDirect: boolean;
  readonly kind: CorrectionKind;
  /** As read without a lock: only `pending` can still change. */
  readonly status: RequestStatus;
}

export interface ListedRequest extends OwnedRequest {
  readonly recordType: RecordType;
  readonly jobId: string;
  /** `requested_at` to the microsecond. */
  readonly position: string;
  /** Whose record it is; null for a direct cost and its charge. */
  readonly workerId: string | null;
}

export interface NewRequest {
  readonly requestId: string;
  readonly recordId: string;
  readonly kind: CorrectionKind;
  readonly reason: string;
  readonly values: ValueColumns & { readonly amount: string | null };
  readonly baseSequence: number;
  readonly requestedBy: string;
}

export interface NewCorrection {
  readonly correctionId: string;
  readonly requestId: string;
  readonly amount: string;
  readonly values: ValueColumns;
}

export interface RequestListPage {
  readonly status: RequestStatus;
  /** Null for every job. */
  readonly jobIds: readonly string[] | null;
  readonly after: { readonly requestedAt: string; readonly requestId: string } | null;
  /** A queue is oldest first; what is decided, newest first (§3.10). */
  readonly oldestFirst: boolean;
  readonly limit: number;
}

/** A recorded cost or hour that a reversal may count twice (§4.7). */
export interface MatchingCost {
  readonly recordId: string;
  readonly jobId: string;
}

export interface CorrectionStore<Unit> {
  /** `FOR NO KEY UPDATE`; after the job's lock and the worker's. */
  lockRecord(unit: Unit, recordId: string): Promise<void>;
  /** `FOR NO KEY UPDATE`, answering with the row as it is once held. */
  lockRequest(unit: Unit, requestId: string): Promise<OwnedRequest | null>;
  findTarget(unit: Unit, requestId: string): Promise<RequestTarget | null>;
  findRequest(unit: Unit, requestId: string): Promise<OwnedRequest | null>;
  listRequestsByStatus(unit: Unit, page: RequestListPage): Promise<readonly ListedRequest[]>;
  /** The time written; null where nothing was: the id is used, or a request of the record is waiting. */
  insertRequest(unit: Unit, request: NewRequest): Promise<Date | null>;
  approveRequest(unit: Unit, requestId: string, decidedBy: string): Promise<void>;
  rejectRequest(unit: Unit, requestId: string, decidedBy: string, note: string): Promise<Date>;
  /** A client charge line's amount as a decided request found it, and as it is, in one read. */
  lineAmounts(unit: Unit, lineRecordId: string, requestId: string): Promise<{ readonly atDecision: string; readonly now: string }>;
  /** Of an approved request: number, record and decision are copied from the rows. */
  insertCorrection(unit: Unit, correction: NewCorrection): Promise<void>;
  setStatus(unit: Unit, recordId: string, status: RecordStatus): Promise<void>;
  /** Of the timesheet submissions given, those whose entry is voided. */
  listVoidedEntries(unit: Unit, submissionIds: readonly string[]): Promise<readonly string[]>;
  /**
   * The worker's other costs, or for a direct cost (`workerId` null) the other direct costs, of this
   * amount, currency and date now, none voided.
   */
  listMatchingCosts(
    unit: Unit,
    like: {
      readonly recordId: string;
      readonly workerId: string | null;
      readonly amount: string;
      readonly currency: string;
      readonly dateIncurred: string;
    },
  ): Promise<readonly MatchingCost[]>;
  /** The waiting requests on records of the job, oldest first (§4.16). */
  listWaitingOfJob(unit: Unit, jobId: string): Promise<readonly string[]>;
}

