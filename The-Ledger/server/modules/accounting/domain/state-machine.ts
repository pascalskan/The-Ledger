import { differs, sameSentValue, type Held, type SentValue } from "./differs";
import {
  FAILURE_CODES,
  MAX_ATTEMPTS,
  type Answer,
  type LateOutcome,
  type Operation,
  type Outcome,
  type SettledAs,
  type SyncStatus,
} from "./values";

// The one state machine (Phase 6 specification §4.3): the trigger table, the outcomes table and the late
// answers. The sweep, the claim, step 3, the passed lease and every command ask here. No I/O: times are
// said as `now` or `after_retry`, which the SQL turns into `clock_timestamp()`.

export type StateName = "P" | "S" | "Y" | "F" | "M" | "K" | "C" | "U" | "X";

export interface RowFacts {
  readonly status: SyncStatus;
  readonly failureCode: string | null;
  readonly needsCheck: boolean;
  /** The row's attempt is unsettled (§3.2): see `isUnsettled`. */
  readonly unsettled: boolean;
  readonly excluded: boolean;
  readonly attemptCount: number;
  readonly held: Held;
  /** What Financial last answered. */
  readonly current: SentValue;
  /** No attempt row exists at all. */
  readonly neverAttempted: boolean;
  /** UTC days, `YYYY-MM-DD`. */
  readonly approvedOn: string;
  readonly sendFrom: string | null;
}

export const isUnsettled = (attempt: {
  readonly outcome: Outcome | null;
  readonly settledAs: SettledAs | null;
  readonly lateOutcome: LateOutcome | null;
}): boolean =>
  attempt.outcome === "unknown" &&
  attempt.settledAs === null &&
  (attempt.lateOutcome === null || attempt.lateOutcome === "unknown");

export function stateName(row: RowFacts): StateName {
  if (row.status === "syncing") return "S";
  if (row.unsettled) return "U";
  if (row.needsCheck) return "C";
  switch (row.status) {
    case "pending":
      return "P";
    case "synced":
      return "Y";
    case "failed":
      return "F";
    case "not_needed":
      return "X";
    case "needs_attention":
      return row.failureCode === FAILURE_CODES.cannotCorrect ? "K" : "M";
  }
}

/** The row's columns after a trigger; `kept`, `now` and `after_retry` are for the write to carry out. */
export interface Change {
  readonly status: SyncStatus;
  readonly request: "kept" | "cleared" | "new";
  readonly queuedAt: "kept" | "now";
  readonly nextAttempt: "kept" | "cleared" | "after_retry";
  readonly attemptCount: number;
  readonly failureCode: string | null;
  readonly needsCheck: boolean;
  readonly excluded: boolean;
  /** `default`: the row moves to the default provider. */
  readonly provider: "kept" | "default";
  /** `this`: `check_attempt_id` becomes the attempt that answered late. */
  readonly checkAttempt: "kept" | "cleared" | "this";
}

export type RefusalCode =
  | "NOT_WAITING"
  | "NOT_RETRYABLE"
  | "SETTLE_FIRST"
  | "SENDING"
  | "NOT_UNSETTLED"
  | "ANSWER_NOT_OFFERED"
  | "EXCLUDED";

export type Decision =
  /** The row stays as it is; the caller still stores what Financial answered. */
  | { readonly kind: "keep" }
  | { readonly kind: "change"; readonly change: Change; readonly operation?: Operation }
  | { readonly kind: "refused"; readonly code: RefusalCode }
  /** A cell written "—": the trigger does not reach such a row. */
  | { readonly kind: "not_applicable" };

const keep: Decision = { kind: "keep" };
const notApplicable: Decision = { kind: "not_applicable" };
const refused = (code: RefusalCode): Decision => ({ kind: "refused", code });

const unchangedRow = (row: RowFacts): Change => ({
  status: row.status,
  request: "kept",
  queuedAt: "kept",
  nextAttempt: "kept",
  attemptCount: row.attemptCount,
  failureCode: row.failureCode,
  needsCheck: row.needsCheck,
  excluded: row.excluded,
  provider: "kept",
  checkAttempt: "kept",
});

