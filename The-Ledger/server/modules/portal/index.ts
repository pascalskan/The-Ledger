import { Router } from "express";
import { bind, portalAuthorityPort, userAuthorityPort, type ModuleDeps, type ModuleRegistration } from "../../platform";
import { portalPublicRoutes } from "./api/public-routes";
import { createStaffRouter } from "./api/router";
import { createStaffRequestRouter } from "./api/request-router";
import { createStaffRequests } from "./application/request-staff";
import { createPortalDocumentRouter } from "./api/document-portal-router";
import { createStaffDocumentRouter } from "./api/document-router";
import { createPortalDocuments } from "./application/document-portal";
import { createStaffDocuments } from "./application/document-staff";
import { createAccountCommands } from "./application/account-commands";
import { createAccountReads } from "./application/account-reads";
import { portalSubscribers } from "./application/subscribers";
import type { AuthDependencies } from "./application/auth-context";
import {
  createAuthDependencies,
  createDependencies,
  createDocumentDependencies,
  createRequestDependencies,
  createWorkerDependencies,
  portalAuthority,
} from "./dependencies";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";

// The portal module's public surface (Phase 6a spec §4): its registration. No module uses it.

export function createPortalModule(): ModuleRegistration {
  // One for each build of the module, so that all the routes share the bucket and the log limit.
  const built = new WeakMap<ModuleDeps, AuthDependencies>();
  const authFor = (deps: ModuleDeps): AuthDependencies => {
    const found = built.get(deps) ?? createAuthDependencies(deps);
    built.set(deps, found);
    return found;
  };
  return {
    name: "portal",
    auditEntryTypes: Object.values(AUDIT_CATALOGUE),
    producesEvents: Object.values(EVENT_CATALOGUE),
    capabilities: ["portal_auth", "email"],
    requiresPorts: [userAuthorityPort],
    providesPorts: [bind(portalAuthorityPort, portalAuthority)],
    publicRoutes: portalPublicRoutes(authFor),
    // The public routes must be inside a namespace of the module's: theirs, /auth, has no signed-in route.
    portalRouters: {
      "/auth": () => Router(),
      "/documents": (deps) => createPortalDocumentRouter(deps, createPortalDocuments(createDocumentDependencies(deps))),
    },
    apiRouters: {
      "/client-portal": (deps) => {
        const given = createDependencies(deps);
        const accounts = createStaffRouter(deps, createAccountReads(given), createAccountCommands(given));
        // Documents (M4a): sharing is under the same path.
        const documents = createStaffDocumentRouter(deps, createStaffDocuments(createDocumentDependencies(deps)));
        return Router().use(accounts, documents);
      },
      // Requests (M3). `/portal/v1/requests` joins portalRouters with the port's provider (M1b):
      // api/request-portal-router.ts.
      "/client-requests": (deps) => createStaffRequestRouter(deps, createStaffRequests(createRequestDependencies(deps))),
    },
    subscribers: (deps) => portalSubscribers(createWorkerDependencies(deps)),
  };
}
