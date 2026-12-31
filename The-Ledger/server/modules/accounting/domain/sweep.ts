import { correctionNotice, sameSentValue, type SentValue } from "./differs";
import type { Provider } from "./providers";
import { queuePatch, rowFacts, type QueuePatch, type RowColumns } from "./row-change";
import { decide, mayMoveProvider, type Decision, type RowFacts } from "./state-machine";

// What the sweep does with one expense (Phase 6 specification §4.4). One function says it, asked twice:
// without a lock, to find the records that need a unit at all, and again under the lock to write.

/** An expense entry as `financial_normalization` answers it. */
export interface ExpenseFacts {
  readonly recordId: string;
  readonly jobId: string;
  readonly currency: string;
  readonly amount: string;
  readonly voided: boolean;
  readonly sequence: number;
  readonly correctionId: string | null;
  readonly entryDate: string;
  readonly category: string;
  /** ISO, UTC. */
  readonly approvedAt: string;
}

/** A row as the sweep judges it: the `current_*` columns are what Financial answered when last read. */
export interface SweepRow extends RowColumns {
  readonly syncId: string;
  readonly recordId: string;
  readonly jobId: string;
  readonly provider: Provider;
  readonly currentSequence: number;
  readonly currentCorrectionId: string | null;
  readonly unsettled: boolean;
  readonly neverAttempted: boolean;
  /** A send called and not yet answered: the row keeps its provider (§3.3). */
  readonly callOut: boolean;
  readonly sendRequestId: string | null;
  readonly nextAttempt: boolean;
  readonly correctionRequiredFor: string | null;
}

/** The values a row stores of what Financial answers. */
export type StoredValues = SentValue & { readonly sequence: number; readonly correctionId: string | null };

export interface SweepSettings {
  /** Null while there is none, or it is not enabled. */
  readonly defaultProvider: Provider | null;
  readonly sendFrom: string | null;
}

export interface NewRow {
  readonly recordId: string;
  readonly jobId: string;
  readonly approvedOn: string;
  readonly provider: Provider;
  readonly currency: string;
  readonly values: StoredValues;
}

/** Only what differs from the row. */
export interface SweepPatch extends QueuePatch {
  readonly values?: StoredValues;
  /** The correction to report as required, or null to close the one reported. */
  readonly correctionRequiredFor?: string | null;
}

export type Judgement =
  | { readonly kind: "insert"; readonly row: NewRow }
  | {
      readonly kind: "update";
      readonly patch: SweepPatch;
      /** A statement of its own, after the patch. */
      readonly moveTo: Provider | null;
    };

const storedValues = (facts: ExpenseFacts): StoredValues => ({
  voided: facts.voided,
  amount: facts.amount,
  entryDate: facts.entryDate,
  category: facts.category,
  sequence: facts.sequence,
  correctionId: facts.correctionId,
});

const after = (row: RowFacts, decision: Decision): RowFacts =>
  decision.kind === "change"
    ? {
        ...row,
        status: decision.change.status,
        failureCode: decision.change.failureCode,
        attemptCount: decision.change.attemptCount,
      }
    : row;

export function judge(row: SweepRow | null, facts: ExpenseFacts, settings: SweepSettings): Judgement | null {
  const { defaultProvider, sendFrom } = settings;
  const values = storedValues(facts);
  if (row === null) {
    const approvedOn = facts.approvedAt.slice(0, 10);
    if (defaultProvider === null || sendFrom === null || approvedOn < sendFrom || facts.voided) return null;
    const { recordId, jobId, currency } = facts;
    return { kind: "insert", row: { recordId, jobId, approvedOn, provider: defaultProvider, currency, values } };
  }

  const stored: StoredValues = {
    voided: row.currentVoided,
    amount: row.currentAmount,
    entryDate: row.currentEntryDate,
    category: row.currentCategory,
    sequence: row.currentSequence,
    correctionId: row.currentCorrectionId,
  };
  const before: RowFacts = { ...rowFacts(row, row, sendFrom), current: values };
  const swept = decide(before, { type: "sweep", previous: stored });
  let now = after(before, swept);
  const decisions = [swept];
  // A row the table lets move, holding nothing, takes the default provider, however it came to be elsewhere.
  const moves =
    !row.callOut && defaultProvider !== null && defaultProvider !== row.provider && mayMoveProvider(now);
  if (moves) {
    const moved = decide(now, { type: "new_default" });
    decisions.push(moved);
    now = after(now, moved);
  }
  const changes = decisions.flatMap((decision) => (decision.kind === "change" ? [decision.change] : []));

  const sentChanged = !sameSentValue(stored, values);
  const valuesChanged =
    sentChanged || stored.sequence !== values.sequence || stored.correctionId !== values.correctionId;
  // Only a change of what is sent says anything of a correction: one of a description does not.
  const notice = sentChanged
    ? correctionNotice(values, before.held, facts.correctionId, row.correctionRequiredFor)
    : "none";

  const patch: SweepPatch = {
    ...(valuesChanged ? { values } : {}),
    ...queuePatch(row, changes),
    ...(notice === "none" ? {} : { correctionRequiredFor: notice === "report" ? facts.correctionId : null }),
  };
  const moveTo = moves ? defaultProvider : null;
  return Object.keys(patch).length === 0 && moveTo === null ? null : { kind: "update", patch, moveTo };
}
