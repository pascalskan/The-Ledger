import { NotDecidedError, RefusedError } from "./errors";
import { isAlreadyDone, type SubmissionState } from "./submission";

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

/** Rule 1: a live human user, no causation, `ceo` or `pm`. */
function assertHumanReviewer(actor: Decider): void {
  if (actor.kind !== "user" || actor.causationId !== null || (actor.role !== "ceo" && actor.role !== "pm")) {
    throw new RefusedError("FORBIDDEN");
  }
}

/** Rule 2: a PM sees only the jobs they manage now; outside them the row does not exist. */
function assertInScope(actor: Decider, row: SubmissionToDecide): void {
  if (actor.role === "pm" && !row.actorManagesJob) throw new RefusedError("NOT_FOUND");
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
 * The one order of every command: rule 1, scope, "already in that state", then rules 3 to 5. So a
 * barred PM who repeats a decision gets `already` and is answered with the row. On `proceed` the
 * caller goes on to `planSubmissionChange` and its other checks.
 */
export function assertApproverAuthority(
  action: ApproverAction,
  actor: Decider,
  row: SubmissionToDecide,
): "already" | "proceed" {
  assertHumanReviewer(actor);
  assertInScope(actor, row);
  if (isAlreadyDone(action, row)) return "already";
  assertMayDecide(actor, row);
  return "proceed";
}

/** Whether the viewer is a possible decider of a pending row: what a reviewer is shown. */
export function canDecide(actor: Decider, row: SubmissionToDecide): boolean {
  if (row.status !== "pending_review") return false;
  try {
    assertHumanReviewer(actor);
    assertInScope(actor, row);
    assertMayDecide(actor, row);
  } catch (error) {
    if (error instanceof RefusedError) return false;
    throw error;
  }
  return true;
}
