import type { UnitOfWork } from "../../../platform";
import type { ArchivedWork, PortList } from "../../identity";
import { scopeForPublicFunction, type Scope } from "../domain/access-policy";
import type { AssignmentRepository } from "../domain/assignment-repositories";
import { parseUserId, type UserId } from "../domain/ids";
import { isOpenJob, JOB_STATUSES } from "../domain/job";
import type { JobRepository } from "../domain/job-repositories";
import type { RateRepository } from "../domain/rate-repository";
import type { PmProfileRepository, SiteRepository, WorkerProfileRepository } from "../domain/repositories";
import type { ShiftRepository } from "../domain/shift-repositories";
import { latestSpecialRate, type SpecialRate } from "../domain/special-rate";

// The answer to `identity.archivedWork` (§4.9): what a CEO sees before reactivating someone, one of
// the files that may name the pay rates (§4.4). The platform lets only a CEO call it. It reads this
// module's tables only, takes no lock and writes nothing.

/** The most items of one list (Phase 2 §4.14). */
const ITEMS_MAX = 200;

export interface ReactivationReads {
  readonly jobs: JobRepository<UnitOfWork>;
  readonly assignments: AssignmentRepository<UnitOfWork>;
  readonly sites: SiteRepository<UnitOfWork>;
  readonly workers: WorkerProfileRepository<UnitOfWork>;
  readonly pmProfiles: PmProfileRepository<UnitOfWork>;
  readonly shifts: ShiftRepository<UnitOfWork>;
}

const portList = <T>(items: readonly T[]): PortList<T> => ({
  items: items.slice(0, ITEMS_MAX),
  truncated: items.length > ITEMS_MAX,
});

const openStatuses = JOB_STATUSES.filter(isOpenJob);

/** An id that is no UUID names nobody, as in the job functions. */
function knownUserId(raw: string): UserId | null {
  try {
    return parseUserId("userId", raw);
  } catch {
    return null;
  }
}

const nothing = (): ArchivedWork => ({
  profile: null,
  assignments: portList([]),
  managedJobs: portList([]),
  managedSites: portList([]),
  openShift: null,
});

async function profileOf(
  reads: ReactivationReads,
  rates: RateRepository<UnitOfWork>,
  uow: UnitOfWork,
  scope: Scope,
  userId: UserId,
): Promise<ArchivedWork["profile"]> {
  const worker = await reads.workers.findWorkerProfile(uow, scope, userId);
  if (worker !== null) {
    const [rate] = await rates.listCurrentBaseRates(uow, [userId]);
    return { type: "worker", classification: worker.classification, baseRate: rate?.rate.value ?? null };
  }
  const pm = await reads.pmProfiles.findPmProfile(uow, scope, userId);
  return pm === null ? null : { type: "pm", classification: null, baseRate: null };
}

async function assignmentsOf(
  reads: ReactivationReads,
  rates: RateRepository<UnitOfWork>,
  uow: UnitOfWork,
  scope: Scope,
  userId: UserId,
): Promise<ArchivedWork["assignments"]> {
  const { items, truncated } = portList(
    await reads.assignments.listOpenAssignments(uow, scope, userId, ITEMS_MAX + 1),
  );
  const jobIds = items.map((assignment) => assignment.jobId);
  const jobs = new Map(
    (jobIds.length === 0 ? [] : await reads.jobs.readJobContexts(uow, scope, jobIds)).map((job) => [job.jobId, job]),
  );
  const special = new Map<string, SpecialRate[]>();
  for (const row of await rates.listWorkerSpecialRates(uow, userId, jobIds)) {
    special.set(row.jobId, [...(special.get(row.jobId) ?? []), row]);
  }
  return {
    truncated,
    items: items.map((assignment) => {
      const job = jobs.get(assignment.jobId)!;
      return {
        assignmentId: assignment.assignmentId,
        jobId: assignment.jobId,
        jobName: job.title,
        jobStatus: job.status,
        overrideRate: latestSpecialRate(special.get(assignment.jobId) ?? [])?.rate?.value ?? null,
      };
    }),
  };
}

export function createArchivedWork(reads: ReactivationReads, rates: RateRepository<UnitOfWork>) {
  return async (uow: UnitOfWork, id: string): Promise<ArchivedWork> => {
    const userId = knownUserId(id);
    if (userId === null) return nothing();
    const scope = scopeForPublicFunction(uow.context.companyId);
    const managed = portList(await reads.jobs.listManagedJobIds(uow, scope, userId, openStatuses));
    const contexts = new Map(
      (managed.items.length === 0 ? [] : await reads.jobs.readJobContexts(uow, scope, managed.items)).map((job) => [
        job.jobId,
        job,
      ]),
    );
    // With a list of PMs the sites are those not archived.
    const sites = portList(
      await reads.sites.listSites(uow, scope, { unavailablePmIds: [userId] }, null, ITEMS_MAX + 1),
    );
    const open = await reads.shifts.findOpenShift(uow, scope, userId);
    return {
      profile: await profileOf(reads, rates, uow, scope, userId),
      assignments: await assignmentsOf(reads, rates, uow, scope, userId),
      managedJobs: {
        truncated: managed.truncated,
        // In the order of the ids, which is the list's.
        items: managed.items.map((jobId) => {
          const job = contexts.get(jobId)!;
          return { jobId, name: job.title, status: job.status };
        }),
      },
      managedSites: {
        truncated: sites.truncated,
        items: sites.items.map((site) => ({ siteId: site.siteId, name: site.name })),
      },
      openShift: open === null ? null : { shiftId: open.shiftId, startedAt: open.startedAt },
    };
  };
}
