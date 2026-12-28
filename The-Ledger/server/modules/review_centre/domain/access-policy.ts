import { assertReviewerInScope, isOwn, type Reviewer } from "./approval-policy";

// What a reviewer may read (§4.4): outside their scope a row does not exist, and these are the only
// rules that say what is left out of one they may see.

export interface Viewer {
  readonly userId: string;
  readonly role: "ceo" | "pm";
}

/** The CEO reads all of the company; a PM what is on a job they manage now, its history included. */
export function inReviewerScope(viewer: Viewer, jobManagerId: string): boolean {
  return viewer.role === "ceo" || viewer.userId === jobManagerId;
}

/** A problem on a job a PM does not manage now is not found; a CEO has the whole company (§5.5). */
export function assertIssueInScope(actor: Reviewer, managesJob: boolean): void {
  assertReviewerInScope(actor, managesJob);
}

/**
 * The jobs whose problems a list may hold, or null for the whole company. A job asked for outside a
 * PM's scope leaves none.
 */
export function listedIssueJobs(
  viewer: Viewer,
  asked: string | null,
  managed: readonly string[],
): readonly string[] | null {
  if (viewer.role === "ceo") return asked === null ? null : [asked];
  if (asked === null) return managed;
  return managed.includes(asked) ? [asked] : [];
}

/**
 * Whether the viewer is shown a timesheet's rate and value (D-26, D-32): a PM only for hours they
 * could check, so not for hours accepted late, which only the CEO checks, nor for their own. Asked of
 * the header and the shift's facts alone, for every answer, whatever its state.
 */
export function seesTimesheetPrice(
  viewer: Viewer,
  row: { readonly heldShiftId: string | null; readonly submitterId: string; readonly workOf: string | null },
): boolean {
  if (viewer.role === "ceo") return true;
  return row.heldShiftId === null && !isOwn(viewer, row);
}

/** A possible decider of a pending, unopened item sees its summary and nothing of its content (§4.2). */
export function needsOpen(canDecide: boolean, openedAt: Date | null): boolean {
  return canDecide && openedAt === null;
}
