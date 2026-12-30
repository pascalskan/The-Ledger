
// What a reviewer may read (§4.4): outside their scope a row does not exist, and these are the only
// rules that say what is left out of one they may see.

export interface Viewer {
  readonly userId: string;
  readonly role: "ceo" | "pm";
}

/** Whether the item is the actor's own: they sent it, or it is their work entered again (D-36). */
export function isOwn(
  actor: { readonly userId: string },
  row: { readonly submitterId: string; readonly workOf: string | null },
): boolean {
  return actor.userId === row.submitterId || actor.userId === row.workOf;
}

// Direct costs (§4.5a, D-48): who may do what with one, in this one place (D-43).

/** Who may add a direct cost at all. Which jobs, `mayAddDirectCost` says. */
export function directCostRoles(): readonly Viewer["role"][] {
  return ["ceo", "pm"];
}

/** A CEO to any job; a PM to a job they manage now. Outside it the job is not found. */
export function mayAddDirectCost(viewer: Viewer, jobManagerId: string): boolean {
  return inReviewerScope(viewer, jobManagerId);
}

/** The one person who may open and approve a direct cost they added themselves; never reject it. */
export function mayDecideOwnDirectCost(actor: { readonly role: string | null }): boolean {
  return actor.role === "ceo";
}

/** Adding it is approving it: their own, with no receipt declared that they would have to look at. */
export function directCostCountsAtOnce(actor: { readonly role: string | null }, hasReceipt: boolean): boolean {
  return mayDecideOwnDirectCost(actor) && !hasReceipt;
}

/** The CEO reads all of the company; a PM what is on a job they manage now, its history included. */
export function inReviewerScope(viewer: Viewer, jobManagerId: string): boolean {
  return viewer.role === "ceo" || viewer.userId === jobManagerId;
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
