import { z } from "zod";
import { ForbiddenError, NotFoundError, type UnitOfWork } from "../../../platform";
import { mayChangeJob, type Scope } from "../domain/access-policy";
import { parseCalendarDate } from "../domain/calendar-date";
import { parseUserId } from "../domain/ids";
import { parseJobId, type JobId } from "../domain/job-ids";
import type { JobPosition } from "../domain/job-repositories";
import type { JobViewRecord } from "../domain/job-records";
import type { RowLock } from "../domain/repositories";
import type { Actor, OperationalDependencies } from "./context";

// What the use cases about a job share.

export async function readJob(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  scope: Scope,
  jobId: JobId,
): Promise<JobViewRecord> {
  const job = await deps.jobs.findJob(uow, scope, jobId);
  if (job === null) throw new NotFoundError();
  return job;
}

/** Steps 2 and 3 of §5: the job's lock, the row, then the right to change it. */
export async function lockedJob(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  actor: Actor,
  jobId: JobId,
  lock: RowLock = "no_key_update",
): Promise<JobViewRecord> {
  if (!(await deps.jobs.lockJob(uow, jobId, lock))) throw new NotFoundError();
  const job = await readJob(deps, uow, actor.scope, jobId);
  if (!mayChangeJob(actor.scope, job)) throw new ForbiddenError();
  return job;
}

export const datesOf = (job: Pick<JobViewRecord, "scheduledDate" | "scheduledEndDate">) => ({
  start: job.scheduledDate,
  end: job.scheduledEndDate,
});

/** The workers now on a job, ascending: the order their profiles are locked in (§4.10). */
export async function crewOf(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  scope: Scope,
  jobId: JobId,
) {
  const crew = await deps.assignments.listCrews(uow, scope, [jobId]);
  return crew.map((assignment) => assignment.workerId).sort();
}

/** What an entry or event about a job names. */
export type JobRefs = Pick<JobViewRecord, "jobId" | "siteId" | "clientId">;

export const entityOf = (job: JobRefs) => ({
  sourceObjectType: "Job",
  sourceObjectId: job.jobId,
  jobId: job.jobId,
  siteId: job.siteId,
  clientId: job.clientId,
});

/**
 * A job list's cursor (§6.5). Its keys are checked as a request's are, so that a date PostgreSQL would
 * refuse is `400`: a throw inside `decodeCursor` is an invalid cursor.
 */
export const jobCursor = z
  .strictObject({ scheduledDate: z.string(), jobId: z.string() })
  .transform(({ scheduledDate, jobId }): JobPosition => ({
    scheduledDate: parseCalendarDate("cursor", scheduledDate),
    jobId: parseJobId(jobId),
  }));

/** The override pairs, ids in the module's form. */
export function namedPairs(pairs: readonly { workerId: string; jobId: string }[] | undefined) {
  // A bad id is refused on the list, which is what the caller sent.
  return (pairs ?? []).map((pair) => ({
    workerId: parseUserId("overrideConflicts", pair.workerId),
    jobId: parseUserId("overrideConflicts", pair.jobId) as string as JobId,
  }));
}
