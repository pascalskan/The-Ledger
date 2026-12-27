import type { UnitOfWork } from "../../../platform";
import type { Scope } from "../domain/access-policy";
import type { UserId } from "../domain/ids";
import type { JobId } from "../domain/job-ids";
import type { ShiftRepository } from "../domain/shift-repositories";

// "No shift in progress" (§4.2): the one place. Always asked after the job's lock, which every start
// takes.

export const shiftInProgress = (
  shifts: ShiftRepository<UnitOfWork>,
  uow: UnitOfWork,
  scope: Scope,
  jobId: JobId,
  workerId?: UserId,
): Promise<boolean> => shifts.shiftInProgress(uow, scope, jobId, workerId);
