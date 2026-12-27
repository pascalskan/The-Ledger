import { userAuthorityPort, type ModuleDeps, type ModuleRegistration, type UnitOfWork } from "../../platform";
import { createClientRouter, createSiteRouter, createWorkerRouter } from "./api/router";
import * as surface from "./application/public-surface";
import { createOperationalUseCases } from "./dependencies";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";
import { siteRepository } from "./infrastructure/site-repository";
import { workerProfileRepository } from "./infrastructure/profile-repository";

// The operational module's public surface (Phase 3 spec §4.9). No command is exported here, and no
// function returns a rate.

export type { SiteContextRecord } from "./domain/records";
export type { SiteStatus } from "./domain/site";
export type { Classification } from "./domain/worker";

const dependencies = { sites: siteRepository, workers: workerProfileRepository };

// For any module's unit of work. Each answers for the company of the unit's context only.
export const lockSiteForUse = (uow: UnitOfWork, siteId: string) => surface.lockSiteForUse(dependencies, uow, siteId);
export const getSiteContexts = (uow: UnitOfWork, siteIds: readonly string[]) =>
  surface.getSiteContexts(dependencies, uow, siteIds);
export const getWorkerClassification = (uow: UnitOfWork, workerId: string) =>
  surface.getWorkerClassification(dependencies, uow, workerId);

export function createOperationalModule(): ModuleRegistration {
  const router =
    (create: typeof createClientRouter) =>
    (deps: ModuleDeps) =>
      create(deps, createOperationalUseCases(deps));
  return {
    name: "operational",
    auditEntryTypes: Object.values(AUDIT_CATALOGUE),
    producesEvents: Object.values(EVENT_CATALOGUE),
    requiresPorts: [userAuthorityPort],
    apiRouters: {
      "/clients": router(createClientRouter),
      "/sites": router(createSiteRouter),
      "/workers": router(createWorkerRouter),
    },
  };
}

export const operationalModule: ModuleRegistration = createOperationalModule();
