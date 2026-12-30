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
  createUsageDependencies,
} from "./dependencies";
import { usageSubscribers } from "./application/apply-usage";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";

// The inventory and asset module's public surface (Phase 4a spec §4.6). No command is exported.

/** For Financial Normalization alone: it reads money. A test holds every other module to that. */
export { priceUsage } from "./dependencies";
export type { PricedUsage, UsageToPrice } from "./application/usage-pricing";

/** F4a-5, for Phase 5's check, in its unit and for its company. It returns ids only. */
export { findUnappliedUsage } from "./dependencies";
export type { UnappliedUsage, UsageAsked } from "./application/unapplied-usage";
export type { EquipmentRecord, Mutation } from "./domain/applied-usage";

/** For Financial Normalization's reads (Phase 5 spec §4.12): names only, no money. */
export { readUsageNames } from "./dependencies";
export type { UsageNames, UsageNamesAsked } from "./application/usage-names";

export interface InventoryModuleOptions {
  /**
   * Take approved usage off the count (§4.7). The real registry sets it: start-up refuses a subscription to an
   * event type no module registers.
   */
  readonly consumeUsage?: boolean;
}

export function createInventoryModule({ consumeUsage = false }: InventoryModuleOptions = {}): ModuleRegistration {
  return {
    name: "inventory",
    ...(consumeUsage ? { subscribers: () => usageSubscribers(createUsageDependencies()) } : {}),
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
