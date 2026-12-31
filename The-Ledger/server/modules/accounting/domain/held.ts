import { sameSentValue } from "./differs";
import type { Held, SentValue } from "./differs";
import type { Answer, ConfirmedHow, Operation } from "./values";

// What the other books are recorded as holding after a send is accepted or a person answers (Phase 6
// specification §4.3, §4.6).

/**
 * The columns `held_*`, `external_id` and `confirmed_*`. `confirmedBy` and `confirmedAt` are null where the
 * write itself says who and when; a value restored from `prior` keeps its own.
 */
export interface HeldRecord extends Held {
  readonly sequence: number | null;
  readonly attemptId: string | null;
  readonly externalId: string | null;
  readonly confirmedHow: ConfirmedHow | null;
  readonly confirmedBy: string | null;
  readonly confirmedAt: string | null;
}

/** What an attempt froze, with the id the provider gave it, in time or late. */
export interface SentAttempt {
  readonly attemptId: string;
  readonly operation: Operation;
  readonly amount: string;
  readonly entryDate: string;
  readonly category: string;
  readonly sequence: number;
  readonly externalId: string | null;
  readonly prior: HeldRecord;
}

const unconfirmed = { confirmedBy: null, confirmedAt: null };

function fromAttempt(attempt: SentAttempt, confirmedHow: ConfirmedHow, keptId: string | null): HeldRecord {
  const removed = attempt.operation === "void";
  return {
    state: removed ? "removed" : "present",
    amount: removed ? "0.00" : attempt.amount,
    entryDate: attempt.entryDate,
    category: attempt.category,
    sequence: attempt.sequence,
    attemptId: attempt.attemptId,
    externalId: attempt.externalId ?? keptId,
    confirmedHow,
    ...unconfirmed,
  };
}

/** A `create` makes a new entry, so only an `update` or `void` without an id keeps the id already known. */
const keptId = (attempt: SentAttempt, known: string | null): string | null =>
  attempt.operation === "create" ? null : known;

export const heldFromAccepted = (attempt: SentAttempt, before: HeldRecord): HeldRecord =>
  fromAttempt(attempt, "provider", keptId(attempt, before.externalId));

const holdingNothing: HeldRecord = {
  state: "nothing",
  amount: null,
  entryDate: null,
  category: null,
  sequence: null,
  attemptId: null,
  externalId: null,
  confirmedHow: "by_hand",
  ...unconfirmed,
};

/** Only `attempt` and `current` take an id the person gives. */
export type AnswerGiven =
  | { readonly answer: "attempt"; readonly attempt: SentAttempt; readonly externalId: string | null }
  | { readonly answer: "unchanged"; readonly attempt: SentAttempt }
  | {
      readonly answer: "current";
      readonly current: SentValue;
      readonly sequence: number;
      readonly externalId: string | null;
    }
  | { readonly answer: "nothing" };

export function heldAfterAnswer(given: AnswerGiven, before: HeldRecord): HeldRecord {
  switch (given.answer) {
    case "attempt": {
      const { attempt, externalId } = given;
      const held = fromAttempt(attempt, "by_hand", keptId(attempt, attempt.prior.externalId));
      return externalId === null ? held : { ...held, externalId };
    }
    case "unchanged":
      return given.attempt.prior;
    case "nothing":
      return holdingNothing;
    case "current": {
      const { current, sequence, externalId } = given;
      if (current.voided && before.state === "nothing") return holdingNothing;
      // The entry the row already holds is the same one, unless it was removed and is now typed again.
      const sameEntry = before.state === "present" || (before.state === "removed" && current.voided);
      const kept = sameEntry ? before.externalId : null;
      // Another id than the one kept names another entry, which no send of the row is known to have made.
      const anotherEntry = externalId !== null && kept !== null && externalId !== kept;
      return {
        state: current.voided ? "removed" : "present",
        amount: current.voided ? "0.00" : current.amount,
        entryDate: current.entryDate,
        category: current.category,
        sequence,
        attemptId: sameEntry && !anotherEntry ? before.attemptId : null,
        externalId: externalId ?? kept,
        confirmedHow: "by_hand",
        ...unconfirmed,
      };
    }
  }
}

/** An entry a person typed: no send of The Ledger made it, and no id of it is known. */
export const typedByHand = (held: HeldRecord): boolean =>
  held.confirmedHow === "by_hand" && held.attemptId === null && held.externalId === null;

/** Whether the two say the same is in the books: the state and the values. */
export const sameEntry = (held: HeldRecord, other: HeldRecord): boolean =>
  held.state === other.state &&
  (held.state === "nothing" ||
    sameSentValue(
      { voided: false, amount: held.amount!, entryDate: held.entryDate!, category: held.category! },
      { voided: false, amount: other.amount!, entryDate: other.entryDate!, category: other.category! },
    ));

/**
 * Whether an attempt's `prior` is still the last word on the books, so that `unchanged` may restore it
 * (§4.6): what is held equals it, or is just what that very attempt made. The attempt's id alone does not
 * say so: a value a person typed over it (`current`) keeps the id, with a later sequence.
 */
export const priorStillStands = (
  held: HeldRecord,
  attempt: Pick<SentAttempt, "attemptId" | "sequence" | "prior">,
): boolean =>
  (held.attemptId === attempt.attemptId && held.sequence === attempt.sequence) ||
  (sameEntry(held, attempt.prior) && held.externalId === attempt.prior.externalId);
