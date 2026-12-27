import type { UnitOfWork } from "../../../platform";
import { scopeForPublicFunction } from "../domain/access-policy";
import type { AssignmentRepository } from "../domain/assignment-repositories";
import { InvalidValueError } from "../domain/errors";
import { parseUserId, type UserId } from "../domain/ids";
import { JOB_STATUSES, parseJobStatus, type JobStatus } from "../domain/job";
import { parseJobId, type JobId } from "../domain/job-ids";
import type { JobContextRecord } from "../domain/job-records";
import type { JobRepository } from "../domain/job-repositories";

// The functions other modules call about jobs (§4.9), under the rules at the head of
// `public-surface.ts`. An id that is not a UUID names nothing, so it is answered as unknown.

/** The most jobs asked for at once: one page of the caller's. */
const JOBS_MAX = 200;

interface Reads {
  readonly jobs: JobRepository<UnitOfWork>;
  readonly assignments: AssignmentRepository<UnitOfWork>;
}

const scopeOfUnit = (uow: UnitOfWork) => scopeForPublicFunction(uow.context.companyId);

function known<Id>(parse: (raw: unknown) => Id, raw: unknown): Id | null {
  try {
    return parse(raw);
  } catch (error) {
    if (error instanceof InvalidValueError) return null;
    throw error;
  }
}

const jobIdOf = (raw: string) => known<JobId>(parseJobId, raw);
const userIdOf = (raw: string) => known<UserId>((value) => parseUserId("userId", value), raw);

async function contextOf(deps: Reads, uow: UnitOfWork, id: JobId): Promise<JobContextRecord | null> {
  const [context] = await deps.jobs.readJobContexts(uow, scopeOfUnit(uow), [id]);
  return context ?? null;
}

export async function getJobContext(deps: Reads, uow: UnitOfWork, jobId: string): Promise<JobContextRecord | null> {
  const id = jobIdOf(jobId);
  return id === null ? null : contextOf(deps, uow, id);
}

export async function getJobContexts(
  deps: Reads,
  uow: UnitOfWork,
  jobIds: readonly string[],
): Promise<JobContextRecord[]> {
  if (jobIds.length > JOBS_MAX) throw new Error("Ask for at most 200 jobs at a time");
  const ids = jobIds.map(jobIdOf).filter((id): id is JobId => id !== null);
  if (ids.length === 0) return [];
  return deps.jobs.readJobContexts(uow, scopeOfUnit(uow), ids);
}

/** Takes the job `FOR SHARE`. Null, locking nothing, for an unknown id or another company's. */
export async function lockJobForSubmission(deps: Reads, uow: UnitOfWork, jobId: string): Promise<JobStatus | null> {
  const id = jobIdOf(jobId);
  if (id === null || !(await deps.jobs.lockJob(uow, id, "share"))) return null;
  return (await contextOf(deps, uow, id))?.status ?? null;
}

export async function isJobManager(deps: Reads, uow: UnitOfWork, jobId: string, userId: string): Promise<boolean> {
  const user = userIdOf(userId);
  const job = await getJobContext(deps, uow, jobId);
  return job !== null && job.assignedPmId === user;
}

export async function listManagedJobIds(
  deps: Reads,
  uow: UnitOfWork,
  userId: string,
  statuses?: readonly string[],
): Promise<string[]> {
  const user = userIdOf(userId);
  if (user === null) return [];
  const only = statuses?.map(parseJobStatus);
  if (only !== undefined && only.length > JOB_STATUSES.length) throw new Error("Give each status once");
  return deps.jobs.listManagedJobIds(uow, scopeOfUnit(uow), user, only);
}

export async function wasEverAssigned(deps: Reads, uow: UnitOfWork, jobId: string, workerId: string): Promise<boolean> {
  const [job, worker] = [jobIdOf(jobId), userIdOf(workerId)];
  if (job === null || worker === null) return false;
  return deps.assignments.wasEverAssigned(uow, scopeOfUnit(uow), job, worker);
}

export async function getLastRemoval(
  deps: Reads,
  uow: UnitOfWork,
  jobId: string,
  workerId: string,
): Promise<Date | null> {
  const [job, worker] = [jobIdOf(jobId), userIdOf(workerId)];
  if (job === null || worker === null) return null;
  return deps.assignments.findLastRemoval(uow, scopeOfUnit(uow), job, worker);
}
