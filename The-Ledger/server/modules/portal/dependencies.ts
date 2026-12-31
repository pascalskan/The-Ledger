import { userAuthorityPort, type ModuleDeps } from "../../platform";
import { getClientSummary, listClientSiteRefs } from "../operational";
import type { Clients, Dependencies, WorkerDependencies } from "./application/context";
import {
  credentialRepository,
  linkCounterRepository,
  linkRepository,
  sessionRepository,
} from "./infrastructure/access-repositories";
import { accountRepository } from "./infrastructure/account-repository";

// What the use cases are given: the platform's members, Operational's reads and the module's own
// repositories.

const clients: Clients = {
  read: getClientSummary,
  async ownsSites(uow, clientId, siteIds) {
    // The ids are distinct: the read answers only those that are the client's.
    return (await listClientSiteRefs(uow, clientId, siteIds)).length === siteIds.length;
  },
};

/** Called while the routers are built. */
export function createDependencies(deps: ModuleDeps): Dependencies {
  return {
    run: deps.runInTransaction,
    authority: deps.ports.get(userAuthorityPort),
    clients,
    accounts: accountRepository,
    credentials: credentialRepository,
    sessions: sessionRepository,
    links: linkRepository,
    counters: linkCounterRepository,
  };
}

export function createWorkerDependencies(deps: ModuleDeps): WorkerDependencies {
  const { email } = deps;
  if (email === undefined) throw new Error("The portal needs the email capability");
  return {
    logger: deps.logger,
    email,
    accounts: accountRepository,
    sessions: sessionRepository,
    links: linkRepository,
  };
}
