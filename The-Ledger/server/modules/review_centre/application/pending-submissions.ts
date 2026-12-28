import type { UnitOfWork } from "../../../platform";
import type { PendingSubmissions } from "../../operational";
import type { IssueRepository, SubmissionRepository } from "../domain/repositories";

// What Operational asks before a job is cancelled (§4.8, §4.9): counts and losses from one list, and
// the problems nobody has acknowledged.

export function createPendingSubmissions(
  submissions: SubmissionRepository<UnitOfWork>,
  issues: Pick<IssueRepository<UnitOfWork>, "listUnacknowledgedSerious">,
): PendingSubmissions {
  return {
    async countForJob(uow, jobId) {
      const counts = { timesheet: 0, report: 0, expense: 0 };
      for (const row of await submissions.listUnsettled(uow, jobId)) if (row.pending) counts[row.type] += 1;
      return counts;
    },
    async lossesForJob(uow, jobId) {
      return (await submissions.listUnsettled(uow, jobId))
        .filter((row) => !row.pending)
        .map(({ submissionId, type }) => ({ submissionId, type }));
    },
    unacknowledgedSeriousIssues: (uow, jobId) => issues.listUnacknowledgedSerious(uow, jobId),
  };
}
