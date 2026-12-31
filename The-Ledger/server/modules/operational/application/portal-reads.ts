import type { UnitOfWork } from "../../../platform";
import { companyDate, parseCalendarDate } from "../domain/calendar-date";
import { isUuid } from "../domain/ids";
import { parseJobStatus, type JobStatus } from "../domain/job";
import type {
  ClientDeliverable,
  ClientJob,
  ClientJobCount,
  ClientJobFilter,
  ClientMilestone,
  ClientSite,
  ClientSiteFilter,
  ClientSiteRef,
  ClientSummary,
  JobCrewMember,
  JobOwner,
  JobPosition,
  ManagedCrewMember,
  PortalReadRepository,
  SiteOwner,
  SiteSelection,
} from "../domain/portal-reads";
import { parseSiteStatus } from "../domain/site";
import { knownJobId, knownUserId } from "./known-ids";

// The reads for the portal module (Phase 6a §4.1), called inside its units, under the rules at the
// head of `public-surface.ts`. They answer for the company of the unit's context. Which client,
// sites and statuses a portal account reaches is the portal's rule, so every one is a parameter; a
// selection that names nothing (an empty list, or ids that are none) answers with nothing.

/** The most rows of one page: one more than the platform's largest, to see whether there is more. */
const PAGE_MAX = 201;
/** The most jobs asked for at once. */
const JOBS_MAX = 200;

interface Reads {
  readonly portal: PortalReadRepository<UnitOfWork>;
}

export interface ClientPage<Position> {
  readonly after: Position | null;
  /** From 1 to 201. */
  readonly limit: number;
}

const known = (ids: readonly string[]) => ids.filter(isUuid);

function checkedLimit(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1 || limit > PAGE_MAX) throw new Error("Ask for 1 to 201 rows");
  return limit;
}

/** Null when the selection names no site. */
function selected(siteIds: SiteSelection): SiteSelection | null {
  if (siteIds === "all") return "all";
  const ids = known(siteIds);
  return ids.length === 0 ? null : ids;
}

function siteFilter({ clientId, siteIds, statuses }: ClientSiteFilter): ClientSiteFilter | null {
  const sites = selected(siteIds);
  if (!isUuid(clientId) || sites === null || statuses.length === 0) return null;
  return { clientId, siteIds: sites, statuses: statuses.map(parseSiteStatus) };
}

function jobFilter({ clientId, siteIds, statuses, jobIds }: ClientJobFilter): ClientJobFilter | null {
  const sites = selected(siteIds);
  if (!isUuid(clientId) || sites === null || statuses.length === 0) return null;
  const filter = { clientId, siteIds: sites, statuses: statuses.map(parseJobStatus) };
  if (jobIds === undefined) return filter;
  if (jobIds.length > JOBS_MAX) throw new Error("Ask for at most 200 jobs at a time");
  const jobs = known(jobIds);
  return jobs.length === 0 ? null : { ...filter, jobIds: jobs };
}

export async function getClientSummary(deps: Reads, uow: UnitOfWork, clientId: string): Promise<ClientSummary | null> {
  return isUuid(clientId) ? deps.portal.readClient(uow, clientId) : null;
}

function atMost200(ids: readonly string[]): string[] {
  if (ids.length > JOBS_MAX) throw new Error("Ask for at most 200 names at a time");
  return known(ids);
}

export async function getClientNames(deps: Reads, uow: UnitOfWork, clientIds: readonly string[]) {
  const ids = atMost200(clientIds);
  return ids.length === 0 ? [] : deps.portal.readClientNames(uow, ids);
}

export async function getSiteNames(deps: Reads, uow: UnitOfWork, siteIds: readonly string[]) {
  const ids = atMost200(siteIds);
  return ids.length === 0 ? [] : deps.portal.readSiteNames(uow, ids);
}

export async function getJobOwner(deps: Reads, uow: UnitOfWork, jobId: string): Promise<JobOwner | null> {
  return isUuid(jobId) ? deps.portal.readJobOwner(uow, jobId) : null;
}

export async function getSiteOwner(deps: Reads, uow: UnitOfWork, siteId: string): Promise<SiteOwner | null> {
  return isUuid(siteId) ? deps.portal.readSiteOwner(uow, siteId) : null;
}

export async function listClientSites(
  deps: Reads,
  uow: UnitOfWork,
  asked: ClientSiteFilter,
  { after, limit }: ClientPage<string>,
): Promise<ClientSite[]> {
  checkedLimit(limit);
  if (after !== null && !isUuid(after)) throw new Error("A page starts after a site id");
  const filter = siteFilter(asked);
  return filter === null ? [] : deps.portal.listSites(uow, filter, after, limit);
}

export async function listClientSiteRefs(
  deps: Reads,
  uow: UnitOfWork,
  clientId: string,
  siteIds: SiteSelection,
): Promise<ClientSiteRef[]> {
  const sites = selected(siteIds);
  return !isUuid(clientId) || sites === null ? [] : deps.portal.listSiteRefs(uow, clientId, sites);
}

