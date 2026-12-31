import type { HeldRecord } from "./held";
import type { Provider } from "./providers";
import type { RowColumns } from "./row-changes";
import type { StoredValues } from "./sweep";
import type { LateOutcome, Operation, Outcome, RequestScope, SettledAs, SyncStatus } from "./values";

// What the CEO's commands on requests and rows ask of the database (Phase 6 specification §5, UC6-05 to
// 09). `infrastructure/` answers.

/** A row as a command judges it, locked. */
export interface CommandRow {
  readonly syncId: string;
  readonly recordId: string;
  readonly jobId: string;
  readonly approvedOn: string;
  readonly provider: Provider;
  readonly status: SyncStatus;
  readonly failureCode: string | null;
  readonly needsCheck: boolean;
  readonly excluded: boolean;
  readonly attemptCount: number;
  readonly attemptId: string | null;
  readonly checkAttemptId: string | null;
  readonly sendRequestId: string | null;
  readonly nextAttempt: boolean;
  /** Times as ISO text to the microsecond. */
  readonly held: HeldRecord;
  readonly stored: StoredValues;
  readonly correctionRequiredFor: string | null;
}

export interface CommandAttempt {
  readonly syncId: string;
  readonly attemptId: string;
  readonly attemptNo: number;
  readonly provider: Provider;
  readonly operation: Operation;
  readonly amount: string;
  readonly entryDate: string;
  readonly category: string;
  readonly sequence: number;
  readonly externalId: string | null;
  readonly lateExternalId: string | null;
  readonly outcome: Outcome | null;
  readonly lateOutcome: LateOutcome | null;
  readonly settledAs: SettledAs | null;
  /** What the row held before this send, money and times as the text stored. */
  readonly prior: HeldRecord;
}

export interface SendRequest {
  readonly requestId: string;
  readonly provider: Provider;
  readonly requestedBy: string;
  readonly scope: RequestScope;
  readonly recordCount: number;
  /** ISO text to the microsecond. */
  readonly createdAt: string;
  readonly endedAt: string | null;
  readonly endedHow: string | null;
}

export interface NewRequest {
  readonly requestId: string;
  readonly provider: Provider;
  readonly requestedBy: string;
  readonly scope: RequestScope;
  readonly recordCount: number;
}

/** One statement over a row; the provider moves in a statement of its own (§3.3). */
export interface CommandWrite extends Omit<RowColumns, "provider" | "retryLater"> {
  readonly values?: StoredValues;
  /** The correction to report as required, or null to close the one reported. */
  readonly correctionRequiredFor?: string | null;
  /**
   * What the other books hold now. `by` says who says so, now; without it the record's own `confirmed_*`
   * are written, which is how `unchanged` restores them.
   */
  readonly held?: HeldRecord;
  readonly by?: string;
  readonly answerNote?: string;
  readonly exclusion?: { readonly by: string; readonly reason: string } | null;
  /** A request naming the row. */
  readonly sendRequestId?: string;
}

export interface RequestKey {
  readonly createdAt: string;
  readonly requestId: string;
}

export interface CommandRepository<Unit> {
  /** The rows of these records, locked `FOR NO KEY UPDATE` in ascending `sync_id` (10b). */
  lockRows(uow: Unit, recordIds: readonly string[]): Promise<readonly CommandRow[]>;
  /** Oldest first. Asked in its own statement, after the rows are locked. */
  attemptsOf(uow: Unit, syncIds: readonly string[]): Promise<readonly CommandAttempt[]>;
  settle(uow: Unit, attemptId: string, settledAs: SettledAs, settledBy: string): Promise<void>;
  write(uow: Unit, syncId: string, write: CommandWrite): Promise<void>;
  moveTo(uow: Unit, syncId: string, provider: Provider): Promise<void>;

  request(uow: Unit, requestId: string): Promise<SendRequest | null>;
  /** Null if the id is taken. */
  insertRequest(uow: Unit, request: NewRequest): Promise<SendRequest | null>;
  requests(uow: Unit, after: RequestKey | null, limit: number): Promise<readonly SendRequest[]>;
  endRequest(uow: Unit, requestId: string, how: "withdrawn"): Promise<SendRequest | null>;
  /** The records a request is known to name: rows that carry it and rows sent under it. */
  namedBy(uow: Unit, requestId: string): Promise<readonly string[]>;
  /** How many rows of the provider are waiting to go. */
  countWaiting(uow: Unit, provider: Provider): Promise<number>;
}
