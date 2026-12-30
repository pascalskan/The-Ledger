import { ForbiddenError, type UnitOfWork } from "../../../platform";
import type { DescribedUsage, NamedLocations, UsageCatalogue, UsageQuery } from "../../review_centre";
import { may, mayNameForUsage } from "../domain/access-policy";
import { isUsableAsset } from "../domain/asset";
import type { AssetRepository, AssignmentRepository } from "../domain/asset-repositories";
import { isUuid } from "../domain/ids";
import { ASKED_MAX } from "../domain/limit";
import type { ItemRepository } from "../domain/repositories";
import { assignmentStanding } from "../domain/usage";
import { readPlaces, type PlaceReads } from "./usage-places";

// F4a-1 to 3 and 8: `review_centre.usageCatalogue` (§4.6). By set, in the caller's unit and for its
// company; nothing is written or locked. No answer holds money, and nothing here can reach a cost:
// intake runs as a worker.

export interface CatalogueReads extends PlaceReads {
  readonly items: ItemRepository<UnitOfWork>;
  readonly assets: AssetRepository<UnitOfWork>;
  readonly assignments: AssignmentRepository<UnitOfWork>;
}

const MOST_LINES = 50;

/** Each id once, as the database writes it. What is no id is nobody's. */
export function idsAsked(ids: readonly string[]): string[] {
  if (ids.length > ASKED_MAX) throw new Error(`usage catalogue: more than ${ASKED_MAX} ids`);
  return [...new Set(ids.filter(isUuid).map((id) => id.toLowerCase()))];
}

export function createUsageCatalogue(deps: CatalogueReads): UsageCatalogue {
  return Object.freeze({
    async resolveStock(uow: UnitOfWork, ids: readonly string[]) {
      const items = await deps.items.readByIds(uow, idsAsked(ids));
      return items.map((item) => ({ id: item.itemId, unit: item.unit, active: item.status === "active" }));
    },

    async resolveAssets(uow: UnitOfWork, ids: readonly string[]) {
      const assets = await deps.assets.readByIds(uow, idsAsked(ids));
      return assets.map((asset) => ({ id: asset.assetId, active: isUsableAsset(asset.status) }));
    },

    async describeUsage(uow: UnitOfWork, query: UsageQuery): Promise<DescribedUsage> {
      const assetIds = idsAsked(query.assetIds);
      const items = await deps.items.readByIds(uow, idsAsked(query.stockItemIds));
      const assets = await deps.assets.readByIds(uow, assetIds);
      const touching =
        assetIds.length === 0 ? [] : await deps.assignments.listTouching(uow, assetIds, query.from, query.to);
      const job = assetIds.length === 0 ? null : await deps.operations.getJobContext(uow, query.jobId);
      const target = { jobId: query.jobId, siteId: job?.siteId ?? null, workerId: query.workerId };
      return {
        stock: items.map((item) => ({ id: item.itemId, name: item.name, unit: item.unit, status: item.status })),
        assets: assets.map((asset) => ({
          id: asset.assetId,
          name: asset.name,
          status: asset.status,
          assignment: assignmentStanding(touching.filter((row) => row.assetId === asset.assetId), target),
        })),
      };
    },

    async suggestStockLocations(
      uow: UnitOfWork,
      query: { readonly jobId: string; readonly workerId: string; readonly stockItemIds: readonly string[] },
    ) {
      const itemIds = idsAsked(query.stockItemIds);
      if (itemIds.length === 0) return [];
      const places = await readPlaces(deps, uow, { jobId: query.jobId, workerId: query.workerId, itemIds });
      return itemIds.flatMap((stockItemId) => {
        const place = places.drawnFrom(stockItemId);
        return place === null ? [] : [{ stockItemId, locationId: place.locationId, name: place.name }];
      });
    },

    // D-45. The sites are read without a lock: the job is already locked, and sites come before jobs.
    async judgeNamedLocations(uow: UnitOfWork, query: NamedLocations) {
      const { actor, causation } = uow.context;
      if (actor.kind !== "user" || causation !== null || !may(actor.role, "nameUsageLocation")) {
        throw new ForbiddenError();
      }
      if (query.lines.length > MOST_LINES) throw new Error("usage catalogue: too many lines");
      const places = await deps.locations.readByIds(uow, idsAsked(query.lines.map((line) => line.locationId)));
      const siteIds = places.flatMap((place) => (place.siteId === null ? [] : [place.siteId]));
      if (siteIds.length === 0) return null;
      const sites = await deps.operations.getSiteContexts(uow, [...new Set(siteIds)]);
      const job = await deps.operations.getJobContext(uow, query.jobId);
      const closed = new Set(
        places
          .filter((place) => {
            const site = sites.find((known) => known.siteId === place.siteId);
            const store = { type: place.type, sitePmId: (site?.assignedPmId as string | null | undefined) ?? null };
            return !mayNameForUsage(query.actor, store, place.siteId !== null && place.siteId === job?.siteId);
          })
          .map((place) => place.locationId),
      );
      const lineNos = query.lines.filter((line) => closed.has(line.locationId.toLowerCase())).map((line) => line.lineNo);
      return lineNos.length === 0 ? null : { code: "LOCATION_NOT_ALLOWED" as const, lineNos };
    },
  });
}
