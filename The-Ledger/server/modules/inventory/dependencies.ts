import { userAuthorityPort, type ModuleDeps, type UnitOfWork } from "../../platform";
import { getDisplayNames, getUserContext, getUserContexts } from "../identity";
import {
  getJobContexts,
  getLimitLiftedAt,
  getSiteContexts,
  listOpenShifts,
  lockJobForSubmission,
  lockSiteForUse,
} from "../operational";
import type { InventoryDependencies } from "./application/context";
import { describeHoldings } from "./application/equipment-holdings";
import { createUnfinishedEquipment } from "./application/unfinished-equipment";
import { unappliedUsage, type UsageAsked } from "./application/unapplied-usage";
import type { UsageDependencies } from "./application/apply-usage";
import { appliedUsageRepository } from "./infrastructure/applied-usage-repository";
import { createLimitLog } from "./application/limit-log";
import { assetRepository } from "./infrastructure/asset-repository";
import { assetRequestRepository } from "./infrastructure/asset-request-repository";
import { assignmentRepository } from "./infrastructure/assignment-repository";
import { assetCostRepository, costRepository } from "./infrastructure/cost-repository";
import { itemRepository } from "./infrastructure/item-repository";
import { levelRepository } from "./infrastructure/level-repository";
import { locationRepository } from "./infrastructure/location-repository";
import { maintenanceRepository, usageRepository } from "./infrastructure/maintenance-repository";
import { movementRepository } from "./infrastructure/movement-repository";
import { writeOffRequestRepository } from "./infrastructure/request-repository";

// What the use cases are given. The cost repository is handed only to them, and no worker's answer is
// built from it (§4.11).

/** What the usage subscribers are given: repositories alone, since the worker has no router and no port. */
export function createUsageDependencies(): UsageDependencies {
  return Object.freeze({ applied: appliedUsageRepository, items: itemRepository, levels: levelRepository });
}

/** F4a-5. */
export const findUnapplied = (uow: UnitOfWork, asked: UsageAsked) => unappliedUsage(appliedUsageRepository, uow, asked);

/** The provider of `identity.archivedEquipment`, which no router reaches. */
export function createHoldingsProvider() {
  const reads = { assets: assetRepository, assignments: assignmentRepository, locations: locationRepository };
  return Object.freeze({ describe: (uow: UnitOfWork, userId: string) => describeHoldings(reads, uow, userId) });
}

/** The provider of `review_centre.unfinishedAssets`. */
export const createUnfinishedAssetsProvider = () => createUnfinishedEquipment(assignmentRepository);

/** Called while the routers are built: only then can a port be found. */
export function createDependencies(deps: ModuleDeps): InventoryDependencies {
  return Object.freeze({
    run: deps.runInTransaction,
    authority: deps.ports.get(userAuthorityPort),
    users: { getUserContext, getUserContexts, getDisplayNames },
    operations: {
      lockSiteForUse,
      getSiteContexts,
      getJobContexts,
      getLimitLiftedAt,
      lockJobForSubmission,
      listOpenShifts,
    },
    items: itemRepository,
    locations: locationRepository,
    levels: levelRepository,
    movements: movementRepository,
    costs: costRepository,
    writeOffRequests: writeOffRequestRepository,
    assets: assetRepository,
    assignments: assignmentRepository,
    maintenance: maintenanceRepository,
    usage: usageRepository,
    assetCosts: assetCostRepository,
    assetRequests: assetRequestRepository,
    logLimit: createLimitLog(deps.logger),
  } satisfies InventoryDependencies);
}
