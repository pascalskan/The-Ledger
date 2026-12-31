import { UnauthenticatedError, type UnitOfWork } from "../../../platform";
import type { SiteSelection } from "../../operational";
import type { AccountRepository } from "../domain/repositories";

// Who a portal unit answers: the account of the context's portal actor, its client and the sites it
// reaches (§4.4), read in this unit. Never anything a request sent. Read on every request, so that a
// narrowed list bites at once.

export interface PortalScope {
  readonly accountId: string;
  readonly clientId: string;
  readonly contactName: string;
  /** Every site of the client, or the account's live list, which may be empty. */
  readonly siteIds: SiteSelection;
}

const notAuthenticated = () => new UnauthenticatedError("Authentication is required.", { invalidToken: true });

/**
 * Refuses as not authenticated unless the account is active and of the actor's client. With `lock`
 * the account's row is locked first (§5.4), before anything a command writes or counts.
 */
export async function readPortalScope(
  accounts: AccountRepository<UnitOfWork>,
  uow: UnitOfWork,
  { lock = false }: { readonly lock?: boolean } = {},
): Promise<PortalScope> {
  const { actor, causation } = uow.context;
  if (actor.kind !== "portal_user" || causation !== null) throw notAuthenticated();
  const accountId = actor.portalAccountId.toLowerCase();
  const account = await (lock ? accounts.lock(uow, accountId) : accounts.find(uow, accountId));
  if (account === null || account.status !== "active" || account.clientId !== actor.clientId.toLowerCase()) {
    throw notAuthenticated();
  }
  return {
    accountId,
    clientId: account.clientId,
    contactName: account.contactName,
    siteIds: account.allSites ? "all" : await accounts.liveSites(uow, accountId),
  };
}
