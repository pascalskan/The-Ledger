import { bind, userAuthorityPort, type ModuleDeps, type ModuleRegistration, type UnitOfWork } from "../../platform";
import { archivedWorkPort, ceoReentryPort } from "../identity";
import { createHeldHoursRouter } from "./api/held-router";
import { createCancellationRequestRouter, createRateRequestRouter } from "./api/request-router";
import { addWorkerJobRoutes, addWorkerShiftRoutes, createJobRouter, createScheduleRouter } from "./api/job-router";
import { asPort } from "./api/errors";
import { createLimitLiftRouter } from "./api/limit-lift-router";
import { addJobItemRoutes } from "./api/job-item-router";
import { createClientRouter, createSiteRouter, createWorkerRouter, routerFor } from "./api/router";
import * as jobSurface from "./application/job-surface";
import * as portalReads from "./application/portal-reads";
import * as surface from "./application/public-surface";
import {
  jobClosurePort,
  pendingSubmissionsPort,
  shiftEndedPort,
  type JobClosure,
  type LateAcceptance,
  type PendingSubmissions,
  type ShiftEnded,
  type ShiftEndedInput,
} from "./application/ports";
import {
  createArchivedWorkProvider,
  createJobClosureProvider,
  createLimitLifts,
  createOperationalUseCases,
  createRequestLimitLog,
  createShiftLimitLog,
  createShiftRecordProvider,
  createWorkerUseCases,
} from "./dependencies";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "./domain/catalogue";
import type { ClientJobFilter, ClientSiteFilter, JobPosition, SiteSelection } from "./domain/portal-reads";
import { assignmentRepository } from "./infrastructure/assignment-repository";
import { jobRepository } from "./infrastructure/job-repository";
import { limitLiftRepository } from "./infrastructure/lift-repository";
import { portalReadRepository } from "./infrastructure/portal-read-repository";
import { shiftRepository } from "./infrastructure/shift-repository";
import { siteRepository } from "./infrastructure/site-repository";
import { workerProfileRepository } from "./infrastructure/profile-repository";

// The operational module's public surface (Phase 3 spec §4.9). No command is exported here, and no
// function returns a rate.

export { jobClosurePort, pendingSubmissionsPort, shiftEndedPort, type JobClosure, type PendingSubmissions };
export type { LateAcceptance, ShiftEnded, ShiftEndedInput };
export type { ShiftRecordAnswer } from "./application/shift-record";
export type { OpenShift } from "./domain/shift-records";
export type { LastRemoval } from "./domain/assignment";
export { UNFINISHED_KINDS } from "./domain/job";
export { CLOSURE_NOTES_MAX } from "./domain/job";
export { SENT_LIST_MAX } from "./application/inputs";
export type { JobStatus, Loss, PendingCounts, UnfinishedItem, UnfinishedKind } from "./domain/job";
export type { JobContextRecord } from "./domain/job-records";
export type { SiteContextRecord } from "./domain/records";
export type { SiteStatus } from "./domain/site";
export type { Classification } from "./domain/worker";
export type {
  ClientDeliverable,
  ClientJob,
  ClientJobCount,
  ClientJobFilter,
  ClientMilestone,
  ClientSite,
  ClientSiteFilter,
  ClientSiteRef,
  ClientSummary,
  JobCrewMember,
  JobOwner,
  JobPosition,
  SiteOwner,
  SiteSelection,
} from "./domain/portal-reads";
export type { ClientPage } from "./application/portal-reads";
export type { ClientStatus } from "./domain/client";
export type { SiteType } from "./domain/site";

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
export const getLimitLiftedAt = (uow: UnitOfWork, userId: string) =>
  surface.getLimitLiftedAt({ lifts: limitLiftRepository }, uow, userId);
export const getShiftRecord = createShiftRecordProvider();
export const listOpenShifts = (
  uow: UnitOfWork,
  of: { readonly jobIds: readonly string[]; readonly workerIds: readonly string[] },
) => surface.listOpenShifts({ shifts: shiftRepository }, uow, of);

// The portal module's reads (Phase 6a §4.1). No role's scope is applied: the portal gives the client,
// the sites and the statuses its account reaches.
const portal = { portal: portalReadRepository };
export const getClientSummary = (uow: UnitOfWork, clientId: string) =>
  portalReads.getClientSummary(portal, uow, clientId);
export const listClientSites = (uow: UnitOfWork, filter: ClientSiteFilter, page: portalReads.ClientPage<string>) =>
  portalReads.listClientSites(portal, uow, filter, page);
export const listClientSiteRefs = (uow: UnitOfWork, clientId: string, siteIds: SiteSelection) =>
  portalReads.listClientSiteRefs(portal, uow, clientId, siteIds);
export const countClientSites = (uow: UnitOfWork, filter: ClientSiteFilter) =>
  portalReads.countClientSites(portal, uow, filter);
export const listClientJobs = (uow: UnitOfWork, filter: ClientJobFilter, page: portalReads.ClientPage<JobPosition>) =>
  portalReads.listClientJobs(portal, uow, filter, page);
export const getClientJob = (uow: UnitOfWork, filter: Omit<ClientJobFilter, "jobIds">, jobId: string) =>
  portalReads.getClientJob(portal, uow, filter, jobId);
export const countClientJobs = (uow: UnitOfWork, filter: Omit<ClientJobFilter, "jobIds">) =>
  portalReads.countClientJobs(portal, uow, filter);
export const listUpcomingClientJobs = (uow: UnitOfWork, filter: Omit<ClientJobFilter, "jobIds">, limit: number) =>
  portalReads.listUpcomingClientJobs(portal, uow, filter, limit);
