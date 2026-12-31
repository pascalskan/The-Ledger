import type { Change, RowFacts } from "./state-machine";
import type { HeldState, SyncStatus } from "./values";

// The two steps around `decide` that everything changing a row shares: a row as the state machine reads
// it, and what a `Change` writes of the queue's columns.

/** A row's columns that `decide` reads. */
export interface RowColumns {
  readonly status: SyncStatus;
  readonly failureCode: string | null;
  readonly needsCheck: boolean;
  readonly excluded: boolean;
  readonly attemptCount: number;
  readonly heldState: HeldState;
  readonly heldAmount: string | null;
  readonly heldEntryDate: string | null;
  readonly heldCategory: string | null;
  readonly currentVoided: boolean;
  readonly currentAmount: string;
  readonly currentEntryDate: string;
  readonly currentCategory: string;
  readonly approvedOn: string;
}

export function rowFacts(
  row: RowColumns,
  /** `unsettled`: any send of the row is, whichever it names. */
  sends: { readonly unsettled: boolean; readonly neverAttempted: boolean },
  sendFrom: string | null,
): RowFacts {
  return {
    status: row.status,
    failureCode: row.failureCode,
    needsCheck: row.needsCheck,
    unsettled: sends.unsettled,
    excluded: row.excluded,
    attemptCount: row.attemptCount,
    held: { state: row.heldState, amount: row.heldAmount, entryDate: row.heldEntryDate, category: row.heldCategory },
    current: {
      voided: row.currentVoided,
      amount: row.currentAmount,
      entryDate: row.currentEntryDate,
      category: row.currentCategory,
    },
    neverAttempted: sends.neverAttempted,
    approvedOn: row.approvedOn,
    sendFrom,
  };
}

/** Only what differs from the row. The provider and the flags of a person's answer are the caller's. */
export interface QueuePatch {
  readonly status?: SyncStatus;
  readonly attemptCount?: number;
  readonly failureCode?: string | null;
  readonly clearRequest?: true;
  readonly queuedNow?: true;
  readonly clearNextAttempt?: true;
}

/** Of the changes decided one after another on a row: none writes nothing. */
export function queuePatch(
  row: {
    readonly status: SyncStatus;
    readonly attemptCount: number;
    readonly failureCode: string | null;
    readonly sendRequestId: string | null;
    readonly nextAttempt: boolean;
  },
  changes: readonly Change[],
): QueuePatch {
  const last = changes[changes.length - 1];
  if (last === undefined) return {};
  return {
    ...(last.status === row.status ? {} : { status: last.status }),
    ...(last.attemptCount === row.attemptCount ? {} : { attemptCount: last.attemptCount }),
    ...(last.failureCode === row.failureCode ? {} : { failureCode: last.failureCode }),
    ...(row.sendRequestId !== null && changes.some((change) => change.request === "cleared")
      ? { clearRequest: true as const }
      : {}),
    ...(changes.some((change) => change.queuedAt === "now") ? { queuedNow: true as const } : {}),
    ...(row.nextAttempt && changes.some((change) => change.nextAttempt === "cleared")
      ? { clearNextAttempt: true as const }
      : {}),
  };
}
