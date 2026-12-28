import { RefusedError } from "./errors";
import { isAlreadyDone, planSubmissionChange, type SubmissionState } from "./submission";

// Who may open, approve and reject a submission (§4.3). The only place these rules are written.

export interface Decider {
  /** `user` for a signed-in person; anything else is automation. */
  readonly kind: string;
  readonly causationId: string | null;
  readonly userId: string;
  /** As `lockAndConfirm` confirmed it, or null if it did not. */
  readonly role: "ceo" | "pm" | "worker" | null;
}

/** What decides whether anyone but the sender of a re-entry could decide it (§4.16). */
export interface OnlyCeoFacts {
  /** Some CEO other than the actor is active. */
  readonly anotherCeoActive: boolean;
  /** The job's manager, or null if it names none. */
  readonly jobManagerId: string | null;
  /** That person is an active user with the role `pm` or `ceo`. */
  readonly jobManagerActive: boolean;
}

export interface SubmissionToDecide extends SubmissionState {
  readonly submitterId: string;
  /** On a re-entry, the departed person whose work it is (D-36); else null. */
  readonly workOf: string | null;
  /** Read for a CEO's own re-entry. Null gives no exception to rule 3. */
  readonly onlyCeo: OnlyCeoFacts | null;
  readonly requiresCeo: boolean;
  /** Whether the actor manages the submission's job now (`isJobManager`, under the job lock). */
  readonly actorManagesJob: boolean;
}

export type ApproverAction = "open" | "approve" | "reject";

/** An actor who passed rule 1. */
export type Reviewer = Decider & { readonly role: "ceo" | "pm" };

/** Rule 1: a live human user, no causation, `ceo` or `pm`. */
function assertHumanReviewer(actor: Decider): asserts actor is Reviewer {
  if (actor.kind !== "user" || actor.causationId !== null || (actor.role !== "ceo" && actor.role !== "pm")) {
    throw new RefusedError("FORBIDDEN");
  }
}

/**
 * Rules 1 and 2, which issues share: a reviewer, and for a PM a job they manage now. Outside their
 * jobs the row does not exist.
 */
export function assertReviewerInScope(actor: Decider, actorManagesJob: boolean): asserts actor is Reviewer {
  assertHumanReviewer(actor);
  if (actor.role === "pm" && !actorManagesJob) throw new RefusedError("NOT_FOUND");
}

/**
 * Rule 3's one exception (D-36): a CEO deciding the re-entry they sent themselves, when no other CEO
 * is active and either the item is the CEO's alone or the job's manager is not someone else who can
 * decide it. The decision's audit entry then says `onlyCeo`.
 */
export function isOnlyCeoException(actor: Decider, row: SubmissionToDecide): boolean {
  const facts = row.onlyCeo;
  if (actor.role !== "ceo" || actor.userId !== row.submitterId) return false;
  if (row.workOf === null || row.workOf === actor.userId || facts === null || facts.anotherCeoActive) return false;
  return (
    row.requiresCeo ||
    !facts.jobManagerActive ||
    facts.jobManagerId === row.submitterId ||
    facts.jobManagerId === row.workOf
  );
}

/**
 * Rules 3 and 4. A manager may decide hours they typed in or closed (D-32): nothing here asks who
 * made them.
 */
function assertMayDecide(actor: Decider, row: SubmissionToDecide): void {
  const own = actor.userId === row.submitterId || actor.userId === row.workOf;
  if (own && !isOnlyCeoException(actor, row)) throw new RefusedError("OWN_SUBMISSION");
  if (row.requiresCeo && actor.role === "pm") throw new RefusedError("CEO_REQUIRED");
}

/**
 * The one order of every command: rule 1, scope, "already in that state", rules 3 and 4, then the
 * state machine. So a barred PM who repeats a decision gets `already` and is answered with the row.
 * `proceed` says the change may be written, subject to the command's other checks.
 */
export function assertApproverAuthority(
  action: ApproverAction,
  actor: Decider,
  row: SubmissionToDecide,
): "already" | "proceed" {
  assertReviewerInScope(actor, row.actorManagesJob);
  if (isAlreadyDone(action, row)) return "already";
  assertMayDecide(actor, row);
  planSubmissionChange(action, row);
  return "proceed";
}

/** Whether the viewer is a possible decider of a pending row: what a reviewer is shown. */
export function canDecide(actor: Decider, row: SubmissionToDecide): boolean {
  if (row.status !== "pending_review") return false;
  try {
    assertReviewerInScope(actor, row.actorManagesJob);
    assertMayDecide(actor, row);
  } catch (error) {
    if (error instanceof RefusedError) return false;
    throw error;
  }
  return true;
}