export const listManagedSiteIds = (uow: UnitOfWork, userId: string) =>
  portalReads.listManagedSiteIds(portal, uow, userId);
/** Names for staff lists of up to 200, one statement each. */
export const getClientNames = (uow: UnitOfWork, clientIds: readonly string[]) =>
  portalReads.getClientNames(portal, uow, clientIds);
export const getSiteNames = (uow: UnitOfWork, siteIds: readonly string[]) =>
  portalReads.getSiteNames(portal, uow, siteIds);
export const getJobOwner = (uow: UnitOfWork, jobId: string) => portalReads.getJobOwner(portal, uow, jobId);
export const getSiteOwner = (uow: UnitOfWork, siteId: string) => portalReads.getSiteOwner(portal, uow, siteId);
export const listManagedJobCrew = (uow: UnitOfWork, managerId: string, statuses: readonly string[], workerId?: string) =>
  portalReads.listManagedJobCrew(portal, uow, managerId, statuses, workerId);
export const listClientJobCrew = (uow: UnitOfWork, clientId: string, jobIds: readonly string[]) =>
  portalReads.listClientJobCrew(portal, uow, clientId, jobIds);
export const listClientJobMilestones = (uow: UnitOfWork, clientId: string, jobId: string) =>
  portalReads.listClientJobMilestones(portal, uow, clientId, jobId);
export const listClientJobDeliverables = (uow: UnitOfWork, clientId: string, jobId: string) =>
  portalReads.listClientJobDeliverables(portal, uow, clientId, jobId);

export interface OperationalOptions {
  /** A fake for tests. Without one the module requires `operational.pendingSubmissions`. */
  readonly pendingSubmissions?: PendingSubmissions;
  /** A fake for tests. Without one the module requires `operational.shiftEnded`. */
  readonly shiftEnded?: ShiftEnded;
  /** Provides `operational.jobClosure`. Off for a factory with fakes, which nothing requires it of (§4.9). */
  readonly exposeClosurePort?: boolean;
}

/** The port, its refusals as the platform's errors. */
function jobClosureProvider(): JobClosure {
  const port = createJobClosureProvider();
  return Object.freeze({
    lockForClosure: asPort(port.lockForClosure),
    unfinishedForJob: asPort(port.unfinishedForJob),
    shiftsInProgress: asPort(port.shiftsInProgress),
    close: asPort(port.close),
    recordBlocked: asPort(port.recordBlocked),
  });
}

export function createOperationalModule(options: OperationalOptions = {}): ModuleRegistration {
  let requestLimitLog: ReturnType<typeof createRequestLimitLog> | undefined;
  let shiftLimitLog: ReturnType<typeof createShiftLimitLog> | undefined;
  const shiftLog = (deps: ModuleDeps) => (shiftLimitLog ??= createShiftLimitLog(deps));
  // A port can be taken only while the routers are built, so this is called inside their factories.
  const reviewPorts = (deps: ModuleDeps) => ({
    pendingSubmissions: options.pendingSubmissions ?? deps.ports.get(pendingSubmissionsPort),
    shiftEnded: options.shiftEnded ?? deps.ports.get(shiftEndedPort),
  });
  const useCases = (deps: ModuleDeps) =>
    createOperationalUseCases(
      deps,
      reviewPorts(deps),
      (requestLimitLog ??= createRequestLimitLog(deps)),
      shiftLog(deps),
    );
  const router =
    (create: typeof createClientRouter) =>
    (deps: ModuleDeps) =>
      create(deps, useCases(deps));
  return {
    name: "operational",
    auditEntryTypes: Object.values(AUDIT_CATALOGUE),
    producesEvents: Object.values(EVENT_CATALOGUE),
    requiresPorts: [
      userAuthorityPort,
      // The CEO's password and code again, for a limit lift (§4.15).
      ceoReentryPort,
      ...(options.pendingSubmissions === undefined ? [pendingSubmissionsPort] : []),
      ...(options.shiftEnded === undefined ? [shiftEndedPort] : []),
    ],
    providesPorts: [
      bind(archivedWorkPort, createArchivedWorkProvider),
      ...(options.exposeClosurePort === true ? [bind(jobClosurePort, jobClosureProvider)] : []),
    ],
    apiRouters: {
      "/clients": router(createClientRouter),
      "/limit-lifts": (deps) =>
        createLimitLiftRouter(
          deps,
          createLimitLifts(deps, reviewPorts(deps).pendingSubmissions, deps.ports.get(ceoReentryPort)),
        ),
      "/sites": router(createSiteRouter),
      "/workers": (deps) => {
        const routes = routerFor(deps);
        // A worker's jobs have a factory of use cases of their own (§4.4).
        const worker = createWorkerUseCases(deps, reviewPorts(deps), shiftLog(deps));
        addWorkerJobRoutes(deps, routes, worker.jobs);
        addWorkerShiftRoutes(deps, routes, worker.shiftQueries, worker.shifts);
        return createWorkerRouter(deps, useCases(deps), routes);
      },
      "/jobs": (deps) => {
        const all = useCases(deps);
        return addJobItemRoutes(deps, createJobRouter(deps, all), all);
      },
      "/schedule": (deps) => createScheduleRouter(deps, useCases(deps)),
      "/held-hours": (deps) => createHeldHoursRouter(deps, useCases(deps).heldHours),
      "/rate-requests": (deps) => createRateRequestRouter(deps, useCases(deps).requests),
      "/cancellation-requests": (deps) => createCancellationRequestRouter(deps, useCases(deps).requests),
    },
  };
}

/** The registered module provides the closure port: the Review Centre requires it (§4.9). */
export const operationalModule: ModuleRegistration = createOperationalModule({ exposeClosurePort: true });
