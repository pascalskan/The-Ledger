import type { SubmissionStatus } from "./codes";
import { RefusedError } from "./errors";

// The state machine of a submission (§4.2): pending_review to approved, rejected or withdrawn, the
// last three final. "Under review" is not a status: it is `openedAt` set. Who may act is not here:
// approval-policy.ts holds that for open, approve and reject; withdrawal is the submitter's own.

export type SubmissionAction = "open" | "approve" | "reject" | "withdraw";

export interface SubmissionState {
  readonly status: SubmissionStatus;
  readonly openedAt: Date | null;
}

/** What says whose opening it was. Absent where only the state is asked. */
export interface OpeningFacts {
  readonly openedBy?: string | null;
  readonly submitterId?: string;
  readonly isDirect?: boolean;
}

/**
 * Whether the opening stops a withdrawal. A direct cost that its own sender opened first counts as
 * not opened (§4.2).
 */
export function reviewStarted(row: Pick<SubmissionState, "openedAt"> & OpeningFacts): boolean {
  const ownOpening = row.isDirect === true && row.openedBy != null && row.openedBy === row.submitterId;
  return row.openedAt !== null && !ownOpening;
}

export type SubmissionChange =
  /** The row is as asked: answer with it and write nothing. */
  | { readonly kind: "already" }
  /** Write this status; `open` keeps pending_review and sets `openedAt`. */
  | { readonly kind: "change"; readonly to: SubmissionStatus };

/** Whether the request is for a state the row already has. For `open`, any final row too. */
export function isAlreadyDone(action: SubmissionAction, state: SubmissionState): boolean {
  switch (action) {
    case "open":
      return state.openedAt !== null || state.status !== "pending_review";
    case "approve":
      return state.status === "approved";
    case "reject":
      return state.status === "rejected";
    case "withdraw":
      return state.status === "withdrawn";
  }
}

const RESULT: Record<SubmissionAction, SubmissionStatus> = {
  open: "pending_review",
  approve: "approved",
  reject: "rejected",
  withdraw: "withdrawn",
};

export function planSubmissionChange(
  action: SubmissionAction,
  state: SubmissionState & OpeningFacts,
): SubmissionChange {
  if (isAlreadyDone(action, state)) return { kind: "already" };
  if (state.status !== "pending_review") throw new RefusedError("ALREADY_DECIDED");
  if (action === "withdraw" && reviewStarted(state)) throw new RefusedError("REVIEW_STARTED");
  return { kind: "change", to: RESULT[action] };
}

/**
 * Approving needs an open first (§4.7 step 7). The one exception is a late acceptance, a timesheet
 * with `heldShiftId` set. Apart from the state change, because other checks of §4.7 come between.
 */
export function assertOpenedForApproval(openedAt: Date | null, heldShiftId: string | null): void {
  if (openedAt === null && heldShiftId === null) throw new RefusedError("OPEN_REQUIRED");
}

export const isFinished = (jobStatus: string): boolean => jobStatus === "closed" || jobStatus === "cancelled";

/** A finished job takes a decision or a file only for a cost that arrived late (D-35). Opening is not asked. */
export function assertJobTakes(jobStatus: string, lateCost: boolean): void {
  if (isFinished(jobStatus) && !lateCost) throw new RefusedError("JOB_NOT_OPEN");
}
