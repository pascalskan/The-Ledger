import type { Lineage } from "./correction";
import type { SubmissionStatus, SubmissionType } from "./codes";

// Entering a departed person's rejected report or cost again (§4.16), where no store is needed.

/** Whether a job in this state still takes this type again: a cost may be late (§4.5). */
export function takesAgain(type: "report" | "expense", jobStatus: string): boolean {
  if (jobStatus === "draft") return false;
  return type === "expense" || (jobStatus !== "closed" && jobStatus !== "cancelled");
}

export interface ReentryFacts {
  /** A CEO, or a PM who manages the row's job now. */
  readonly mayEnter: boolean;
  /** The author's status is `deactivated`. */
  readonly authorLeft: boolean;
  /** A correction of the row that was not withdrawn is stored. */
  readonly corrected: boolean;
  readonly jobStatus: string;
  /** Of the shift's reports; null for a cost. */
  readonly lineage: Lineage | null;
}

/** Whether §4.16's checks would pass for this viewer now: `canReenter`. */
export function canReenter(
  row: { readonly submissionId: string; readonly type: SubmissionType; readonly status: SubmissionStatus },
  { mayEnter, authorLeft, corrected, jobStatus, lineage }: ReentryFacts,
): boolean {
  if (row.type === "timesheet" || row.status !== "rejected") return false;
  if (!mayEnter || !authorLeft || corrected || !takesAgain(row.type, jobStatus)) return false;
  return lineage === null || (!lineage.live && lineage.latestRejected === row.submissionId);
}
