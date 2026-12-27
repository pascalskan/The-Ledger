import { userAuthorityPort, type ModuleDeps, type UnitOfWork } from "../../platform";
import { getDisplayNames, getUserContext, getUserContexts, listActiveUsers } from "../identity";
import { createAssignmentRateUseCases } from "./application/assignment-rate-service";
import { createAssignmentUseCases } from "./application/assignment-service";
import { createAssignmentViews } from "./application/assignment-view";
import type { OperationalDependencies } from "./application/context";
import { createJobClosure } from "./application/job-closure";
import { noPendingSubmissions, type JobClosure, type PendingSubmissions } from "./application/ports";
import { createLimitLog, type LimitLog } from "./application/limit-log";
import { createOwnProfileUseCases } from "./application/own-profile-service";
import { createProfileUseCases } from "./application/profile-service";
import { createArchivedWork } from "./application/reactivation-view";
import { createRequestUseCases } from "./application/request-service";
import { createWorkerJobUseCases } from "./application/worker-job-service";
import { createWorkerRateUseCases } from "./application/worker-rate-service";
import { createWorkerViews } from "./application/worker-view";
import type { RateRepository } from "./domain/rate-repository";
import { assignmentRepository } from "./infrastructure/assignment-repository";
import { clientRepository } from "./infrastructure/client-repository";
import { deliverableRepository, milestoneRepository } from "./infrastructure/job-item-repository";
import { jobRepository } from "./infrastructure/job-repository";
import { createJobItemUseCases } from "./application/milestone-service";
import { previousAddressRepository } from "./infrastructure/previous-address-repository";
import { pmProfileRepository, workerProfileRepository } from "./infrastructure/profile-repository";
import { rateRepository } from "./infrastructure/rate-repository";
import { cancellationRequestRepository } from "./infrastructure/request-repository";
import { siteContactRepository, siteRepository } from "./infrastructure/site-repository";

// What the use cases are given. The pay rates are not among them: their repository goes only to the
// use cases of the files of §4.4.

/** Called while the routers are built: only then can a port be found. */
export function createSharedDependencies(
  deps: ModuleDeps,
  pendingSubmissions: PendingSubmissions = noPendingSubmissions,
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
    pendingSubmissions,
  } satisfies OperationalDependencies);
}

/** One for a process: it holds back the lines of one account (§4.13). */
export const createRequestLimitLog = (deps: ModuleDeps): LimitLog =>
  createLimitLog(deps.logger, "request_limit_reached");

/** Everything the routers call. */
export function createOperationalUseCases(
  deps: ModuleDeps,
  pendingSubmissions?: PendingSubmissions,
  requestLimitLog: LimitLog = createRequestLimitLog(deps),
) {
  const shared = createSharedDependencies(deps, pendingSubmissions);
  const rates: RateRepository<UnitOfWork> = rateRepository;
  const views = createWorkerViews(shared, rates);
  const assignmentViews = createAssignmentViews(shared, rates);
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
  });
}

/** A worker's routes: built from the shared dependencies alone, which hold no rate (§4.4). */
export function createWorkerUseCases(deps: ModuleDeps) {
  return createWorkerJobUseCases(createSharedDependencies(deps));
}

/** The provider of `identity.archivedWork`, which no router reaches. */
export function createArchivedWorkProvider() {
  const describe = createArchivedWork(
    {
      jobs: jobRepository,
      assignments: assignmentRepository,
      sites: siteRepository,
      workers: workerProfileRepository,
      pmProfiles: pmProfileRepository,
    },
    rateRepository,
  );
  return Object.freeze({ describe });
}

/** The provider of `operational.jobClosure`, which no router reaches. */
export function createJobClosureProvider(): JobClosure {
  return createJobClosure(jobRepository);
}

export type OperationalUseCases = ReturnType<typeof createOperationalUseCases>;
