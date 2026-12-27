import { userAuthorityPort, type ModuleDeps } from "../../platform";
import { getDisplayNames, getUserContext, getUserContexts, listActiveUsers } from "../identity";
import type { OperationalDependencies } from "./application/context";
import { clientRepository } from "./infrastructure/client-repository";
import { previousAddressRepository } from "./infrastructure/previous-address-repository";
import { pmProfileRepository, workerProfileRepository } from "./infrastructure/profile-repository";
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
  } satisfies OperationalDependencies);
}
