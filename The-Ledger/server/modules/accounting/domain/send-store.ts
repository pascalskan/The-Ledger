import type { HeldRecord } from "./held";
import type { Provider } from "./providers";
import type { SendColumns } from "./send-columns";
import type { SentValue } from "./differs";
import type {
  LateOutcome,
  Operation,
  Outcome,
  RequestEnding,
  RequestScope,
  SettledAs,
  SyncStatus,
} from "./values";

// What the sending asks of the database (Phase 6 specification §4.5). `infrastructure/` answers.

export interface OpenRequest {
  readonly requestId: string;
  readonly provider: Provider;
  readonly requestedBy: string;
  readonly scope: RequestScope;
  readonly recordCount: number;
}

/** A row's copy of what Financial last answered. */
export type StoredValues = SentValue & { readonly sequence: number; readonly correctionId: string | null };

export interface SendRow {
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
  readonly sendRequestId: string | null;
  readonly nextAttempt: boolean;
  /** `leased_until` is later than now. */
  readonly leased: boolean;
  readonly held: HeldRecord;
  readonly stored: StoredValues;
  readonly correctionRequiredFor: string | null;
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
  readonly outcome: Outcome | null;
  readonly settledAs: SettledAs | null;
  readonly lateOutcome: LateOutcome | null;
}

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
  /** What a provider confirmed, now. */
  readonly held?: HeldRecord;
  /** The first call, if there was none before. */
  readonly calledFirst?: true;
}

export interface Eligibility {
  readonly providers: readonly Provider[];
  readonly automatic: boolean;
  readonly skip: readonly string[];
}

export interface SendRepository<Unit> {
  openRequests(uow: Unit): Promise<readonly OpenRequest[]>;
  /** False if it had ended. */
  endRequest(uow: Unit, requestId: string, how: RequestEnding): Promise<boolean>;
  /** Ends it as `done` if it was made over a minute ago and nothing is left under it; says whether it did. */
  endIfDone(uow: Unit, requestId: string): Promise<boolean>;
  /** Rows `syncing` with the lease passed, without a lock. */
  passedLeases(uow: Unit): Promise<readonly string[]>;
  /** The oldest queued row that may be sent, locked `FOR NO KEY UPDATE SKIP LOCKED`. */
  nextEligible(uow: Unit, of: Eligibility): Promise<SendRow | null>;
  /** The open request that covers the row: its own, else the newest `all` whose cutoff it is inside. */
  coveringRequest(uow: Unit, syncId: string): Promise<OpenRequest | null>;
  /** Locked `FOR NO KEY UPDATE`. */
  lockRow(uow: Unit, syncId: string): Promise<SendRow | null>;
  /** Oldest first. Asked in its own statement, after the row is locked. */
  attemptsOf(uow: Unit, syncId: string): Promise<readonly Attempt[]>;
  /** `prior` is taken from the row by the database. Before any change to the row in the same unit. */
  insertAttempt(uow: Unit, syncId: string, attemptNo: number, payload: AttemptPayload): Promise<void>;
  /** Answers `next_attempt_at` as ISO text if `retryLater` set it, else null. */
  write(uow: Unit, syncId: string, write: RowWrite): Promise<string | null>;
  moveTo(uow: Unit, syncId: string, provider: Provider): Promise<void>;
  markCalled(uow: Unit, attemptId: string): Promise<void>;
  writeOutcome(
    uow: Unit,
    attemptId: string,
    outcome: Outcome,
    errorCode: string | null,
    externalId: string | null,
  ): Promise<void>;
  writeLate(uow: Unit, attemptId: string, outcome: LateOutcome, externalId: string | null): Promise<void>;
}
