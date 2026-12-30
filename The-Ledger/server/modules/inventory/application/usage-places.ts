import type { UnitOfWork } from "../../../platform";
import type { getJobContext, getSiteContexts } from "../../operational";
import type { LevelRepository, LocationRecord, LocationRepository } from "../domain/repositories";
import { drawnFrom } from "../domain/usage";

// The one reading of §4.5, used for the reviewer's suggestion and for pricing. By set: the job, its
// places, their sites and their levels, one statement each. It writes and locks nothing.

export interface PlaceReads {
  readonly locations: LocationRepository<UnitOfWork>;
  readonly levels: LevelRepository<UnitOfWork>;
  readonly operations: {
    readonly getJobContext: typeof getJobContext;
    readonly getSiteContexts: typeof getSiteContexts;
  };
}

export interface Drawing {
  readonly jobId: string;
  readonly workerId: string;
  readonly itemIds: readonly string[];
}

export async function readPlaces(deps: PlaceReads, uow: UnitOfWork, drawing: Drawing, namedIds: readonly string[] = []) {
  const job = await deps.operations.getJobContext(uow, drawing.jobId);
  const target = { jobId: drawing.jobId, siteId: job?.siteId ?? null, workerId: drawing.workerId };
  const automatic = await deps.locations.listUsagePlaces(uow, target.siteId, drawing.workerId);
  const named = new Map((await deps.locations.readByIds(uow, namedIds)).map((place) => [place.locationId, place]));
  const siteIds = [...automatic, ...named.values()].flatMap((place) => (place.siteId === null ? [] : [place.siteId]));
  const sites = siteIds.length === 0 ? [] : await deps.operations.getSiteContexts(uow, [...new Set(siteIds)]);
  const archived = new Set<string>(sites.filter((site) => site.status === "archived").map((site) => site.siteId));
  const stocked = await deps.levels.listStocked(
    uow,
    drawing.itemIds,
    automatic.map((place) => place.locationId),
  );
  const holding = new Set(stocked.map((level) => `${level.itemId} ${level.locationId}`));
  return {
    /** Steps 2 to 4 of §4.5. Null only where the company has no default depot. */
    drawnFrom: (itemId: string): LocationRecord | null =>
      drawnFrom(automatic, target, (siteId) => archived.has(siteId), (place) => holding.has(`${itemId} ${place}`)),
    /** Step 1: a place named by hand, if it is the company's, active and not an archived site's store. */
    usable: (locationId: string): LocationRecord | null => {
      const place = named.get(locationId);
      if (place === undefined || place.status !== "active") return null;
      return place.siteId !== null && archived.has(place.siteId) ? null : place;
    },
  };
}
