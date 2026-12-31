import { Router } from "express";
import { bind, portalAuthorityPort, userAuthorityPort, type ModuleDeps, type ModuleRegistration } from "../../platform";
import { addContentRoutes } from "./api/content-routes";
import { createPortalRouters } from "./api/portal-router";
import { portalPublicRoutes } from "./api/public-routes";
import { createPortalRequestRouter } from "./api/request-portal-router";
import { createStaffRouter } from "./api/router";
import { createStaffRequestRouter } from "./api/request-router";
import { createPortalRequests } from "./application/request-portal";
import { createStaffRequests } from "./application/request-staff";
import { createPortalDocumentRouter } from "./api/document-portal-router";
import { createStaffDocumentRouter } from "./api/document-router";
import { createPortalDocuments } from "./application/document-portal";
import { createStaffDocuments } from "./application/document-staff";
import { createStaffUploads } from "./application/document-uploads";
import { createAccountCommands } from "./application/account-commands";
import { createAccountReads } from "./application/account-reads";
import { createClientContent } from "./application/client-content";
import { createClientReads } from "./application/client-reads";
import { portalSubscribers } from "./application/subscribers";
import type { AuthDependencies } from "./application/auth-context";
import {
  createAuthDependencies,
  createContentDependencies,
  createDependencies,
  createDocumentDependencies,
  createRequestDependencies,
  createWorkerDependencies,
  portalAuthority,
} from "./dependencies";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";

// The answers' schemas, for the gate.
export { PORTAL_RESPONSE_SCHEMAS } from "./api/portal-schemas";

// The portal module's public surface (Phase 6a spec §4): its registration. No module uses it.

export function createPortalModule(): ModuleRegistration {
  // One for each build of the module, so that all the routes share the bucket and the log limit.
  const built = new WeakMap<ModuleDeps, AuthDependencies>();
  const authFor = (deps: ModuleDeps): AuthDependencies => {
    const found = built.get(deps) ?? createAuthDependencies(deps);
    built.set(deps, found);
    return found;
  };
  const portalRouter = (deps: ModuleDeps) =>
    createPortalRouters(deps, createClientReads(createContentDependencies(deps)));
  return {
    name: "portal",
    auditEntryTypes: Object.values(AUDIT_CATALOGUE),
    producesEvents: Object.values(EVENT_CATALOGUE),
    capabilities: ["portal_auth", "email"],
    requiresPorts: [userAuthorityPort],
    providesPorts: [bind(portalAuthorityPort, portalAuthority)],
    publicRoutes: portalPublicRoutes(authFor),
    // The public routes must be inside a namespace of the module's.
    portalRouters: {
      "/auth": () => Router(),
      "/me": (deps) => portalRouter(deps).me,
      "/dashboard": (deps) => portalRouter(deps).dashboard,
      "/sites": (deps) => portalRouter(deps).sites,
      "/jobs": (deps) => portalRouter(deps).jobs,
      "/requests": (deps) => createPortalRequestRouter(deps, createPortalRequests(createRequestDependencies(deps))),
      "/documents": (deps) => createPortalDocumentRouter(deps, createPortalDocuments(createDocumentDependencies(deps))),
    },
    apiRouters: {
      "/client-portal": (deps) => {
        const given = createDependencies(deps);
        const router = createStaffRouter(deps, createAccountReads(given), createAccountCommands(given));
        addContentRoutes(deps, router, createClientContent(createContentDependencies(deps)));
        // Documents (M4a): sharing is under the same path.
        const shared = createDocumentDependencies(deps);
        const documents = createStaffDocumentRouter(deps, createStaffDocuments(shared), createStaffUploads(shared));
        return Router().use(router, documents);
      },
      // Requests (M3).
      "/client-requests": (deps) => createStaffRequestRouter(deps, createStaffRequests(createRequestDependencies(deps))),
    },
    subscribers: (deps) => portalSubscribers(createWorkerDependencies(deps)),
  };
}
