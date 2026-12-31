import type { ExecutionContext, UnitOfWork } from "../../../platform";
import { judgeRefresh, refreshTokenExpiry, SecretToken } from "../../identity";
import { AUDIT_CATALOGUE } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import { newToken, type ApiRequest, type AuthDependencies } from "./auth-context";
import { sha256 } from "./links";

// Sessions (§4.2): rotated by refresh and ended by sign-out. Identity's `sessions.ts`, with the
// account's row in place of the user's and the client read each time.

export interface SessionMade {
  readonly companyId: string;
  readonly accountId: string;
  readonly clientId: string;
  readonly sessionId: string;
  /** Goes into the cookie and nowhere else. */
  readonly refresh: { readonly token: SecretToken; readonly expiresAt: Date };
}

export interface SessionAnswer {
  readonly accessToken: string;
  readonly refresh: SessionMade["refresh"];
}

/** Signed after the commit: a token is never handed out for a session that rolled back. */
export async function sessionAnswer(deps: AuthDependencies, made: SessionMade): Promise<SessionAnswer> {
  const accessToken = await deps.auth.signPortalToken({
    sub: made.accountId,
    company_id: made.companyId,
    client_id: made.clientId,
    role: "client",
    sid: made.sessionId,
  });
  return { accessToken, refresh: made.refresh };
}

const ended = () => new RefusedError("UNAUTHENTICATED");

/** A refusal that revokes is committed before it is answered. */
export async function refreshSession(
  deps: AuthDependencies,
  req: ApiRequest,
  cookie: string | undefined,
): Promise<SessionAnswer> {
  const token = SecretToken.parse(cookie);
  if (token === null) throw ended();
  const { companyId } = token;
  const tokenHash = sha256(token.randomBytes());

  const outcome = await deps.run(deps.auth.systemContext(req, companyId), async (uow) => {
    const found = await deps.sessions.findRefreshToken(uow, tokenHash);
    if (found === null) return ended();
    const { accountId, sessionId } = found;
    const account = await deps.accounts.lock(uow, accountId);
    await deps.sessions.lock(uow, sessionId);
    // Read again: what was found before the locks may be old.
    const held = await deps.sessions.findRefreshToken(uow, tokenHash);
    if (held === null || account === null) return ended();
    const { clientId } = account;
    const client = await deps.clients.read(uow, clientId);
    const tenant = await deps.tenant(uow);
    const now = await deps.accounts.readNow(uow);
    const usable =
      account.status === "active" && client?.status === "active" && client.switchOffs === held.clientSwitchOffs;
    const verdict = judgeRefresh(
      {
        sessionRevokedAt: held.sessionRevokedAt,
        sessionExpiresAt: held.sessionExpiresAt,
        sessionLifecycleVersion: held.lifecycleVersion,
        tokenRotatedAt: held.rotatedAt,
        tokenExpiresAt: held.expiresAt,
        // Identity's rule has no client: an account that may not use this session is as a gone user.
        userStatus: usable ? "active" : "deactivated",
        tenantStatus: tenant.status,
        companyLifecycleVersion: tenant.lifecycleVersion,
      },
      now,
    );
    switch (verdict) {
      case "ended":
        return ended();
      case "superseded":
        return new RefusedError("REFRESH_SUPERSEDED");
      case "tenant_suspended":
        return new RefusedError("TENANT_SUSPENDED");
      case "tenant_terminated":
        return new RefusedError("TENANT_TERMINATED");
      case "reused": {
        if (await deps.sessions.revoke(uow, sessionId, "token_reuse", now)) {
          await uow.audit.append({
            entryType: AUDIT_CATALOGUE.sessionsEnded.type,
            sourceObjectType: "PortalAccount",
            sourceObjectId: accountId,
            clientId,
            metadata: { reason: "token_reuse", sessionId, count: 1 },
          });
        }
        return { reused: { companyId, accountId, sessionId } };
      }
      case "rotate": {
        if (!(await deps.sessions.rotate(uow, held.tokenId, now))) return ended();
        const next = newToken(companyId);
        const expiresAt = refreshTokenExpiry(now, held.sessionExpiresAt);
        await deps.sessions.insertRefreshToken(uow, sessionId, next.hash, expiresAt);
        return {
          companyId,
          accountId,
          clientId,
          sessionId,
          refresh: { token: next.token, expiresAt },
        } satisfies SessionMade;
      }
    }
  });
  if (outcome instanceof RefusedError) throw outcome;
  if ("reused" in outcome) {
    // Written once the revocation is committed.
    deps.logger.warn(outcome.reused, "portal_refresh_token_reused");
    throw ended();
  }
  return sessionAnswer(deps, outcome);
}

/** The answer is the same whatever the cookie was. */
export async function signOut(deps: AuthDependencies, req: ApiRequest, cookie: string | undefined): Promise<void> {
  const token = SecretToken.parse(cookie);
  if (token === null) return;
  const { companyId } = token;
  const tokenHash = sha256(token.randomBytes());

  /** The session still to end, and whether the token is the one its owner holds now. */
  const read = async (uow: UnitOfWork) => {
    const found = await deps.sessions.findRefreshToken(uow, tokenHash);
    const now = await deps.accounts.readNow(uow);
    if (found === null || found.sessionRevokedAt !== null || found.sessionExpiresAt <= now) return null;
    return { ...found, now, current: found.rotatedAt === null && found.expiresAt > now };
  };

  const first = await deps.run(deps.auth.systemContext(req, companyId), async (uow) => {
    const session = await read(uow);
    if (session === null) return null;
    const account = await deps.accounts.find(uow, session.accountId);
    return account === null ? null : { current: session.current, account };
  });
  if (first === null) return;
  const { accountId, clientId } = first.account;

  const revoke = (context: ExecutionContext, asAccount: boolean) =>
    deps.run(context, async (uow) => {
      const before = await read(uow);
      if (before === null) return true;
      await deps.sessions.lock(uow, before.sessionId);
      const session = await read(uow);
      if (session === null) return true;
      // A token rotated meanwhile proves less: the write is then the system's.
      if (asAccount && !session.current) return false;
      const { sessionId, now } = session;
      await deps.sessions.revoke(uow, sessionId, "logout", now);
      await uow.audit.append({
        entryType: AUDIT_CATALOGUE.logout.type,
        sourceObjectType: "PortalAccount",
        sourceObjectId: accountId,
        clientId,
        metadata: { sessionId },
      });
      return true;
    });

  if (first.current && (await revoke(deps.auth.accountContext(req, { companyId, accountId, clientId }), true))) return;
  await revoke(deps.auth.systemContext(req, companyId), false);
}