const changed = (row: RowFacts, change: Partial<Change>, operation?: Operation): Decision => ({
  kind: "change",
  change: { ...unchangedRow(row), ...change },
  ...(operation === undefined ? {} : { operation }),
});

// The effects of §4.3.
const cleared = { nextAttempt: "cleared", attemptCount: 0, failureCode: null } as const;
const fresh: Partial<Change> = { ...cleared, status: "pending", request: "cleared", queuedAt: "now" };
const again: Partial<Change> = { ...cleared, status: "pending" };
const done = (held: Held): Partial<Change> => ({
  ...cleared,
  status: held.state === "nothing" ? "not_needed" : "synced",
  request: "cleared",
});
const beforeSendFromRow: Partial<Change> = {
  ...cleared,
  status: "not_needed",
  request: "cleared",
  failureCode: FAILURE_CODES.beforeSendFrom,
};
/** State C: flagged by a late answer. */
const flaggedRow: Partial<Change> = {
  status: "needs_attention",
  nextAttempt: "cleared",
  failureCode: FAILURE_CODES.lateAnswer,
};

const beforeSendFrom = (row: RowFacts): boolean => row.sendFrom !== null && row.approvedOn < row.sendFrom;

/** Never attempted, holding nothing and approved before `send_from`: nothing reopens it. */
const shutOut = (row: RowFacts, held: Held = row.held): boolean =>
  row.neverAttempted && held.state === "nothing" && beforeSendFrom(row);

/** A row that may change provider, and so takes the default one when it holds nothing (§3.2). */
export const mayMoveProvider = (row: Pick<RowFacts, "held" | "status" | "unsettled" | "needsCheck">): boolean =>
  row.held.state === "nothing" && row.status !== "syncing" && !row.unsettled && !row.needsCheck;

export type Trigger =
  /** `previous` is the sent value stored before; the row already has the new one. */
  | { readonly type: "sweep"; readonly previous: SentValue }
  | {
      readonly type: "claim";
      readonly canUpdate: boolean;
      readonly canVoid: boolean;
      /** See `typedByHand`. */
      readonly typedByHand: boolean;
    }
  | { readonly type: "new_default" }
  /** The row's `sendFrom` is already the new one. */
  | { readonly type: "send_from_later" }
  | { readonly type: "send_from_earlier" }
  | { readonly type: "ask" }
  | { readonly type: "retry" }
  | { readonly type: "exclude" }
  | { readonly type: "include" }
  /** `held` is what `heldAfterAnswer` gives; the attempt is the one named, for the first two answers. */
  | {
      readonly type: "answer";
      readonly answer: Extract<Answer, "current" | "nothing">;
      readonly held: Held;
    }
  | {
      readonly type: "answer";
      readonly answer: Extract<Answer, "attempt" | "unchanged">;
      readonly held: Held;
      readonly operation: Operation;
      /** A later attempt of the row was accepted, in time or late. */
      readonly laterAccepted: boolean;
    };

type AnswerTrigger = Extract<Trigger, { type: "answer" }>;

function swept(row: RowFacts, state: StateName, previous: SentValue): Decision {
  if (sameSentValue(previous, row.current)) return keep;
  if (differs(row.current, row.held)) {
    if (shutOut(row)) return keep;
    if (state === "Y" || state === "X") return changed(row, fresh);
    return state === "F" || state === "M" || state === "K" ? changed(row, again) : keep;
  }
  return state === "P" || state === "F" || state === "M" || state === "K" ? changed(row, done(row.held)) : keep;
}

