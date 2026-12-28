import type { UnitOfWork } from "../../../platform";
import { RefusedError } from "../domain/errors";
import { canReenter } from "../domain/re-entry";
import type { SubmissionHeader } from "../domain/repositories";
import type { Actor, ReviewDependencies } from "./context";

// What a re-entry asks beyond an ordinary intake (§4.16), and `canReenter` on the detail.

/** Whose work a row is. */
export const authorOf = (header: Pick<SubmissionHeader, "submitterId" | "workOf">): string =>
  header.workOf ?? header.submitterId;

/** A CEO, or a PM who manages every one of these jobs now. */
export async function mayReenter(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  actor: Actor,
  jobIds: readonly string[],
): Promise<boolean> {
  if (actor.role === "ceo") return true;
  if (actor.role !== "pm") return false;
  for (const jobId of new Set(jobIds)) {
    if (!(await deps.jobs.isJobManager(uow, jobId, actor.userId))) return false;
  }
  return true;
}

async function hasLeft(deps: ReviewDependencies, uow: UnitOfWork, userId: string): Promise<boolean> {
  const [user] = await deps.users.getUserContexts(uow, [userId]);
  return user?.status === "deactivated";
}

/**
 * The checks of the row itself, in §4.16's order: rejected, its author gone, no correction that
 * counts. Its status is read under the predecessor's lock; the author's without one.
 */
export async function assertMayBeEntered(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  row: SubmissionHeader,
): Promise<void> {
  if (row.status !== "rejected" || !(await hasLeft(deps, uow, authorOf(row)))) {
    throw new RefusedError("CORRECTION_NOT_ALLOWED");
  }
  if (await deps.intake.hasCorrection(uow, row.submissionId)) throw new RefusedError("CORRECTION_EXISTS");
}

/** For the detail of one row in the viewer's scope. Reads nothing for a row that cannot be entered. */
export async function canReenterNow(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  viewer: Actor,
  row: SubmissionHeader,
  job: { readonly assignedPmId: string; readonly status: string },
): Promise<boolean> {
  if (row.type === "timesheet" || row.status !== "rejected") return false;
  return canReenter(row, {
    mayEnter: viewer.role === "ceo" || job.assignedPmId === viewer.userId,
    authorLeft: await hasLeft(deps, uow, authorOf(row)),
    corrected: await deps.intake.hasCorrection(uow, row.submissionId),
    jobStatus: job.status,
    lineage: row.type === "report" ? await deps.intake.lineageOfShift(uow, row.shiftId!, "report") : null,
  });
}
