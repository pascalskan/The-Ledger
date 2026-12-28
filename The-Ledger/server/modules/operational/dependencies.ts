import { userAuthorityPort, type ModuleDeps, type UnitOfWork } from "../../platform";
import { getDisplayNames, getUserContext, getUserContexts, listActiveUsers, type CeoReentry } from "../identity";
import { createAssignmentRateUseCases } from "./application/assignment-rate-service";
import { createAssignmentUseCases } from "./application/assignment-service";
import { createAssignmentViews } from "./application/assignment-view";
import { createHeldHoursUseCases } from "./application/held-hours-service";
import { createHeldDetail } from "./application/held-hours-view";
import type { OperationalDependencies } from "./application/context";
import { createJobClosure } from "./application/job-closure";
import type { JobClosure, PendingSubmissions, ShiftEnded } from "./application/ports";
import { createJobItemUseCases } from "./application/job-item-service";
import { createLimitLiftUseCases } from "./application/limit-lift-service";
import { createLimitLog, type LimitLog } from "./application/limit-log";
import { createOwnProfileUseCases } from "./application/own-profile-service";
import { createProfileUseCases } from "./application/profile-service";
import { createArchivedWork } from "./application/reactivation-view";
import { createRequestUseCases } from "./application/request-service";
import { createShiftEnd } from "./application/shift-end";
import type { Intake } from "./application/shift-intake";
import { createShiftRecordReader } from "./application/shift-record";
import { createShiftUseCases } from "./application/shift-service";
import { createWorkerJobUseCases } from "./application/worker-job-service";
import { createWorkerRateUseCases } from "./application/worker-rate-service";
import { createWorkerShiftQueries } from "./application/worker-shift-query-service";
import { createWorkerShiftUseCases } from "./application/worker-shift-service";
import { createWorkerViews } from "./application/worker-view";
import type { RateRepository } from "./domain/rate-repository";
import { assignmentRepository } from "./infrastructure/assignment-repository";
import { clientRepository } from "./infrastructure/client-repository";
import { deliverableRepository, milestoneRepository } from "./infrastructure/job-item-repository";
import { heldShiftRepository } from "./infrastructure/held-shift-repository";
import { jobRepository } from "./infrastructure/job-repository";
import { limitLiftRepository } from "./infrastructure/lift-repository";
import { previousAddressRepository } from "./infrastructure/previous-address-repository";
import { pmProfileRepository, workerProfileRepository } from "./infrastructure/profile-repository";
import { rateRepository } from "./infrastructure/rate-repository";
import { cancellationRequestRepository } from "./infrastructure/request-repository";
import { shiftRepository } from "./infrastructure/shift-repository";
import { siteContactRepository, siteRepository } from "./infrastructure/site-repository";

// What the use cases are given. The pay rates are not among them: their repository goes only to the
// use cases of the files of §4.4.

/** Called while the routers are built: only then can a port be found. */
export function createSharedDependencies(
  deps: ModuleDeps,
  pendingSubmissions: PendingSubmissions,
): OperationalDependencies {
  return Object.freeze({
    run: deps.runInTransaction,
    authority: deps.ports.get(userAuthorityPort),
    users: { getUserContext, getUserContexts, getDisplayNames, listActiveUsers },
    clients: clientRepository,
    sites: siteRepository,
    contacts: siteContactRepository,
    previousAddresses: previousAddressRepository,
    workers: workerProfileRepository,
    pmProfiles: pmProfileRepository,
    jobs: jobRepository,
    milestones: milestoneRepository,
    deliverables: deliverableRepository,
    assignments: assignmentRepository,
    cancellationRequests: cancellationRequestRepository,
    shifts: shiftRepository,
    heldShifts: heldShiftRepository,
    pendingSubmissions,
  } satisfies OperationalDependencies);
}

/** One for a process: it holds back the lines of one account (§4.13). */
export const createRequestLimitLog = (deps: ModuleDeps): LimitLog =>
  createLimitLog(deps.logger, "request_limit_reached");

/** One for a process, as for requests (§4.6). */
export const createShiftLimitLog = (deps: ModuleDeps): LimitLog =>
  createLimitLog(deps.logger, "shift_limit_reached");

/** What the shift commands are given: a function that ends a shift, never a rate (§4.4). */
const shiftIntake = (shared: OperationalDependencies, hook: ShiftEnded, limitLog: LimitLog): Intake => ({
  deps: shared,
  finish: createShiftEnd(shared, rateRepository, hook),
  limitLog,
});

