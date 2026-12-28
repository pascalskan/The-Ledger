import type { UnitOfWork } from "../../../platform";
import { scopeForPublicFunction } from "../domain/access-policy";
import type { LastRemoval } from "../domain/assignment";
import type { AssignmentRepository } from "../domain/assignment-repositories";
import type { UserId } from "../domain/ids";
import { JOB_STATUSES, parseJobStatus, type JobStatus } from "../domain/job";
import type { JobId } from "../domain/job-ids";
import type { JobContextRecord } from "../domain/job-records";
import type { JobRepository } from "../domain/job-repositories";
import { knownJobId, knownUserId } from "./known-ids";

// The functions other modules call about jobs (§4.9), under the rules at the head of
// `public-surface.ts`.

/** The most jobs asked for at once: one page of the caller's. */
const JOBS_MAX = 200;

interface Reads {
  readonly jobs: JobRepository<UnitOfWork>;
  readonly assignments: AssignmentRepository<UnitOfWork>;
}

const scopeOfUnit = (uow: UnitOfWork) => scopeForPublicFunction(uow.context.companyId);

async function contextOf(deps: Reads, uow: UnitOfWork, id: JobId): Promise<JobContextRecord | null> {
  const [context] = await deps.jobs.readJobContexts(uow, scopeOfUnit(uow), [id]);
  return context ?? null;
}

export async function getJobContext(deps: Reads, uow: UnitOfWork, jobId: string): Promise<JobContextRecord | null> {
  const id = knownJobId(jobId);
  return id === null ? null : contextOf(deps, uow, id);
}

export async function getJobContexts(
  deps: Reads,
  uow: UnitOfWork,
  jobIds: readonly string[],
): Promise<JobContextRecord[]> {
  if (jobIds.length > JOBS_MAX) throw new Error("Ask for at most 200 jobs at a time");
  const ids = jobIds.map(knownJobId).filter((id): id is JobId => id !== null);
  if (ids.length === 0) return [];
  return deps.jobs.readJobContexts(uow, scopeOfUnit(uow), ids);
}

/** Takes the job `FOR SHARE`. Null, locking nothing, for an unknown id or another company's. */
export async function lockJobForSubmission(deps: Reads, uow: UnitOfWork, jobId: string): Promise<JobStatus | null> {
  const id = knownJobId(jobId);
  if (id === null || !(await deps.jobs.lockJob(uow, id, "share"))) return null;
  return (await contextOf(deps, uow, id))?.status ?? null;
}

export async function isJobManager(deps: Reads, uow: UnitOfWork, jobId: string, userId: string): Promise<boolean> {
  const user = knownUserId(userId);
  const job = await getJobContext(deps, uow, jobId);
  return job !== null && job.assignedPmId === user;
}

export async function listManagedJobIds(
  deps: Reads,
  uow: UnitOfWork,
  userId: string,
  statuses?: readonly string[],
): Promise<string[]> {
  const user = knownUserId(userId);
  if (user === null) return [];
  const only = statuses?.map(parseJobStatus);
  if (only !== undefined && only.length > JOB_STATUSES.length) throw new Error("Give each status once");
  return deps.jobs.listManagedJobIds(uow, scopeOfUnit(uow), user, only);
}

export async function wasEverAssigned(deps: Reads, uow: UnitOfWork, jobId: string, workerId: string): Promise<boolean> {
  const [job, worker] = [knownJobId(jobId), knownUserId(workerId)];
  if (job === null || worker === null) return false;
  return deps.assignments.wasEverAssigned(uow, scopeOfUnit(uow), job, worker);
}

export async function getLastRemoval(
  deps: Reads,
  uow: UnitOfWork,
  jobId: string,
  workerId: string,
): Promise<LastRemoval | null> {
  const [job, worker] = [knownJobId(jobId), knownUserId(workerId)];
  if (job === null || worker === null) return null;
  return deps.assignments.findLastRemoval(uow, scopeOfUnit(uow), job, worker);
}
