import { userAuthorityPort, type ModuleDeps, type UnitOfWork } from "../../platform";
import { getDisplayNames, getUserContext, getUserContexts, listActiveUsers } from "../identity";
import type { OperationalDependencies } from "./application/context";
import { createProfileUseCases } from "./application/profile-service";
import { createWorkerRateUseCases } from "./application/worker-rate-service";
import { createWorkerViews } from "./application/worker-view";
import type { RateRepository } from "./domain/rate-repository";
import { assignmentRepository } from "./infrastructure/assignment-repository";
import { clientRepository } from "./infrastructure/client-repository";
import { jobRepository } from "./infrastructure/job-repository";
import { previousAddressRepository } from "./infrastructure/previous-address-repository";
import { pmProfileRepository, workerProfileRepository } from "./infrastructure/profile-repository";
import { rateRepository } from "./infrastructure/rate-repository";
import { siteContactRepository, siteRepository } from "./infrastructure/site-repository";

// What the use cases are given. The pay rates are not among them: their repository goes only to the
// use cases of the files of §4.4.

/** Called while the routers are built: only then can a port be found. */
export function createSharedDependencies(deps: ModuleDeps): OperationalDependencies {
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
    assignments: assignmentRepository,
  } satisfies OperationalDependencies);
}

/** Everything the routers call. */
export function createOperationalUseCases(deps: ModuleDeps) {
  const shared = createSharedDependencies(deps);
  const rates: RateRepository<UnitOfWork> = rateRepository;
  const views = createWorkerViews(shared, rates);
  return Object.freeze({
    shared,
    workerRates: createWorkerRateUseCases(shared, rates, views),
    profiles: createProfileUseCases(shared, views),
  });
}

export type OperationalUseCases = ReturnType<typeof createOperationalUseCases>;
