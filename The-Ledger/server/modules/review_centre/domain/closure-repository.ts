import type { IssueStatus, Severity } from "./codes";

// What closing a job reads of this module's own items beside its submissions (§4.9). A file of its
// own: closing is a job of its own.

/** A problem report that is not resolved: `open`, `acknowledged` or `in_progress`. */
export interface UnfinishedIssue {
  readonly issueId: string;
  readonly severity: Severity;
  readonly status: IssueStatus;
  readonly title: string;
}

export interface ClosureRepository<Unit> {
  /** The job's unfinished problem reports, oldest first. No lock. */
  listUnfinishedIssues(unit: Unit, jobId: string): Promise<readonly UnfinishedIssue[]>;
}