function claimed(row: RowFacts, state: StateName, claim: Extract<Trigger, { type: "claim" }>): Decision {
  if ((state !== "P" && state !== "F") || row.excluded) return notApplicable;
  if (!differs(row.current, row.held)) return changed(row, done(row.held));
  const operation: Operation = row.held.state !== "present" ? "create" : row.current.voided ? "void" : "update";
  const cannot =
    (operation === "update" && !claim.canUpdate) ||
    (operation === "void" && !claim.canVoid) ||
    (operation !== "create" && claim.typedByHand);
  return cannot
    ? changed(row, { status: "needs_attention", nextAttempt: "cleared", failureCode: FAILURE_CODES.cannotCorrect })
    : changed(row, { status: "syncing", nextAttempt: "cleared", failureCode: null }, operation);
}

function newDefault(row: RowFacts, state: StateName): Decision {
  if (row.held.state !== "nothing") return keep;
  if (state === "P" || state === "F" || state === "M") return changed(row, { ...fresh, provider: "default" });
  return state === "X" ? changed(row, { provider: "default" }) : keep;
}

function retried(row: RowFacts, state: StateName): Decision {
  if (row.excluded) return refused("EXCLUDED");
  switch (state) {
    case "P":
      return keep;
    case "F":
    case "M":
    case "K":
      return changed(row, { ...again, request: "new" });
    case "C":
    case "U":
      return refused("SETTLE_FIRST");
    case "S":
    case "Y":
    case "X":
      return refused("NOT_RETRYABLE");
  }
}

function excluded(row: RowFacts, state: StateName): Decision {
  if (state === "S") return refused("SENDING");
  if (state === "C" || state === "U") return refused("SETTLE_FIRST");
  return row.excluded ? keep : changed(row, { excluded: true, request: "cleared" });
}

function answered(row: RowFacts, state: StateName, given: AnswerTrigger): Decision {
  if (state === "S") return refused("SENDING");
  if (given.answer === "attempt" || given.answer === "unchanged") {
    if (state !== "C" && state !== "U") return refused("NOT_UNSETTLED");
    if (given.answer === "unchanged" && (given.operation === "create" || given.laterAccepted)) {
      return refused("ANSWER_NOT_OFFERED");
    }
  }
  const settled = { needsCheck: false, checkAttempt: "cleared" } as const;
  if (differs(row.current, given.held) && !shutOut(row, given.held)) return changed(row, { ...fresh, ...settled });
  if (shutOut(row, given.held)) {
    if (state === "X" && row.failureCode === FAILURE_CODES.beforeSendFrom) return keep;
    return changed(row, { ...beforeSendFromRow, ...settled });
  }
  return changed(row, { ...done(given.held), ...settled });
}

export function decide(row: RowFacts, trigger: Trigger): Decision {
  const state = stateName(row);
  switch (trigger.type) {
    case "sweep":
      return swept(row, state, trigger.previous);
    case "claim":
      return claimed(row, state, trigger);
    case "new_default":
      return newDefault(row, state);
    case "send_from_later":
      return state !== "X" && shutOut(row) ? changed(row, beforeSendFromRow) : keep;
    case "send_from_earlier":
      return state === "X" && row.failureCode === FAILURE_CODES.beforeSendFrom && !beforeSendFrom(row)
        ? changed(row, fresh)
        : keep;
    case "ask":
      return state === "P" && !row.excluded ? changed(row, { request: "new" }) : refused("NOT_WAITING");
    case "retry":
      return retried(row, state);
    case "exclude":
      return excluded(row, state);
    case "include":
      return row.excluded ? changed(row, { excluded: false, queuedAt: "now" }) : keep;
    case "answer":
      return answered(row, state, trigger);
  }
}

export interface Recorded {
  readonly outcome: Outcome;
  /** The provider's code of a `refused` send. */
  readonly errorCode: string | null;
  /** What the attempt sent. */
  readonly sent: SentValue;
  /** What is held if the send was accepted (`heldFromAccepted`). */
  readonly heldIfAccepted: Held;
  readonly retryEnabled: boolean;
}

/**
 * The outcomes table: step 3, a passed lease, and a late answer that is the answer. `row.current` is what
 * Financial answers now. The row always leaves `syncing`: a flag blocks claims, never recording.
 */