/** What the Review Centre answers: no default, so that nothing can end a shift without it. */
export interface ReviewPorts {
  readonly pendingSubmissions: PendingSubmissions;
  readonly shiftEnded: ShiftEnded;
}

/** Everything the routers call. */
export function createOperationalUseCases(
  deps: ModuleDeps,
  { pendingSubmissions, shiftEnded }: ReviewPorts,
  requestLimitLog: LimitLog = createRequestLimitLog(deps),
  shiftLimitLog: LimitLog = createShiftLimitLog(deps),
) {
  const shared = createSharedDependencies(deps, pendingSubmissions);
  const rates: RateRepository<UnitOfWork> = rateRepository;
  const views = createWorkerViews(shared, rates);
  const assignmentViews = createAssignmentViews(shared, rates);
  const intake = shiftIntake(shared, shiftEnded, shiftLimitLog);
  return Object.freeze({
    shared,
    workerRates: createWorkerRateUseCases(shared, rates, views),
    profiles: createProfileUseCases(shared, views),
    assignments: createAssignmentUseCases(shared, assignmentViews),
    assignmentRates: createAssignmentRateUseCases(shared, rates, assignmentViews),
    requests: createRequestUseCases(shared, rates, requestLimitLog),
    ownProfile: createOwnProfileUseCases(shared),
    milestones: createJobItemUseCases(shared, "milestone"),
    deliverables: createJobItemUseCases(shared, "deliverable"),
    shifts: createShiftUseCases(intake),
    heldHours: createHeldHoursUseCases(shared, createHeldDetail(shared, rates), intake.finish),
  });
}

/**
 * A worker's routes. The queries are built from the shared dependencies alone, which hold no rate
 * (§4.4); the shift commands are also handed what ends a shift.
 */
export function createWorkerUseCases(
  deps: ModuleDeps,
  { pendingSubmissions, shiftEnded }: ReviewPorts,
  shiftLimitLog: LimitLog = createShiftLimitLog(deps),
) {
  const shared = createSharedDependencies(deps, pendingSubmissions);
  return Object.freeze({
    jobs: createWorkerJobUseCases(shared),
    shiftQueries: createWorkerShiftQueries(shared),
    shifts: createWorkerShiftUseCases(shiftIntake(shared, shiftEnded, shiftLimitLog)),
  });
}

/** The limit lifts' own route: the only one given the CEO's password and code check. */
export const createLimitLifts = (deps: ModuleDeps, pendingSubmissions: PendingSubmissions, reentry: CeoReentry) =>
  createLimitLiftUseCases(createSharedDependencies(deps, pendingSubmissions), limitLiftRepository, reentry);

/** `getShiftRecord`, which no router reaches. */
export const createShiftRecordProvider = () =>
  createShiftRecordReader(
    { shifts: shiftRepository, heldShifts: heldShiftRepository, assignments: assignmentRepository },
    rateRepository,
  );

/** The provider of `identity.archivedWork`, which no router reaches. */
export function createArchivedWorkProvider() {
  const describe = createArchivedWork(
    {
      jobs: jobRepository,
      assignments: assignmentRepository,
      sites: siteRepository,
      workers: workerProfileRepository,
      pmProfiles: pmProfileRepository,
      shifts: shiftRepository,
    },
    rateRepository,
  );
  return Object.freeze({ describe });
}

/** The provider of `operational.jobClosure`, which no router reaches. */
export function createJobClosureProvider(): JobClosure {
  // In the order of `UNFINISHED_KINDS`. Of the money, only the ids of pending requests are handed over.
  return createJobClosure(jobRepository, shiftRepository, [
    ["milestone", (uow, scope, jobId) => milestoneRepository.listUnfinishedIds(uow, scope, jobId)],
    ["deliverable", (uow, scope, jobId) => deliverableRepository.listUnfinishedIds(uow, scope, jobId)],
    ["rate_request", (uow, scope, jobId) => rateRepository.listPendingRateRequestIds(uow, scope, jobId)],
    ["cancellation_request", (uow, scope, jobId) => cancellationRequestRepository.listPendingIds(uow, scope, jobId)],
  ]);
}

export type OperationalUseCases = ReturnType<typeof createOperationalUseCases>;
