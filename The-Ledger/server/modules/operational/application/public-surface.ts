import type { UnitOfWork } from "../../../platform";
import { scopeForPublicFunction } from "../domain/access-policy";
import { parseSiteId, parseUserId } from "../domain/ids";
import type { SiteContextRecord } from "../domain/records";
import type { SiteRepository, WorkerProfileRepository } from "../domain/repositories";
import type { Classification } from "../domain/worker";

// The functions other modules call (§4.9). Each answers for the company of the unit's context,
// returns no rate, writes nothing and applies no role's scope: the caller decides who may see it.

/** The most sites asked for at once: one page of the caller's. */
const SITES_MAX = 200;

interface Reads {
  readonly sites: SiteRepository<UnitOfWork>;
  readonly workers: WorkerProfileRepository<UnitOfWork>;
}

const scopeOfUnit = (uow: UnitOfWork) => scopeForPublicFunction(uow.context.companyId);

/** Takes the site `FOR SHARE`. Null, locking nothing, for an unknown id or another company's. */
export async function lockSiteForUse(deps: Reads, uow: UnitOfWork, siteId: string): Promise<SiteContextRecord | null> {
  const id = parseSiteId(siteId);
  await deps.sites.lockSite(uow, id, "share");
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
  if (siteIds.length === 0) return [];
  return deps.sites.readSiteContexts(uow, scopeOfUnit(uow), siteIds.map(parseSiteId));
}

/** Whatever the person's account or role is now (D-23). Null with no worker profile. */
export async function getWorkerClassification(
  deps: Reads,
  uow: UnitOfWork,
  workerId: string,
): Promise<Classification | null> {
  const profile = await deps.workers.findWorkerProfile(uow, scopeOfUnit(uow), parseUserId("workerId", workerId));
  return profile?.classification ?? null;
}
