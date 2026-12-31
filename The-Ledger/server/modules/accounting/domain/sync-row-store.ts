import type { HeldRecord } from "./held";
import type { Provider } from "./providers";
import type { SendColumns } from "./send-columns";
import type { StoredValues } from "./sweep";
import type { LateOutcome, Operation, Outcome, RequestEnding, RequestScope, SettledAs, SyncStatus } from "./values";

// A row, its sends and the request above them, as the sending and the CEO's commands read and write them
// (Phase 6 specification §4.5, §4.6). `infrastructure/` answers.

export type { StoredValues };

export interface SyncRow {
  readonly syncId: string;
  readonly recordId: string;
  readonly jobId: string;
  readonly approvedOn: string;
  readonly currency: string;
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
  /** `leased_until` is later than now. */
  readonly leased: boolean;
  /** Times as ISO text to the microsecond. */
  readonly held: HeldRecord;
  readonly stored: StoredValues;
  readonly correctionRequiredFor: string | null;
  /** New with every change of the row. */
  readonly version: string;
}

/** What one send froze (T6-4), the request it is made under included. */
export interface AttemptPayload {
  readonly attemptId: string;
  readonly provider: Provider;
  readonly operation: Operation;
  readonly reference: string;
  readonly sendKey: string;
  readonly amount: string;
  readonly currency: string;
  readonly entryDate: string;
  readonly category: string;
  readonly jobId: string;
  readonly sequence: number;
  readonly correctionId: string | null;
  readonly followsCorrection: boolean;
  readonly requestId: string | null;
  readonly requestedBy: string | null;
}

export interface Attempt extends AttemptPayload {
  readonly syncId: string;
  readonly attemptNo: number;
  readonly simulated: boolean;
  readonly called: boolean;
  readonly externalId: string | null;
  readonly lateExternalId: string | null;
  readonly outcome: Outcome | null;
  readonly settledAs: SettledAs | null;
  readonly lateOutcome: LateOutcome | null;
  /** What the row held before this send, money and times as the text stored. */
  readonly prior: HeldRecord;
}

export interface SendRequest {
  readonly requestId: string;
  readonly provider: Provider;
  readonly requestedBy: string;
  readonly scope: RequestScope;
  readonly recordCount: number;
  /** The records named, each once; null for `all`. */
  readonly recordIds: readonly string[] | null;
  /** ISO text to the microsecond. */
  readonly createdAt: string;
  readonly endedAt: string | null;
  readonly endedHow: string | null;
}

/**
 * What the other books hold, and who says so: `by` says it now (null for a provider's answer); `restored`
 * writes the record's own `confirmed_*` back, which is what `unchanged` does.
 */
export type HeldWrite = { readonly record: HeldRecord } & ({ readonly by: string | null } | { readonly restored: true });

/** One statement over a row; the provider moves in a statement of its own (§3.3). */
export interface RowWrite extends Omit<SendColumns, "provider"> {
  readonly values?: StoredValues;
  /** The correction to report as required, or null to close the one reported. */
  readonly correctionRequiredFor?: string | null;
  /** A claim: the attempt the row has in hand and how long the lease runs. */
  readonly claim?: { readonly attemptId: string; readonly leaseMs: number };
  /** `this` of `checkAttempt`. */
  readonly checkedAttemptId?: string;
  /** Needed with `retryLater`. */
  readonly retryMinutes?: number;
  readonly held?: HeldWrite;
  /** The row leaves `syncing`. Only the worker may write the lease. */
  readonly endsLease?: true;
  /** The first call, if there was none before. */
  readonly calledFirst?: true;
  readonly answerNote?: string;
  readonly exclusion?: { readonly by: string; readonly reason: string } | null;
  /** A request naming the row. */
  readonly sendRequestId?: string;
}

export interface SyncRowStore<Unit> {
  /** The rows of these records, locked `FOR NO KEY UPDATE` in ascending `sync_id` (10b). */
  lockRows(uow: Unit, recordIds: readonly string[]): Promise<readonly SyncRow[]>;
  /** Locked `FOR NO KEY UPDATE`. */
  lockRow(uow: Unit, syncId: string): Promise<SyncRow | null>;
  /** Oldest first. Asked in its own statement, after the rows are locked. */
  attemptsOf(uow: Unit, syncIds: readonly string[]): Promise<readonly Attempt[]>;
  /** Answers `next_attempt_at` as ISO text if `retryLater` set it, else null. Always a new version. */
  write(uow: Unit, syncId: string, write: RowWrite): Promise<string | null>;
  moveTo(uow: Unit, syncId: string, provider: Provider): Promise<void>;
  /** Null if it had ended. */
  endRequest(uow: Unit, requestId: string, how: RequestEnding): Promise<SendRequest | null>;
}
