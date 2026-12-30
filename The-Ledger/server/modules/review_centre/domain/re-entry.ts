import type { Lineage } from "./correction";
import type { SubmissionStatus, SubmissionType } from "./codes";
import { takesNew } from "./intake";

// Entering a departed person's rejected report or cost again (§4.16), where no store is needed.

/** Whose work a row is: the sender's, or the departed person's a manager entered it for. */
export const authorOf = (row: { readonly submitterId: string; readonly workOf: string | null }): string =>
  row.workOf ?? row.submitterId;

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
  row: {
    readonly submissionId: string;
    readonly type: SubmissionType;
    readonly status: SubmissionStatus;
    readonly isDirect: boolean;
  },
  { mayEnter, authorLeft, corrected, jobStatus, lineage }: ReentryFacts,
): boolean {
  if (row.type === "timesheet" || row.status !== "rejected" || row.isDirect) return false;
  if (!mayEnter || !authorLeft || corrected || !takesNew(row.type, jobStatus)) return false;
  return lineage === null || (!lineage.live && lineage.latestRejected === row.submissionId);
}
