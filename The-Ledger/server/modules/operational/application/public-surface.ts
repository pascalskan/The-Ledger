import type { UnitOfWork } from "../../../platform";
import { scopeForPublicFunction } from "../domain/access-policy";
import { isUuid, parseSiteId, parseUserId } from "../domain/ids";
import type { SiteContextRecord } from "../domain/records";
import type { SiteRepository, WorkerProfileRepository } from "../domain/repositories";
import type { JobId } from "../domain/job-ids";
import type { LimitLiftRepository } from "../domain/lift-repository";
import type { OpenShift } from "../domain/shift-records";
import { OPEN_SHIFT_IDS_MAX, type ShiftRepository } from "../domain/shift-repositories";
import type { Classification } from "../domain/worker";

// The functions other modules call (§4.9). Each answers for the company of the unit's context,
// returns no rate, writes nothing and applies no role's scope: the caller decides who may see it.
// An id that is not one is an unknown one, as in Identity's directory: never a failed statement.

/** The most sites asked for at once: one page of the caller's. */
const SITES_MAX = 200;

interface Reads {
  readonly sites: SiteRepository<UnitOfWork>;
  readonly workers: WorkerProfileRepository<UnitOfWork>;
}

const scopeOfUnit = (uow: UnitOfWork) => scopeForPublicFunction(uow.context.companyId);

/** Takes the site `FOR SHARE`. Null, locking nothing, for an unknown id or another company's. */
export async function lockSiteForUse(deps: Reads, uow: UnitOfWork, siteId: string): Promise<SiteContextRecord | null> {
  if (!isUuid(siteId)) return null;
  const id = parseSiteId(siteId);
  if (!(await deps.sites.lockSite(uow, id, "share"))) return null;
  const [context] = await deps.sites.readSiteContexts(uow, scopeOfUnit(uow), [id]);
  return context ?? null;
}

/** No lock. Unknown ids are absent. */
export async function getSiteContexts(
  deps: Reads,
  uow: UnitOfWork,
  siteIds: readonly string[],
): Promise<SiteContextRecord[]> {
  if (siteIds.length > SITES_MAX) throw new Error("Ask for at most 200 sites at a time");
  const ids = siteIds.filter(isUuid).map(parseSiteId);
  if (ids.length === 0) return [];
  return deps.sites.readSiteContexts(uow, scopeOfUnit(uow), ids);
}

/** Shifts in progress on any of those jobs or of any of those workers. No lock. */
export async function listOpenShifts(
  deps: { readonly shifts: ShiftRepository<UnitOfWork> },
  uow: UnitOfWork,
  { jobIds, workerIds }: { readonly jobIds: readonly string[]; readonly workerIds: readonly string[] },
): Promise<OpenShift[]> {
  if (jobIds.length > OPEN_SHIFT_IDS_MAX || workerIds.length > OPEN_SHIFT_IDS_MAX) {
    throw new Error("Ask for at most 200 jobs and 200 workers at a time");
  }
  return deps.shifts.listOpenShifts(uow, scopeOfUnit(uow), {
    jobIds: jobIds.filter(isUuid) as JobId[],
    workerIds: workerIds.filter(isUuid).map((id) => parseUserId("workerId", id)),
  });
}

/** Whatever the person's account or role is now (D-23). Null with no worker profile. */
export async function getWorkerClassification(
  deps: Reads,
  uow: UnitOfWork,
  workerId: string,
): Promise<Classification | null> {
  if (!isUuid(workerId)) return null;
  const profile = await deps.workers.findWorkerProfile(uow, scopeOfUnit(uow), parseUserId("workerId", workerId));
  return profile?.classification ?? null;
}

/** When the account's limits were last lifted (D-41); null for no lift, and for an id that is no user's. */
export async function getLimitLiftedAt(
  deps: { readonly lifts: LimitLiftRepository<UnitOfWork> },
  uow: UnitOfWork,
  userId: string,
): Promise<Date | null> {
  if (!isUuid(userId)) return null;
  return deps.lifts.readLiftedAt(uow, scopeOfUnit(uow), parseUserId("userId", userId));
}
