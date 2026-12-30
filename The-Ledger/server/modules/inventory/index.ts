import { userAuthorityPort, type ModuleRegistration } from "../../platform";
import { createStockRouter } from "./api/stock-router";
import { createDependencies } from "./dependencies";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";

// The inventory and asset module's public surface (Phase 4a spec §4.6). No command is exported.

export function createInventoryModule(): ModuleRegistration {
  return {
    name: "inventory",
    auditEntryTypes: Object.values(AUDIT_CATALOGUE),
    producesEvents: Object.values(EVENT_CATALOGUE),
    requiresPorts: [userAuthorityPort],
    apiRouters: {
      "/stock": (deps) => createStockRouter(deps, createDependencies(deps)),
    },
  };
}
