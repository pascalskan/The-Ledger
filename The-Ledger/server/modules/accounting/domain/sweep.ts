import { correctionNotice, sameSentValue, type Held, type SentValue } from "./differs";
import type { Provider } from "./providers";
import { decide, mayMoveProvider, type Decision, type RowFacts } from "./state-machine";
import type { SyncStatus } from "./values";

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

/** A row as the sweep judges it. */
export interface SweepRow {
  readonly syncId: string;
  readonly recordId: string;
  readonly jobId: string;
  readonly provider: Provider;
  readonly status: SyncStatus;
  readonly failureCode: string | null;
  readonly needsCheck: boolean;
  readonly unsettled: boolean;
  readonly neverAttempted: boolean;
  readonly excluded: boolean;
  readonly attemptCount: number;
  readonly held: Held;
  readonly stored: SentValue & { readonly sequence: number; readonly correctionId: string | null };
  readonly approvedOn: string;
  readonly sendRequestId: string | null;
  readonly nextAttempt: boolean;
  readonly correctionRequiredFor: string | null;
}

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
  readonly values: SweepRow["stored"];
}

/** Only what differs from the row. */
export interface SweepPatch {
  readonly values?: SweepRow["stored"];
  readonly status?: SyncStatus;
  readonly attemptCount?: number;
  readonly failureCode?: string | null;
  readonly clearRequest?: true;
  readonly queuedNow?: true;
  readonly clearNextAttempt?: true;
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

const storedValues = (facts: ExpenseFacts): SweepRow["stored"] => ({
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

  const before: RowFacts = {
    status: row.status,
    failureCode: row.failureCode,
    needsCheck: row.needsCheck,
    unsettled: row.unsettled,
    excluded: row.excluded,
    attemptCount: row.attemptCount,
    held: row.held,
    current: values,
    neverAttempted: row.neverAttempted,
    approvedOn: row.approvedOn,
    sendFrom,
  };
  const swept = decide(before, { type: "sweep", previous: row.stored });
  let now = after(before, swept);
  const decisions = [swept];
  // A row the table lets move, holding nothing, takes the default provider, however it came to be elsewhere.
  const moves = defaultProvider !== null && defaultProvider !== row.provider && mayMoveProvider(now);
  if (moves) {
    const moved = decide(now, { type: "new_default" });
    decisions.push(moved);
    now = after(now, moved);
  }
  const changes = decisions.flatMap((decision) => (decision.kind === "change" ? [decision.change] : []));

  const sentChanged = !sameSentValue(row.stored, values);
  const valuesChanged =
    sentChanged || row.stored.sequence !== values.sequence || row.stored.correctionId !== values.correctionId;
  // Only a change of what is sent says anything of a correction: one of a description does not.
  const notice = sentChanged
    ? correctionNotice(values, row.held, facts.correctionId, row.correctionRequiredFor)
    : "none";

  const patch: SweepPatch = {
    ...(valuesChanged ? { values } : {}),
    ...(now.status === row.status ? {} : { status: now.status }),
    ...(now.attemptCount === row.attemptCount ? {} : { attemptCount: now.attemptCount }),
    ...(now.failureCode === row.failureCode ? {} : { failureCode: now.failureCode }),
    ...(row.sendRequestId !== null && changes.some((change) => change.request === "cleared")
      ? { clearRequest: true as const }
      : {}),
    ...(changes.some((change) => change.queuedAt === "now") ? { queuedNow: true as const } : {}),
    ...(row.nextAttempt && changes.some((change) => change.nextAttempt === "cleared")
      ? { clearNextAttempt: true as const }
      : {}),
    ...(notice === "none" ? {} : { correctionRequiredFor: notice === "report" ? facts.correctionId : null }),
  };
  const moveTo = moves ? defaultProvider : null;
  return Object.keys(patch).length === 0 && moveTo === null ? null : { kind: "update", patch, moveTo };
}
