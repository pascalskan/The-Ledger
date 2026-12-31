import { randomUUID } from "node:crypto";
import { ServiceBusyError, type UnitOfWork } from "../../../platform";
import { countLinkRequest, EmailAddress, isLinkLive, Password, SecretToken } from "../../identity";
import { linkToSend } from "../domain/account";
import { AUDIT_CATALOGUE } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import { dropBody, type ApiRequest, type AuthDependencies } from "./auth-context";
import { fieldsOf, resetRequestFields, setPasswordFields } from "./inputs";
import { requestLink, sha256 } from "./links";

// Asking for a reset, and setting a password with a link (§4.2): Identity's `links.ts`.

/** It answers the same whatever it finds, and sends nothing itself: the worker does. */
export async function requestPasswordReset(deps: AuthDependencies, req: ApiRequest, body: unknown): Promise<void> {
  const email = new EmailAddress(fieldsOf(resetRequestFields, body).email);
  if (!deps.resetBucket.take(new Date())) {
    deps.limitedLog("portal_reset_rate_exhausted");
    throw new ServiceBusyError();
  }
  const hash = sha256(email.value);
  // One unit with no company: the attempt row, and whose the address is.
  const found = await deps.auth.runWithoutCompany(async (tx) => {
    const current = await deps.counters.lock(tx, hash, "reset");
    const decision = countLinkRequest(current, await deps.counters.readNow(tx));
    if (!decision.allowed) return "limited" as const;
    await deps.counters.save(tx, hash, "reset", decision.counter);
    return deps.addresses.find(tx, email.value);
  });
  if (found === "limited") {
    deps.limitedLog("portal_link_limit_reached");
    return;
  }
  // The same unit and reads with no account, for a company that does not exist.
  const companyId = found?.companyId ?? randomUUID();
  await deps.run(deps.auth.systemContext(req, companyId), async (uow) => {
    const account = await deps.accounts.find(uow, found?.accountId ?? randomUUID());
    const client = await deps.clients.read(uow, account?.clientId ?? randomUUID());
    if (account === null || account.status === "deactivated" || client?.status !== "active") return;
    if ((await deps.tenant(uow)).status !== "active") return;
    await requestLink(uow, account.accountId, "reset");
  });
}

const badLink = () => new RefusedError("INVALID_LINK");

async function findLiveLink(deps: AuthDependencies, uow: UnitOfWork, tokenHash: Buffer) {
  const link = await deps.links.find(uow, tokenHash);
  return link !== null && isLinkLive(link, await deps.accounts.readNow(uow)) ? link : null;
}

/** It does not sign the person in. A password refused for its form leaves the link as it was. */
export async function setPasswordByLink(deps: AuthDependencies, req: ApiRequest, body: unknown): Promise<void> {
  const input = fieldsOf(setPasswordFields, body);
  const password = Password.forSetting(input.password);
  const token = SecretToken.parse(input.token);
  if (token === null) throw badLink();
  const { companyId } = token;
  const tokenHash = sha256(token.randomBytes());

  const found = await deps.run(deps.auth.systemContext(req, companyId), async (uow) => {
    const link = await findLiveLink(deps, uow, tokenHash);
    return link === null ? null : deps.accounts.find(uow, link.accountId);
  });
  if (found === null) throw badLink();
  const { accountId, clientId } = found;

  dropBody(req);
  // Only the hashing is inside the turn: a turn that times out loses nothing that was written.
  const passwordHash = await deps.auth.passwords.withTurn(req, (turn) => turn.hash(password.reveal()));

  // Every refusal here is thrown, so that nothing of the unit stays.
  await deps.run(deps.auth.accountContext(req, { companyId, accountId, clientId }), async (uow) => {
    const account = await deps.accounts.lock(uow, accountId);
    await deps.links.hold(uow, accountId);
    // Read again: what was found before the lock may be old.
    const link = await findLiveLink(deps, uow, tokenHash);
    if (account === null || link === null) throw badLink();
    // The link's kind is the one the account's status calls for: no invitation for an account that
    // has a password, and no reset for one that is invited or deactivated.
    if (linkToSend(link.purpose, account.status) !== link.purpose) throw badLink();
    if (!sha256(account.email).equals(link.addressHash)) throw badLink();
    if ((await deps.clients.read(uow, clientId))?.status !== "active") throw badLink();
    const { status } = await deps.tenant(uow);
    if (status !== "active") {
      throw new RefusedError(status === "suspended" ? "TENANT_SUSPENDED" : "TENANT_TERMINATED");
    }

    const now = await deps.accounts.readNow(uow);
    const revokedSessions = await deps.sessions.revokeAll(uow, accountId, "password_reset", now);
    // No row: a newer link superseded this one since the read, and everything above rolls back.
    if (!(await deps.links.markUsed(uow, link.tokenId, now))) throw badLink();
    await deps.links.supersedeAll(uow, accountId, now);
    await deps.attempts.clear(uow.tx, link.addressHash, now);
    await deps.credentials.save(uow, accountId, passwordHash);
    const invited = account.status === "invited";
    // The address is not written, so no address can be taken.
    // Written when already `active` too: a link being sent meanwhile is then not stored, and a reset
    // still due is mailed afresh by the retry.
    await deps.accounts.update(uow, accountId, { status: "active" });
    await uow.audit.append({
      entryType: AUDIT_CATALOGUE.passwordSet.type,
      sourceObjectType: "PortalAccount",
      sourceObjectId: accountId,
      clientId,
      ...(invited ? { previousValue: { status: "invited" }, newValue: { status: "active" } } : {}),
      metadata: { revokedSessions },
    });
  });
}
