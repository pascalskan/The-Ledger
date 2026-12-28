import type { UnitOfWork } from "../../../platform";
import type { SubmissionType } from "../domain/codes";
import { RefusedError } from "../domain/errors";
import type { SubmissionHeader } from "../domain/repositories";
import type { ReviewDependencies } from "./context";

// What open, reject and withdraw share: the locks of §4.12, and the source their entries name.

/** The submission under its locks, with the status of its job as the lock holds it; or 404. */
export async function lockSubmission(deps: ReviewDependencies, uow: UnitOfWork, submissionId: string) {
  const found = await deps.reviews.findHeader(uow, submissionId);
  if (found === null) throw new RefusedError("NOT_FOUND");
  const jobStatus = await deps.jobs.lockJobForSubmission(uow, found.jobId);
  const header = await deps.reviews.lockHeader(uow, submissionId);
  if (header === null || jobStatus === null) throw new RefusedError("NOT_FOUND");
  return { header, jobStatus };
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