export async function countClientSites(deps: Reads, uow: UnitOfWork, asked: ClientSiteFilter): Promise<number> {
  const filter = siteFilter(asked);
  return filter === null ? 0 : deps.portal.countSites(uow, filter);
}

export async function listClientJobs(
  deps: Reads,
  uow: UnitOfWork,
  asked: ClientJobFilter,
  { after, limit }: ClientPage<JobPosition>,
): Promise<ClientJob[]> {
  checkedLimit(limit);
  if (after !== null) {
    if (knownJobId(after.jobId) === null) throw new Error("A page starts after a job's date and id");
    // A day that does not exist is refused here, not by the database.
    parseCalendarDate("scheduledDate", after.scheduledDate);
  }
  const filter = jobFilter(asked);
  return filter === null ? [] : deps.portal.listJobs(uow, filter, after, limit);
}

/** Null for a job outside the client, the sites or the statuses asked for, as for none at all. */
export async function getClientJob(
  deps: Reads,
  uow: UnitOfWork,
  asked: Omit<ClientJobFilter, "jobIds">,
  jobId: string,
): Promise<ClientJob | null> {
  const filter = jobFilter({ ...asked, jobIds: [jobId] });
  if (filter === null) return null;
  const [job] = await deps.portal.listJobs(uow, filter, null, 1);
  return job ?? null;
}

/** Each status asked for, with 0 for none. */
export async function countClientJobs(
  deps: Reads,
  uow: UnitOfWork,
  asked: Omit<ClientJobFilter, "jobIds">,
): Promise<ClientJobCount[]> {
  const statuses: JobStatus[] = asked.statuses.map(parseJobStatus);
  const filter = jobFilter(asked);
  const found = filter === null ? [] : await deps.portal.countJobs(uow, filter);
  return statuses.map((status) => ({ status, count: found.find((row) => row.status === status)?.count ?? 0 }));
}

/** Those still to finish on or after today (the company's date), earliest start first. */
export async function listUpcomingClientJobs(
  deps: Reads,
  uow: UnitOfWork,
  asked: Omit<ClientJobFilter, "jobIds">,
  limit: number,
): Promise<ClientJob[]> {
  checkedLimit(limit);
  const filter = jobFilter(asked);
  return filter === null ? [] : deps.portal.listJobsFrom(uow, filter, companyDate(new Date()), limit);
}

/** Every site whose manager the person is, whatever its status. */
export async function listManagedSiteIds(deps: Reads, uow: UnitOfWork, userId: string): Promise<string[]> {
  return knownUserId(userId) === null ? [] : deps.portal.listManagedSiteIds(uow, userId);
}

/** The most workers one manager's crew is read for. */
export const MANAGED_CREW_MAX = 2000;

/**
 * The workers assigned now to jobs the person manages in the statuses given, each with those jobs;
 * one worker's alone when named. Over the bound it fails rather than leave some out.
 */
export async function listManagedJobCrew(
  deps: Reads,
  uow: UnitOfWork,
  managerId: string,
  statuses: readonly string[],
  workerId?: string,
): Promise<ManagedCrewMember[]> {
  const only = statuses.map(parseJobStatus);
  const worker = workerId === undefined ? null : knownUserId(workerId);
  if (knownUserId(managerId) === null || only.length === 0 || (workerId !== undefined && worker === null)) return [];
  const crew = await deps.portal.listManagedCrew(uow, managerId, only, worker, MANAGED_CREW_MAX + 1);
  if (crew.length > MANAGED_CREW_MAX) throw new Error("A manager's crew is over the bound of the read");
  return crew;
}

/** Current assignments only, on those of the jobs that are the client's. */
export async function listClientJobCrew(
  deps: Reads,
  uow: UnitOfWork,
  clientId: string,
  jobIds: readonly string[],
): Promise<JobCrewMember[]> {
  if (jobIds.length > JOBS_MAX) throw new Error("Ask for at most 200 jobs at a time");
  const ids = known(jobIds);
  return !isUuid(clientId) || ids.length === 0 ? [] : deps.portal.listCrew(uow, clientId, ids);
}

export async function listClientJobMilestones(
  deps: Reads,
  uow: UnitOfWork,
  clientId: string,
  jobId: string,
): Promise<ClientMilestone[]> {
  return isUuid(clientId) && isUuid(jobId) ? deps.portal.listMilestones(uow, clientId, jobId) : [];
}

export async function listClientJobDeliverables(
  deps: Reads,
  uow: UnitOfWork,
  clientId: string,
  jobId: string,
): Promise<ClientDeliverable[]> {
  return isUuid(clientId) && isUuid(jobId) ? deps.portal.listDeliverables(uow, clientId, jobId) : [];
}
