import { MAX_LIMIT, type UnitOfWork } from "../../../platform";
import type { IssueStatus, IssueType, Severity, SubmissionFlag } from "../domain/codes";
import { issueStatusAt } from "../domain/issue";
import type { FilePurpose, StoredFile, StoredIssue } from "../domain/repositories";
import type { ReviewDependencies } from "./context";
import { personRefs, type PersonRef } from "./people";

// `IssueView` (§6.3), built for a page at a time: each of its reads is one set for the whole page.

export interface FileRef {
  readonly fileId: string;
  readonly purpose: FilePurpose;
  readonly position: number;
  readonly observationNo: number | null;
  readonly contentType: string;
  readonly byteSize: number;
  readonly arrived: boolean;
}

export interface IssueView {
  readonly issueId: string;
  readonly job: { readonly jobId: string; readonly title: string };
  readonly siteId: string;
  readonly reporter: PersonRef;
  readonly issueType: IssueType;
  readonly severity: Severity;
  readonly title: string;
  readonly description: string;
  readonly costRequest: boolean;
  /** As it reads now: a resolution more than 7 days old reads as `closed` (OQ4-04). */
  readonly status: IssueStatus;
  readonly createdAt: Date;
  readonly capturedAt: Date | null;
  readonly offlineQueued: boolean;
  readonly assignmentRemovedAt: Date | null;
  readonly acknowledgedAt: Date | null;
  readonly acknowledgedBy: PersonRef | null;
  readonly inProgressAt: Date | null;
  readonly inProgressBy: PersonRef | null;
  readonly resolvedAt: Date | null;
  readonly resolvedBy: PersonRef | null;
  readonly closedAt: Date | null;
  readonly closedBy: PersonRef | null;
  readonly resolutionNote: string | null;
  readonly closeReason: string | null;
  readonly photos: readonly FileRef[];
  readonly expenseSubmissionIds: readonly string[];
  readonly flags: readonly { readonly code: SubmissionFlag }[];
}

export function blocks<T>(items: readonly T[]): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += MAX_LIMIT) result.push(items.slice(start, start + MAX_LIMIT));
  return result;
}

export const fileRef = (f: StoredFile): FileRef => ({
  fileId: f.fileId,
  purpose: f.purpose,
  position: f.position,
  observationNo: f.observationNo,
  contentType: f.contentType,
  byteSize: f.byteSize,
  arrived: f.storageKey !== null,
});

/**
 * The views of these issues, in their order. `managerId` is a PM's own id: of the expenses that name
 * an issue they are shown those on jobs they manage now; null shows the CEO all.
 */
export async function issueViews(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  issues: readonly StoredIssue[],
  managerId: string | null,
  now: Date,
): Promise<IssueView[]> {
  const issueIds = issues.map((issue) => issue.issueId);
  const links = await deps.issues.listExpenseLinks(uow, issueIds);
  const photos = await deps.files.listForIssues(uow, issueIds);
  const jobs = new Map<string, { title: string; assignedPmId: string }>();
  for (const block of blocks([...new Set([...issues, ...links].map((row) => row.jobId))])) {
    for (const job of await deps.jobs.getJobContexts(uow, block)) jobs.set(job.jobId, job);
  }
  const person = await personRefs(
    deps.users,
    uow,
    issues.flatMap((i) => [i.reportedBy, i.acknowledgedBy, i.inProgressBy, i.resolvedBy, i.closedBy]),
  );
  const stamp = (userId: string | null) => (userId === null ? null : person(userId));
  return issues.map((issue) => {
    const job = jobs.get(issue.jobId);
    if (job === undefined) throw new Error("An issue names a job Operational does not know");
    const files = photos.filter((f) => f.issueId === issue.issueId).map(fileRef);
    const flags: SubmissionFlag[] = [];
    if (files.some((f) => !f.arrived)) flags.push("files_missing");
    if (issue.assignmentRemovedAt !== null) flags.push("assignment_ended");
    return {
      issueId: issue.issueId,
      job: { jobId: issue.jobId, title: job.title },
      siteId: issue.siteId,
      reporter: person(issue.reportedBy),
      issueType: issue.issueType,
      severity: issue.severity,
      title: issue.title,
      description: issue.description,
      costRequest: issue.costRequest,
      status: issueStatusAt(issue, now),
      createdAt: issue.createdAt,
      capturedAt: issue.capturedAt,
      offlineQueued: issue.offlineQueued,
      assignmentRemovedAt: issue.assignmentRemovedAt,
      acknowledgedAt: issue.acknowledgedAt,
      acknowledgedBy: stamp(issue.acknowledgedBy),
      inProgressAt: issue.inProgressAt,
      inProgressBy: stamp(issue.inProgressBy),
      resolvedAt: issue.resolvedAt,
      resolvedBy: stamp(issue.resolvedBy),
      closedAt: issue.closedAt,
      closedBy: stamp(issue.closedBy),
      resolutionNote: issue.resolutionNote,
      closeReason: issue.closeReason,
      photos: files,
      expenseSubmissionIds: links
        .filter((l) => l.issueId === issue.issueId && (managerId === null || jobs.get(l.jobId)?.assignedPmId === managerId))
        .map((l) => l.submissionId),
      flags: flags.map((code) => ({ code })),
    };
  });
}
