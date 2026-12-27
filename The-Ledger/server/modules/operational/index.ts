import { bind, userAuthorityPort, type ModuleDeps, type ModuleRegistration, type UnitOfWork } from "../../platform";
import { archivedWorkPort } from "../identity";
import { createCancellationRequestRouter, createRateRequestRouter } from "./api/request-router";
import { addWorkerJobRoutes, createJobRouter, createScheduleRouter } from "./api/job-router";
import { asPort } from "./api/errors";
import { createClientRouter, createSiteRouter, createWorkerRouter, routerFor } from "./api/router";
import * as jobSurface from "./application/job-surface";
import * as surface from "./application/public-surface";
import { jobClosurePort, type JobClosure, type PendingSubmissions } from "./application/ports";
import {
  createArchivedWorkProvider,
  createJobClosureProvider,
  createOperationalUseCases,
  createRequestLimitLog,
  createWorkerUseCases,
} from "./dependencies";
import { AUDIT_TYPES, EVENT_TYPES, JOB_AUDIT_TYPES, JOB_EVENT_TYPES } from "./domain/catalogue";
import { assignmentRepository } from "./infrastructure/assignment-repository";
import { jobRepository } from "./infrastructure/job-repository";
import { siteRepository } from "./infrastructure/site-repository";
import { workerProfileRepository } from "./infrastructure/profile-repository";

// The operational module's public surface (Phase 3 spec §4.9). No command is exported here, and no
// function returns a rate.

export { jobClosurePort, type JobClosure, type PendingSubmissions };
export type { JobStatus, Loss, PendingCounts } from "./domain/job";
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

export interface OperationalOptions {
  /** The Review Centre's answers; "nothing pending, no losses" until Phase 4. */
  readonly pendingSubmissions?: PendingSubmissions;
  /** Provides `operational.jobClosure`. Off until the Review Centre requires it (§4.9). */
  readonly exposeClosurePort?: boolean;
}

/** The port, its refusals as the platform's errors. */
function jobClosureProvider(): JobClosure {
  const port = createJobClosureProvider();
  return Object.freeze({
    lockForClosure: asPort(port.lockForClosure),
    close: asPort(port.close),
    recordBlocked: asPort(port.recordBlocked),
  });
}

export function createOperationalModule(options: OperationalOptions = {}): ModuleRegistration {
  let requestLimitLog: ReturnType<typeof createRequestLimitLog> | undefined;
  const useCases = (deps: ModuleDeps) =>
    createOperationalUseCases(deps, options.pendingSubmissions, (requestLimitLog ??= createRequestLimitLog(deps)));
  const router =
    (create: typeof createClientRouter) =>
    (deps: ModuleDeps) =>
      create(deps, useCases(deps));
  return {
    name: "operational",
    auditEntryTypes: [...registrations(AUDIT_TYPES), ...registrations(JOB_AUDIT_TYPES, true)],
    producesEvents: [...registrations(EVENT_TYPES), ...registrations(JOB_EVENT_TYPES, true)],
    requiresPorts: [userAuthorityPort],
    providesPorts: [
      bind(archivedWorkPort, createArchivedWorkProvider),
      ...(options.exposeClosurePort === true ? [bind(jobClosurePort, jobClosureProvider)] : []),
    ],
    apiRouters: {
      "/clients": router(createClientRouter),
      "/sites": router(createSiteRouter),
      "/workers": (deps) => {
        const routes = routerFor(deps);
        // A worker's jobs have a factory of use cases of their own (§4.4).
        addWorkerJobRoutes(deps, routes, createWorkerUseCases(deps));
        return createWorkerRouter(deps, useCases(deps), routes);
      },
      "/jobs": (deps) => createJobRouter(deps, useCases(deps)),
      "/schedule": (deps) => createScheduleRouter(deps, useCases(deps)),
      "/rate-requests": (deps) => createRateRequestRouter(deps, useCases(deps).requests),
      "/cancellation-requests": (deps) => createCancellationRequestRouter(deps, useCases(deps).requests),
    },
  };
}

export const operationalModule: ModuleRegistration = createOperationalModule();
