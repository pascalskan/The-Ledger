import type { IssueStatus } from "./codes";
import { InvalidValueError, RefusedError } from "./errors";
import { RejectionReason } from "./reason";

// The issue lifecycle (§4.2, §5.3): open, acknowledged, in_progress, resolved, closed. A command
// checks in this order: scope; `isIssueStepDone`; the job is open; then `planIssueChange` or
// `planIssueClose`. No clock here: `now` is passed in.

export type IssueStep = "acknowledge" | "start" | "resolve" | "close";

export interface IssueState {
  readonly status: IssueStatus;
  readonly acknowledgedAt: Date | null;
  readonly inProgressAt: Date | null;
  readonly resolvedAt: Date | null;
  readonly closedAt: Date | null;
}

/** How long a resolved issue stays `resolved`; also for a filter on status. */
export const RESOLVED_ISSUE_OPEN_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The status an issue reads as: a `resolved` one more than 7 days old reads as `closed` (OQ4-04),
 * and nothing is written.
 */
export function issueStatusAt(issue: IssueState, now: Date): IssueStatus {
  if (issue.status !== "resolved" || issue.resolvedAt === null) return issue.status;
  return now.getTime() - issue.resolvedAt.getTime() > RESOLVED_ISSUE_OPEN_MS ? "closed" : "resolved";
}

/** Whether the step's stamp is already set: the command then answers with the row. */
export function isIssueStepDone(issue: IssueState, step: IssueStep, now: Date): boolean {
  switch (step) {
    case "acknowledge":
      return issue.acknowledgedAt !== null;
    case "start":
      return issue.inProgressAt !== null;
    case "resolve":
      return issue.resolvedAt !== null;
    case "close":
      return issue.closedAt !== null || issueStatusAt(issue, now) === "closed";
  }
}

const STEPS: Record<Exclude<IssueStep, "close">, { from: readonly IssueStatus[]; to: IssueStatus }> = {
  acknowledge: { from: ["open"], to: "acknowledged" },
  start: { from: ["acknowledged"], to: "in_progress" },
  resolve: { from: ["acknowledged", "in_progress"], to: "resolved" },
};

/** The status after acknowledge, start or resolve. A done step is the caller's to answer first. */
export function planIssueChange(issue: IssueState, step: Exclude<IssueStep, "close">): IssueStatus {
  const { from, to } = STEPS[step];
  if (!from.includes(issue.status)) throw new RefusedError("INVALID_TRANSITION");
  return to;
}

/**
 * Close. From `resolved`, by either reviewer and with no reason. From `open` or `acknowledged`,
 * only the CEO, as invalid or duplicate, with a reason; a blank one counts as not given. Returns the
 * reason to store. A done close is the caller's to answer first; an issue that reads as closed is
 * refused here too, so it is never written.
 */
export function planIssueClose(
  issue: IssueState,
  role: "ceo" | "pm",
  rawReason: unknown,
  now: Date,
): RejectionReason | null {
  const given =
    rawReason !== undefined && rawReason !== null && !(typeof rawReason === "string" && rawReason.trim() === "");
  const status = issueStatusAt(issue, now);
  if (status === "resolved") {
    if (given) throw new InvalidValueError("reason", "not_allowed", "A resolved issue takes no reason.");
    return null;
  }
  if (status !== "open" && status !== "acknowledged") {
    throw new RefusedError("INVALID_TRANSITION");
  }
  if (role !== "ceo") throw new RefusedError("FORBIDDEN");
  if (!given) throw new RefusedError("REASON_REQUIRED");
  return new RejectionReason(rawReason);
}
