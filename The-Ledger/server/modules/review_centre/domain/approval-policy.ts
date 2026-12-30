import { isOwn, mayDecideOwnDirectCost } from "./access-policy";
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

/** What decides whether anyone but the sender of a re-entry could decide it (§4.16), as read. */
export interface OnlyCeoFacts {
  /** The company's active CEOs, read with a limit of 3: two may be the sender and `work_of`. */
  readonly activeCeoIds: readonly string[];
  /** The job's manager, with their status and role as Identity gives them. */
  readonly jobManager: {
    readonly userId: string;
    readonly status: "invited" | "active" | "deactivated";
    readonly role: "ceo" | "pm" | "worker";
  };
}

export interface SubmissionToDecide extends SubmissionState {
  readonly submitterId: string;
  /** On a re-entry, the departed person whose work it is (D-36); else null. */
  readonly workOf: string | null;
  /** A cost added without a worker (§4.5a). */
  readonly isDirect: boolean;
  /** Needed where `needsOnlyCeoFacts` holds, else null will do. */
  readonly onlyCeoFacts: OnlyCeoFacts | null;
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

export { isOwn };

/** A problem on a job a PM does not manage now is not found; a CEO has the whole company (§5.5). */
export function assertIssueInScope(actor: Reviewer, managesJob: boolean): void {
  assertReviewerInScope(actor, managesJob);
}

/** A CEO looking at a re-entry they sent themselves of another's work: the case of rule 3's exception for re-entries (D-36). */
export function needsOnlyCeoFacts(actor: Decider, row: SubmissionToDecide): boolean {
  return actor.role === "ceo" && actor.userId === row.submitterId && row.workOf !== null && row.workOf !== actor.userId;
}

/**
 * Rule 3's exception for re-entries (D-36): that CEO decides it when no CEO who may is active, and either the
 * item is the CEO's alone or the job's manager is not someone who may. The sender and `work_of` count
 * as neither. Call it for the audit mark `onlyCeo` after `assertApproverAuthority` returned `proceed`.
 */
export function isOnlyCeoException(actor: Decider, row: SubmissionToDecide): boolean {
  if (!needsOnlyCeoFacts(actor, row)) return false;
  const facts = row.onlyCeoFacts;
  // A plain Error: a fault of the caller, never an answer for the user.
  if (facts === null) throw new Error("The only-CEO facts of a CEO's own re-entry were not read");
  if (facts.activeCeoIds.some((userId) => !isOwn({ userId }, row))) return false;
  if (!facts.activeCeoIds.includes(actor.userId)) throw new Error("activeCeoIds does not name the acting CEO");
  const { userId, status, role } = facts.jobManager;
  if (status !== "active" || role === "worker" || isOwn({ userId }, row)) return true;
  // The manager may decide it, unless it is a CEO's alone. The two facts are read one after the
  // other, so a manager can be a CEO whom the list does not name yet.
  return row.requiresCeo && role !== "ceo";
}

/**
 * Phase 5's check for a correction of one's own entry (Phase 5 spec §4.3): a CEO who sent a direct
 * cost, or entered another's work again, is the only CEO who could decide on it. A job's manager does
 * not count here, since a manager cannot decide a correction.
 */
export function isOnlyCeoForCorrection(
  actor: { readonly userId: string; readonly role: string },
  item: { readonly submitterId: string; readonly workOf: string | null; readonly isDirect: boolean },
  activeCeoIds: readonly string[],
): boolean {
  if (actor.role !== "ceo" || actor.userId !== item.submitterId) return false;
  if (!item.isDirect && (item.workOf === null || item.workOf === actor.userId)) return false;
  return activeCeoIds.every((userId) => userId === actor.userId || userId === item.workOf);
}

/** Rule 3's exception for direct costs (§4.5a): a direct cost of one's own, which no action but rejecting is barred from. */
function isOwnDirectCostToDecide(action: ApproverAction, actor: Decider, row: SubmissionToDecide): boolean {
  return action !== "reject" && row.isDirect && actor.userId === row.submitterId && mayDecideOwnDirectCost(actor);
}

/**
 * Rules 3 and 4. A manager may decide hours they typed in or closed (D-32): nothing here asks who
 * made them.
 */
function assertMayDecide(action: ApproverAction, actor: Decider, row: SubmissionToDecide): void {
  if (isOwn(actor, row) && !isOwnDirectCostToDecide(action, actor, row) && !isOnlyCeoException(actor, row)) {
    throw new RefusedError("OWN_SUBMISSION");
  }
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
  assertMayDecide(action, actor, row);
  planSubmissionChange(action, row);
  return "proceed";
}

/** Whether the viewer is a possible decider of a pending row: what a reviewer is shown. */
export function canDecide(actor: Decider, row: SubmissionToDecide): boolean {
  if (row.status !== "pending_review") return false;
  try {
    assertReviewerInScope(actor, row.actorManagesJob);
    assertMayDecide("approve", actor, row);
  } catch (error) {
    if (error instanceof RefusedError) return false;
    throw error;
  }
  return true;
}
