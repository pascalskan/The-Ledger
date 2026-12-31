import { userAuthorityPort, type ModuleDeps, type PortalAuthorityPort } from "../../platform";
import { createResetBucket } from "../identity";
import { getClientSummary, listClientSiteRefs } from "../operational";
import { getTenantContext } from "../tenant";
import type { AuthDependencies } from "./application/auth-context";
import { createPortalAuthority } from "./application/authority";
import type { Clients, Dependencies, WorkerDependencies } from "./application/context";
import type { RequestDependencies } from "./application/request-context";
import type { DocumentDependencies } from "./application/document-context";
import { shareRepository } from "./infrastructure/document-repository";
import { createLimitedLog } from "./application/limited-log";
import {
  credentialRepository,
  linkCounterRepository,
  linkRepository,
  sessionRepository,
  signInCounterRepository,
} from "./infrastructure/access-repositories";
import { requestRepository } from "./infrastructure/request-repository";
import { accountRepository, addressRepository } from "./infrastructure/account-repository";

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

/** Requests (M3). Called while the routers are built. */
export function createRequestDependencies(deps: ModuleDeps): RequestDependencies {
  return {
    run: deps.runInTransaction,
    authority: deps.ports.get(userAuthorityPort),
    accounts: accountRepository,
    requests: requestRepository,
  };
}

/** Documents (M4a). Called while the routers are built. */
export function createDocumentDependencies(deps: ModuleDeps): DocumentDependencies {
  return {
    run: deps.runInTransaction,
    authority: deps.ports.get(userAuthorityPort),
    accounts: accountRepository,
    clients,
    shares: shareRepository,
    storage: deps.fileStorage,
    logger: deps.logger,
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

/** The public routes' own. Called once for a process: the bucket and the log limit are its. */
export function createAuthDependencies(deps: ModuleDeps): AuthDependencies {
  const { portalAuth } = deps;
  if (portalAuth === undefined) throw new Error("The portal needs the portal_auth capability");
  return {
    logger: deps.logger,
    limitedLog: createLimitedLog(deps.logger),
    resetBucket: createResetBucket(),
    run: deps.runInTransaction,
    auth: portalAuth,
    async tenant(uow) {
      const { status, lifecycleVersion } = await getTenantContext(uow);
      return { status, lifecycleVersion };
    },
    clients,
    accounts: accountRepository,
    addresses: addressRepository,
    credentials: credentialRepository,
    sessions: sessionRepository,
    links: linkRepository,
    counters: linkCounterRepository,
    attempts: signInCounterRepository,
  };
}

/** The port asks for no capability: the platform calls it, and the worker has none. */
export const portalAuthority = (): PortalAuthorityPort =>
  createPortalAuthority({ clients, sessions: sessionRepository });
