import { userAuthorityPort, type ModuleRegistration } from "../../platform";
import { createStaffRouter } from "./api/router";
import { createAccountCommands } from "./application/account-commands";
import { createAccountReads } from "./application/account-reads";
import { portalSubscribers } from "./application/subscribers";
import { createDependencies, createWorkerDependencies } from "./dependencies";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";

// The portal module's public surface (Phase 6a spec §4): its registration. No module uses it.

export function createPortalModule(): ModuleRegistration {
  return {
    name: "portal",
    auditEntryTypes: Object.values(AUDIT_CATALOGUE),
    producesEvents: Object.values(EVENT_CATALOGUE),
    capabilities: ["email"],
    requiresPorts: [userAuthorityPort],
    apiRouters: {
      "/client-portal": (deps) => {
        const given = createDependencies(deps);
        return createStaffRouter(deps, createAccountReads(given), createAccountCommands(given));
      },
    },
    subscribers: (deps) => portalSubscribers(createWorkerDependencies(deps)),
  };
}
