import { userAuthorityPort, type ModuleDeps } from "../../platform";
import { getDisplayNames, getUserContext, getUserContexts } from "../identity";
import { getJobContexts, getLimitLiftedAt, getSiteContexts, lockSiteForUse } from "../operational";
import type { InventoryDependencies } from "./application/context";
import { createLimitLog } from "./application/limit-log";
import { costRepository } from "./infrastructure/cost-repository";
import { itemRepository } from "./infrastructure/item-repository";
import { levelRepository } from "./infrastructure/level-repository";
import { locationRepository } from "./infrastructure/location-repository";
import { movementRepository } from "./infrastructure/movement-repository";
import { writeOffRequestRepository } from "./infrastructure/request-repository";

// What the use cases are given. The cost repository is handed only to them, and no worker's answer is
// built from it (§4.11).

/** Called while the routers are built: only then can a port be found. */
export function createDependencies(deps: ModuleDeps): InventoryDependencies {
  return Object.freeze({
    run: deps.runInTransaction,
    authority: deps.ports.get(userAuthorityPort),
    users: { getUserContext, getUserContexts, getDisplayNames },
    operations: { lockSiteForUse, getSiteContexts, getJobContexts, getLimitLiftedAt },
    items: itemRepository,
    locations: locationRepository,
    levels: levelRepository,
    movements: movementRepository,
    costs: costRepository,
    writeOffRequests: writeOffRequestRepository,
    logLimit: createLimitLog(deps.logger),
  } satisfies InventoryDependencies);
}
