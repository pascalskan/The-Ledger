import { randomUUID } from "node:crypto";
import { EmailAddress, NO_PASSWORD, Password, sessionEndedByCap, sessionExpiry, refreshTokenExpiry } from "../../identity";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import { ATTEMPT_LIMITS, dropBody, newToken, type ApiRequest, type AuthDependencies } from "./auth-context";
import { fieldsOf, signInFields } from "./inputs";
import { sha256 } from "./links";
import { sessionAnswer, type SessionAnswer, type SessionMade } from "./sessions";

// Sign-in (§4.2): Identity's `sign-in.ts` and `makeSession` without a second step. The hash is
// compared with no lock held, and checked unchanged under the account's lock before a session.

const refused = () => new RefusedError("INVALID_CREDENTIALS");
const blocked = () =>
  new RefusedError("SIGN_IN_BLOCKED", { retryAfterSeconds: ATTEMPT_LIMITS.blockMs / 1000 });

interface Matched {
  readonly companyId: string;
  readonly accountId: string;
  readonly clientId: string;
  readonly hash: string;
  readonly window: string;
}

/**
 * In the password turn: the count, the read and the comparison, and nothing else. An address with no
 * account, an account that is not active and an inactive client cost the same reads and one compare.
 */
async function comparePassword(
  deps: AuthDependencies,
  req: ApiRequest,
  email: EmailAddress,
  addressHash: Buffer,
  password: Password | null,
): Promise<Matched | RefusedError> {
  return deps.auth.passwords.withTurn(req, async (turn) => {
    const { counted, found } = await deps.auth.runWithoutCompany(async (tx) => {
      const counted = await deps.attempts.count(tx, addressHash, ATTEMPT_LIMITS);
      return { counted, found: counted.allowed ? await deps.addresses.find(tx, email.value) : null };
    });
    if (!counted.allowed) return blocked();
    if (counted.newlyBlocked) deps.logger.warn("portal_sign_in_blocked");

    // With no account, the same reads for a company that does not exist.
    const companyId = found?.companyId ?? randomUUID();
    const accountId = found?.accountId ?? randomUUID();
    const facts = await deps.run(deps.auth.systemContext(req, companyId), async (uow) => {
      const account = await deps.accounts.find(uow, accountId);
      const stored = await deps.credentials.read(uow, accountId);
      const client = await deps.clients.read(uow, account?.clientId ?? randomUUID());
      return { account, stored, client };
    });
    const { account, stored, client } = facts;
    const hash = account?.status === "active" && client?.status === "active" ? stored : null;
    const matched = await turn.compare(password?.reveal() ?? NO_PASSWORD, password === null ? null : hash);
    if (!matched || account === null || hash === null) return refused();
    return { companyId, accountId, clientId: account.clientId, hash, window: counted.window };
  });
}

export async function signIn(deps: AuthDependencies, req: ApiRequest, body: unknown): Promise<SessionAnswer> {
  const input = fieldsOf(signInFields, body);
  const email = new EmailAddress(input.email);
  const addressHash = sha256(email.value);
  // Over 72 bytes it can match nothing: counted and compared all the same.
  const password = Password.forCheck(input.password);
  dropBody(req);
  const matched = await comparePassword(deps, req, email, addressHash, password);
  if (matched instanceof RefusedError) throw matched;
  const { companyId, accountId, clientId, hash, window } = matched;

  const context = deps.auth.accountContext(req, { companyId, accountId, clientId });
  const made = await deps.run(context, async (uow): Promise<SessionMade | RefusedError> => {
    // The account's lock first: every command that ends access takes it too.
    const account = await deps.accounts.lock(uow, accountId);
    const stored = await deps.credentials.read(uow, accountId);
    const client = await deps.clients.read(uow, clientId);
    // The attempt stays counted for these.
    if (account?.status !== "active" || stored !== hash || client?.status !== "active") return refused();
    const tenant = await deps.tenant(uow);
    if (tenant.status !== "active") {
      return new RefusedError(tenant.status === "suspended" ? "TENANT_SUSPENDED" : "TENANT_TERMINATED");
    }

    const now = await deps.accounts.readNow(uow);
    const ended = sessionEndedByCap(await deps.sessions.listLive(uow, accountId, now));
    if (ended !== null) await deps.sessions.lock(uow, ended);
    await deps.attempts.takeBack(uow.tx, addressHash, window, ATTEMPT_LIMITS);
    // A sign-out, which takes no account lock, may have ended it first.
    const capEnded = ended !== null && (await deps.sessions.revoke(uow, ended, "session_limit", now));

    const absoluteExpiresAt = sessionExpiry(now);
    const sessionId = await deps.sessions.insert(uow, {
      accountId,
      absoluteExpiresAt,
      lifecycleVersion: tenant.lifecycleVersion,
      // From the reading that judged the client active: a later switch off leaves this behind.
      clientSwitchOffs: client.switchOffs,
    });
    const { token, hash: tokenHash } = newToken(companyId);
    const expiresAt = refreshTokenExpiry(now, absoluteExpiresAt);
    await deps.sessions.insertRefreshToken(uow, sessionId, tokenHash, expiresAt);
    await deps.accounts.stampLogin(uow, accountId, now);
    await uow.audit.append({
      entryType: AUDIT_CATALOGUE.login.type,
      sourceObjectType: "PortalAccount",
      sourceObjectId: accountId,
      clientId,
      metadata: { sessionId, ...(capEnded ? { endedSessionId: ended } : {}) },
    });
    await uow.events.record({
      eventType: EVENT_CATALOGUE.login.type,
      sourceObjectType: "PortalAccount",
      sourceObjectId: accountId,
      payload: { accountId, clientId },
    });
    return { companyId, accountId, clientId, sessionId, refresh: { token, expiresAt } };
  });
  if (made instanceof RefusedError) throw made;
  return sessionAnswer(deps, made);
}
