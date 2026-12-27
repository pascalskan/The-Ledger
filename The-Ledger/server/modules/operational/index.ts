import { Router } from "express";
import { bind, userAuthorityPort, type ModuleDeps, type ModuleRegistration, type UnitOfWork } from "../../platform";
import { archivedWorkPort } from "../identity";
import { createJobRouter, createScheduleRouter, createWorkerJobRouter } from "./api/job-router";
import { createClientRouter, createSiteRouter, createWorkerRouter } from "./api/router";
import * as jobSurface from "./application/job-surface";
import * as surface from "./application/public-surface";
import { createArchivedWorkProvider, createOperationalUseCases, createWorkerUseCases } from "./dependencies";
import { AUDIT_TYPES, EVENT_TYPES, JOB_AUDIT_TYPES, JOB_EVENT_TYPES } from "./domain/catalogue";
import { assignmentRepository } from "./infrastructure/assignment-repository";
import { jobRepository } from "./infrastructure/job-repository";
import { siteRepository } from "./infrastructure/site-repository";
import { workerProfileRepository } from "./infrastructure/profile-repository";

// The operational module's public surface (Phase 3 spec §4.9). No command is exported here, and no
// function returns a rate.

export type { JobStatus } from "./domain/job";
export type { JobContextRecord } from "./domain/job-records";
export type { SiteContextRecord } from "./domain/records";
export type { SiteStatus } from "./domain/site";
export type { Classification } from "./domain/worker";

const dependencies = { sites: siteRepository, workers: workerProfileRepository };
const jobDependencies = { jobs: jobRepository, assignments: assignmentRepository };

// For any module's unit of work. Each answers for the company of the unit's context only.
export const lockSiteForUse = (uow: UnitOfWork, siteId: string) => surface.lockSiteForUse(dependencies, uow, siteId);
export const getSiteContexts = (uow: UnitOfWork, siteIds: readonly string[]) =>
  surface.getSiteContexts(dependencies, uow, siteIds);
export const getWorkerClassification = (uow: UnitOfWork, workerId: string) =>
  surface.getWorkerClassification(dependencies, uow, workerId);
export const getJobContext = (uow: UnitOfWork, jobId: string) => jobSurface.getJobContext(jobDependencies, uow, jobId);
export const getJobContexts = (uow: UnitOfWork, jobIds: readonly string[]) =>
  jobSurface.getJobContexts(jobDependencies, uow, jobIds);
export const lockJobForSubmission = (uow: UnitOfWork, jobId: string) =>
  jobSurface.lockJobForSubmission(jobDependencies, uow, jobId);
export const isJobManager = (uow: UnitOfWork, jobId: string, userId: string) =>
  jobSurface.isJobManager(jobDependencies, uow, jobId, userId);
export const listManagedJobIds = (uow: UnitOfWork, userId: string, statuses?: readonly string[]) =>
  jobSurface.listManagedJobIds(jobDependencies, uow, userId, statuses);
export const wasEverAssigned = (uow: UnitOfWork, jobId: string, workerId: string) =>
  jobSurface.wasEverAssigned(jobDependencies, uow, jobId, workerId);
export const getLastRemoval = (uow: UnitOfWork, jobId: string, workerId: string) =>
  jobSurface.getLastRemoval(jobDependencies, uow, jobId, workerId);

const registrations = (types: Readonly<Record<string, string>>, jobRequired = false) =>
  Object.values(types).map((type) => ({ type, jobRequired }));

export function createOperationalModule(): ModuleRegistration {
  const router =
    (create: typeof createClientRouter) =>
    (deps: ModuleDeps) =>
      create(deps, createOperationalUseCases(deps));
  return {
    name: "operational",
    auditEntryTypes: [...registrations(AUDIT_TYPES), ...registrations(JOB_AUDIT_TYPES, true)],
    producesEvents: [...registrations(EVENT_TYPES), ...registrations(JOB_EVENT_TYPES, true)],
    requiresPorts: [userAuthorityPort],
    providesPorts: [bind(archivedWorkPort, createArchivedWorkProvider)],
    apiRouters: {
      "/clients": router(createClientRouter),
      "/sites": router(createSiteRouter),
      "/workers": (deps) => {
        const namespace = Router();
        // A worker's jobs have routes and a factory of their own (§4.4).
        namespace.use("/me/jobs", createWorkerJobRouter(deps, createWorkerUseCases(deps)));
        namespace.use(createWorkerRouter(deps, createOperationalUseCases(deps)));
        return namespace;
      },
      "/jobs": (deps) => createJobRouter(deps, createOperationalUseCases(deps)),
      "/schedule": (deps) => createScheduleRouter(deps, createOperationalUseCases(deps)),
    },
  };
}

export const operationalModule: ModuleRegistration = createOperationalModule();