export function recordOutcome(row: RowFacts, recorded: Recorded): Decision {
  const state = stateName(row);
  if (state !== "S" && state !== "U") return notApplicable;
  const flagged = row.needsCheck;
  switch (recorded.outcome) {
    case "accepted": {
      const still = differs(row.current, recorded.heldIfAccepted);
      if (!flagged) return changed(row, still ? fresh : done(recorded.heldIfAccepted));
      return changed(row, {
        ...flaggedRow,
        request: "cleared",
        attemptCount: 0,
        queuedAt: still ? "now" : "kept",
      });
    }
    case "refused":
    case "not_reached": {
      const attemptCount = row.attemptCount + 1;
      if (flagged) return changed(row, { ...flaggedRow, attemptCount });
      if (!sameSentValue(row.current, recorded.sent)) {
        return changed(row, differs(row.current, row.held) ? again : done(row.held));
      }
      return !recorded.retryEnabled || attemptCount >= MAX_ATTEMPTS
        ? changed(row, {
            status: "needs_attention",
            nextAttempt: "cleared",
            attemptCount,
            failureCode: FAILURE_CODES.maxRetries,
          })
        : changed(row, { status: "failed", nextAttempt: "after_retry", attemptCount, failureCode: recorded.errorCode });
    }
    case "unknown":
      return changed(row, {
        status: "needs_attention",
        nextAttempt: "cleared",
        failureCode: FAILURE_CODES.outcomeUnknown,
      });
    case "not_made":
      return flagged
        ? changed(row, flaggedRow)
        : changed(row, { status: "pending", nextAttempt: "cleared", failureCode: null });
  }
}

/** A `syncing` row whose lease has passed: without `called_at` no call was made. */
export const leaseOutcome = (called: boolean): Extract<Outcome, "unknown" | "not_made"> =>
  called ? "unknown" : "not_made";

export interface Late extends Omit<Recorded, "outcome"> {
  readonly outcome: LateOutcome;
  /** The answering attempt is the one the row is unsettled on: its answer is the answer. */
  readonly toUnsettledAttempt: boolean;
  /** The person's answer about that attempt, if one was given. */
  readonly settledAs: SettledAs | null;
  readonly newerAttempt: boolean;
}

/** An answer for an attempt that already has an outcome. The caller writes `late_outcome` in any case. */
export function lateAnswer(row: RowFacts, late: Late): Decision {
  if (late.toUnsettledAttempt) {
    return late.outcome === "unknown" ? keep : recordOutcome(row, late);
  }
  const contradicts =
    late.settledAs !== null &&
    ((late.outcome === "accepted" && late.settledAs !== "attempt") ||
      ((late.outcome === "refused" || late.outcome === "not_reached") && late.settledAs === "attempt"));
  if (!contradicts && !late.newerAttempt) return keep;
  const flag = { needsCheck: true, checkAttempt: "this" } as const;
  const state = stateName(row);
  return state === "S" || state === "U"
    ? changed(row, flag)
    : changed(row, { ...flaggedRow, ...flag, request: "cleared" });
}

export type AccountingStatus =
  | "not_queued"
  | "waiting"
  | "sending"
  | "sent"
  | "recorded_by_hand"
  | "retry_required"
  | "needs_attention"
  | "not_needed"
  | "do_not_send";

/** `accountingStatus` of the responses. Nothing says `sent` unless a provider confirmed what is held. */
export function displayStatus(
  row: {
    readonly status: SyncStatus;
    readonly needsCheck: boolean;
    readonly excluded: boolean;
    readonly confirmedHow: "provider" | "by_hand" | null;
  } | null,
): AccountingStatus {
  if (row === null) return "not_queued";
  if (row.needsCheck) return "needs_attention";
  if (row.excluded && row.status !== "syncing") return "do_not_send";
  switch (row.status) {
    case "pending":
      return "waiting";
    case "syncing":
      return "sending";
    case "synced":
      return row.confirmedHow === "provider" ? "sent" : "recorded_by_hand";
    case "failed":
      return "retry_required";
    case "needs_attention":
      return "needs_attention";
    case "not_needed":
      return "not_needed";
  }
}
