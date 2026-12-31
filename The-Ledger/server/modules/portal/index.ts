import { Router } from "express";
import { bind, portalAuthorityPort, userAuthorityPort, type ModuleDeps, type ModuleRegistration } from "../../platform";
import { addContentRoutes } from "./api/content-routes";
import { createPortalRouters } from "./api/portal-router";
import { portalPublicRoutes } from "./api/public-routes";
import { createStaffRouter } from "./api/router";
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
    // The public routes must be inside a namespace of the module's. It has no signed-in route yet.
    portalRouters: {
      "/auth": () => Router(),
      "/me": (deps) => portalRouter(deps).me,
      "/dashboard": (deps) => portalRouter(deps).dashboard,
      "/sites": (deps) => portalRouter(deps).sites,
      "/jobs": (deps) => portalRouter(deps).jobs,
    },
    apiRouters: {
      "/client-portal": (deps) => {
        const given = createDependencies(deps);
        const router = createStaffRouter(deps, createAccountReads(given), createAccountCommands(given));
        return addContentRoutes(deps, router, createClientContent(createContentDependencies(deps)));
      },
    },
    subscribers: (deps) => portalSubscribers(createWorkerDependencies(deps)),
  };
}
