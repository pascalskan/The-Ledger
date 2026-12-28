import { NotDecidedError, RefusedError } from "./errors";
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

export interface SubmissionToDecide extends SubmissionState {
  readonly submitterId: string;
  readonly requiresCeo: boolean;
  /** Whether the actor manages the submission's job now (`isJobManager`, under the job lock). */
  readonly actorManagesJob: boolean;
  /** Facts of the shift of a timesheet; null for other types. */
  readonly recordedBy: string | null;
  readonly pmClosedBy: string | null;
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

/** Rules 3 to 5. */
function assertMayDecide(actor: Decider, row: SubmissionToDecide): void {
  if (actor.userId === row.submitterId) throw new RefusedError("OWN_SUBMISSION");
  if (row.requiresCeo && actor.role === "pm") throw new RefusedError("CEO_REQUIRED");
  // Rule 5, whether a PM may decide hours they entered or closed, awaits the owner: OQ4-01.
  if (actor.role === "pm" && (row.recordedBy === actor.userId || row.pmClosedBy === actor.userId)) {
    throw new NotDecidedError("OQ4-01");
  }
}

/**
 * The one order of every command: rule 1, scope, "already in that state", rules 3 to 5, then the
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

/**
 * Whether the viewer is a possible decider of a pending row: what a reviewer is shown. An undecided
 * case answers false, so that one row cannot break a page; the commands still throw.
 *
 * False therefore also means "undecided" (OQ4-01). It must not be read as the "could not decide" of
 * §4.2, which shows the full content.
 */
export function canDecide(actor: Decider, row: SubmissionToDecide): boolean {
  if (row.status !== "pending_review") return false;
  try {
    assertReviewerInScope(actor, row.actorManagesJob);
    assertMayDecide(actor, row);
  } catch (error) {
    if (error instanceof RefusedError || error instanceof NotDecidedError) return false;
    throw error;
  }
  return true;
}
