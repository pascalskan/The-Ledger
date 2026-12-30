import { bind, userAuthorityPort, type ModuleRegistration } from "../../platform";
import { archivedEquipmentPort } from "../identity";
import { unfinishedAssetsPort, usageCataloguePort } from "../review_centre";
import { createAssetRouter } from "./api/asset-router";
import { createStockRouter } from "./api/stock-router";
import {
  createDependencies,
  createHoldingsProvider,
  createUnfinishedAssetsProvider,
  createUsageCatalogueProvider,
} from "./dependencies";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";

// The inventory and asset module's public surface (Phase 4a spec §4.6). No command is exported.

/** For Financial Normalization alone: it reads money. A test holds every other module to that. */
export { priceUsage } from "./dependencies";
export type { PricedUsage, UsageToPrice } from "./application/usage-pricing";

export function createInventoryModule(): ModuleRegistration {
  return {
    name: "inventory",
    auditEntryTypes: Object.values(AUDIT_CATALOGUE),
    producesEvents: Object.values(EVENT_CATALOGUE),
    requiresPorts: [userAuthorityPort],
    providesPorts: [
      bind(archivedEquipmentPort, createHoldingsProvider),
      bind(usageCataloguePort, createUsageCatalogueProvider),
      bind(unfinishedAssetsPort, createUnfinishedAssetsProvider),
    ],
    apiRouters: {
      "/stock": (deps) => createStockRouter(deps, createDependencies(deps)),
      "/assets": (deps) => createAssetRouter(deps, createDependencies(deps)),
    },
  };
}
