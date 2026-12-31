import type { AccountingStatus } from "./state-machine";
import type { Provider } from "./providers";
import type { ConfirmedHow, HeldState, LateOutcome, Operation, Outcome, SettledAs, SyncStatus } from "./values";

// What the record list, the record and the summary ask of the database (Phase 6 specification §5, §6).

/** Every status a row can show: `not_queued` is a record with no row. */
export const ROW_STATUSES = [
  "waiting",
  "sending",
  "sent",
  "recorded_by_hand",
  "retry_required",
  "needs_attention",
  "not_needed",
  "do_not_send",
] as const satisfies readonly Exclude<AccountingStatus, "not_queued">[];
export type RowStatus = (typeof ROW_STATUSES)[number];

export interface RecordFilter {
  readonly status?: RowStatus | undefined;
  readonly provider?: Provider | undefined;
  readonly jobId?: string | undefined;
  readonly correctionRequired?: boolean | undefined;
}

/** A row as a response needs it. Times are ISO text to the microsecond. */
export interface RecordRow {
  readonly syncId: string;
  readonly createdAt: string;
  readonly recordId: string;
  readonly jobId: string;
  readonly provider: Provider;
  readonly status: SyncStatus;
  readonly needsCheck: boolean;
  readonly excluded: boolean;
  readonly correctionRequired: boolean;
  readonly unsettledAttemptId: string | null;
  readonly checkAttemptId: string | null;
  readonly failureCode: string | null;
  readonly attemptCount: number;
  readonly nextAttemptAt: string | null;
  readonly excludedReason: string | null;
  readonly version: string;
  readonly answerNote: string | null;
  readonly current: {
    readonly amount: string;
    readonly currency: string;
    readonly entryDate: string;
    readonly category: string;
    readonly voided: boolean;
    readonly sequence: number;
  };
  readonly held: {
    readonly state: HeldState;
    readonly amount: string | null;
    readonly entryDate: string | null;
    readonly category: string | null;
    readonly externalId: string | null;
    readonly confirmedAt: string | null;
    readonly how: ConfirmedHow | null;
  };
}

export interface AttemptRow {
  readonly attemptId: string;
  readonly attemptNo: number;
  readonly operation: Operation;
  readonly amount: string;
  readonly sequence: number;
  readonly requestedBy: string | null;
  readonly createdAt: string;
  readonly outcome: Outcome | null;
  readonly errorCode: string | null;
  readonly externalId: string | null;
  readonly lateOutcome: LateOutcome | null;
  readonly settledAs: SettledAs | null;
  readonly simulated: boolean;
}

export interface Summary {
  /** One number for every status, zero included. */
  readonly counts: Readonly<Record<RowStatus, number>>;
  readonly correctionRequired: number;
  /** Rows of the simulated provider. */
  readonly simulated: number;
}

/** Newest first: the key of the last row of the page before. */
export interface RecordKey {
  readonly createdAt: string;
  readonly syncId: string;
}

export interface RecordRepository<Unit> {
  list(uow: Unit, filter: RecordFilter, after: RecordKey | null, limit: number): Promise<readonly RecordRow[]>;
  one(uow: Unit, recordId: string): Promise<RecordRow | null>;
  /** At most 200, in no order. */
  many(uow: Unit, recordIds: readonly string[]): Promise<readonly RecordRow[]>;
  /** Newest first, those numbered below `before`. */
  attempts(uow: Unit, syncId: string, before: number | null, limit: number): Promise<readonly AttemptRow[]>;
  summary(uow: Unit): Promise<Summary>;
  enabledProviders(uow: Unit): Promise<readonly Provider[]>;
}

