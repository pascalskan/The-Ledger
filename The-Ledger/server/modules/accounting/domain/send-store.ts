import type { Provider } from "./providers";
import type { AttemptPayload, SyncRow, SyncRowStore } from "./sync-row-store";
import type { LateOutcome, Outcome, RequestScope } from "./values";

// What the sending asks of the database (Phase 6 specification §4.5). `infrastructure/` answers.

export interface OpenRequest {
  readonly requestId: string;
  readonly provider: Provider;
  readonly requestedBy: string;
  readonly scope: RequestScope;
  readonly recordCount: number;
}

export interface Eligibility {
  readonly providers: readonly Provider[];
  readonly automatic: boolean;
  readonly skip: readonly string[];
}

export interface SendRepository<Unit> extends SyncRowStore<Unit> {
  openRequests(uow: Unit): Promise<readonly OpenRequest[]>;
  /** Ends it as `done` if it was made over a minute ago and nothing is left under it; says whether it did. */
  endIfDone(uow: Unit, requestId: string): Promise<boolean>;
  /** Rows `syncing` with the lease passed, without a lock. */
  passedLeases(uow: Unit): Promise<readonly string[]>;
  /** The oldest queued row that may be sent, locked `FOR NO KEY UPDATE SKIP LOCKED`. */
  nextEligible(uow: Unit, of: Eligibility): Promise<SyncRow | null>;
  /** The open request that covers the row: its own, else the newest `all` whose cutoff it is inside. */
  coveringRequest(uow: Unit, syncId: string): Promise<OpenRequest | null>;
  /** `prior` is taken from the row by the database. Before any change to the row in the same unit. */
  insertAttempt(uow: Unit, syncId: string, attemptNo: number, payload: AttemptPayload): Promise<void>;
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
