import type { UnitOfWork } from "../../../platform";
import type { SubmissionToDecide } from "../domain/approval-policy";
import type { SubmissionType } from "../domain/codes";
import { RefusedError } from "../domain/errors";
import type { SubmissionHeader } from "../domain/repositories";
import { authorOf } from "../domain/re-entry";
import type { ReviewDependencies } from "./context";
import { rowsToDecide, type ReviewActor } from "./review-context";
import type { ReviewReads } from "./review-reads";

// What the commands on one submission share: the locks of §4.12, the row as the rules take it, and
// the source their entries name.

/**
 * The submission under its locks, with the status of its job as the lock holds it; or 404. With
 * `workerTime`, a timesheet's worker is locked between the job and the header (§4.7).
 */
export async function lockSubmission(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  submissionId: string,
  { workerTime = false }: { readonly workerTime?: boolean } = {},
) {
  const found = await deps.reviews.findHeader(uow, submissionId);
  if (found === null) throw new RefusedError("NOT_FOUND");
  const jobStatus = await deps.jobs.lockJobForSubmission(uow, found.jobId);
  if (workerTime && found.type === "timesheet") {
    await deps.workerTime.lockWorkerTime(uow, authorOf(found));
  }
  const header = await deps.reviews.lockHeader(uow, submissionId);
  if (header === null || jobStatus === null) throw new RefusedError("NOT_FOUND");
  return { header, jobStatus };
}

/** The row in the actor's scope as the rules of §4.3 take it. */
export async function ruledRow(
  deps: ReviewDependencies & { readonly reads: Pick<ReviewReads, "inScope"> },
  uow: UnitOfWork,
  actor: ReviewActor,
  type: SubmissionType,
  header: SubmissionHeader,
): Promise<SubmissionToDecide> {
  const job = await deps.reads.inScope(uow, actor, header, type);
  const [row] = await rowsToDecide(deps.users, uow, actor, [{ header, managerId: job.assignedPmId }]);
  return row!;
}

const OBJECT: Readonly<Record<SubmissionType, "Timesheet" | "Report" | "Expense">> = {
  timesheet: "Timesheet",
  report: "Report",
  expense: "Expense",
};

export const sourceOf = (header: SubmissionHeader) => ({
  sourceObjectType: OBJECT[header.type],
  sourceObjectId: header.submissionId,
  jobId: header.jobId,
  externalReference: header.jobId,
});
