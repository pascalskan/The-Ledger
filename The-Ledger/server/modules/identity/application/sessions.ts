import { ForbiddenError, NotFoundError, type ExecutionContext, type UnitOfWork, type VerifiedUser } from "../../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import { SecretToken } from "../domain/secret-token";
import {
  judgeRefresh,
  refreshTokenExpiry,
  sessionEndedByCap,
  sessionExpiry,
  type RevocationReason,
} from "../domain/session";
import type { DoctrineRole } from "../domain/user";
import { actorOf, newToken, sha256, type ApiRequest, type IdentityDependencies } from "./context";

// Sessions (§4.6): made after a second step, rotated by refresh, ended by sign-out, revocation and
// the cap. Making a session, and UC2-02 to UC2-05.

export const ACCESS_TOKEN_SECONDS = 900;

export interface SignedInUser {
  readonly userId: string;
  readonly companyId: string;
  readonly role: DoctrineRole;
  readonly displayName: string;
}

export interface SessionMade {
  readonly sessionId: string;
  /** Goes into the cookie and nowhere else. */
  readonly refresh: { readonly token: SecretToken; readonly expiresAt: Date };
  readonly user: SignedInUser;
  readonly email: string;
}

export interface SessionAnswer {
  readonly accessToken: string;
  readonly expiresIn: number;
  readonly user: SignedInUser;
  readonly refresh: SessionMade["refresh"];
}

/** Signed after the commit: a token is never handed out for a session that rolled back. */
export async function sessionAnswer(deps: IdentityDependencies, made: SessionMade): Promise<SessionAnswer> {
  const { user } = made;
  const accessToken = await deps.auth.signAccessToken({
    sub: user.userId,
    company_id: user.companyId,
    role: user.role,
    email: made.email,
    sid: made.sessionId,
  });
  return { accessToken, expiresIn: ACCESS_TOKEN_SECONDS, user, refresh: made.refresh };
}

async function signedInUser(deps: IdentityDependencies, uow: UnitOfWork, userId: string) {
  const user = await deps.users.findUser(uow, userId);
  if (user === null) throw new Error("A user with a session was not found");
  const { displayName, role, email } = user;
  return { user: { userId, companyId: uow.context.companyId, role, displayName }, email };
}

/**
 * With 20 live sessions, the one a new session ends, locked. Taken before anything later in the
 * order of §5.4 is written; nothing is revoked until the second step has passed.
 */
export async function lockSessionTheCapEnds(
  deps: IdentityDependencies,
  uow: UnitOfWork,
  userId: string,
): Promise<string | null> {
  const live = await deps.sessions.listLiveSessions(uow, userId, await deps.users.readNow(uow));
  const ended = sessionEndedByCap(live);
  if (ended !== null) await deps.sessions.lockSession(uow, ended);
  return ended;
}

async function recordRevoked(
  uow: UnitOfWork,
  change: { userId: string; sessionId: string | null; reason: RevocationReason; count: number },
): Promise<void> {
  await uow.events.record({
    eventType: EVENT_TYPES.sessionRevoked,
    sourceObjectType: "User",
    sourceObjectId: change.userId,
    payload: change,
  });
}

export type SignInMethod = "code" | "recovery_code" | "setup" | "email_code";

/** "Making a session" (§5.5), under the user's lock. */
export async function makeSession(
  deps: IdentityDependencies,
  uow: UnitOfWork,
  input: {
    readonly userId: string;
    readonly method: SignInMethod;
    readonly mayReplaceAuthenticator: boolean;
    readonly endedSessionId: string | null;
    /** From the reading that judged the company active. */
    readonly lifecycleVersion: number;
  },
): Promise<SessionMade> {
  const { userId, method, endedSessionId, lifecycleVersion } = input;
  const now = await deps.users.readNow(uow);
  // A sign-out, which takes no user lock, may have ended it first.
  const capEnded =
    endedSessionId !== null && (await deps.sessions.revokeSession(uow, endedSessionId, "session_limit", now));
  if (capEnded) {
    await recordRevoked(uow, { userId, sessionId: endedSessionId, reason: "session_limit", count: 1 });
  }
  const absoluteExpiresAt = sessionExpiry(now);
  const { sessionId } = await deps.sessions.insertSession(uow, {
    userId,
    lifecycleVersion,
    absoluteExpiresAt,
    mayReplaceAuthenticator: input.mayReplaceAuthenticator,
  });
  const { token, hash } = newToken(uow.context.companyId);
  const expiresAt = refreshTokenExpiry(now, absoluteExpiresAt);
  await deps.sessions.insertRefreshToken(uow, sessionId, hash, expiresAt);
  await uow.audit.append({
    entryType: AUDIT_TYPES.sessionStarted,
    sourceObjectType: "Session",
    sourceObjectId: sessionId,
    metadata: { userId, method, ...(capEnded ? { endedSessionId } : {}) },
  });
  await uow.events.record({
    eventType: EVENT_TYPES.sessionStarted,
    sourceObjectType: "Session",
    sourceObjectId: sessionId,
    payload: { userId, sessionId },
  });
  return { sessionId, refresh: { token, expiresAt }, ...(await signedInUser(deps, uow, userId)) };
}

const ended = () => new RefusedError("UNAUTHENTICATED");

/** UC2-02. A refusal that revokes is committed before it is answered. */
export async function refreshSession(
  deps: IdentityDependencies,
  req: ApiRequest,
  cookie: string | undefined,
): Promise<SessionAnswer> {
  const token = SecretToken.parse(cookie);
  if (token === null) throw ended();
  const tokenHash = sha256(token.randomBytes());

  const outcome = await deps.run(deps.auth.systemContext(req, token.companyId), async (uow) => {
    const found = await deps.sessions.findRefreshToken(uow, tokenHash);
    if (found === null) return ended();
    const { userId, sessionId } = found;
    await deps.users.lockUsers(uow, [userId]);
    await deps.sessions.lockSession(uow, sessionId);
    // Read again: what was found before the locks may be old.
    const held = await deps.sessions.findRefreshToken(uow, tokenHash);
    const facts = await deps.users.readSignInFacts(uow, userId);
    if (held === null || facts === null) return ended();
    const tenant = await deps.tenant(uow);
    const now = await deps.users.readNow(uow);
    const verdict = judgeRefresh(
      {
        sessionRevokedAt: held.sessionRevokedAt,
        sessionExpiresAt: held.sessionExpiresAt,
        sessionLifecycleVersion: held.lifecycleVersion,
        tokenRotatedAt: held.rotatedAt,
        tokenExpiresAt: held.expiresAt,
        userStatus: facts.status,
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
        await deps.sessions.revokeSession(uow, sessionId, "token_reuse", now);
        await uow.audit.append({
          entryType: AUDIT_TYPES.sessionTokenReused,
          sourceObjectType: "Session",
          sourceObjectId: sessionId,
          metadata: { userId },
        });
        await recordRevoked(uow, { userId, sessionId, reason: "token_reuse", count: 1 });
        return { reused: { companyId: token.companyId, userId, sessionId } };
      }
      case "rotate": {
        if (!(await deps.sessions.rotateRefreshToken(uow, held.tokenId, now))) return ended();
        const next = newToken(token.companyId);
        const expiresAt = refreshTokenExpiry(now, held.sessionExpiresAt);
        await deps.sessions.insertRefreshToken(uow, sessionId, next.hash, expiresAt);
        return {
          sessionId,
          refresh: { token: next.token, expiresAt },
          ...(await signedInUser(deps, uow, userId)),
        } satisfies SessionMade;
      }
    }
  });
  if (outcome instanceof RefusedError) throw outcome;
  if ("reused" in outcome) {
    // Written once the revocation is committed.
    deps.logger.warn(outcome.reused, "refresh_token_reused");
    throw ended();
  }
  return sessionAnswer(deps, outcome);
}

/** UC2-03. The answer is the same whatever the cookie was. */
export async function signOut(deps: IdentityDependencies, req: ApiRequest, cookie: string | undefined): Promise<void> {
  const token = SecretToken.parse(cookie);
  if (token === null) return;
  const { companyId } = token;
  const tokenHash = sha256(token.randomBytes());

  /** The session still to end, and whether the token is the one its owner holds now. */
  const read = async (uow: UnitOfWork) => {
    const found = await deps.sessions.findRefreshToken(uow, tokenHash);
    const now = await deps.users.readNow(uow);
    if (found === null || found.sessionRevokedAt !== null || found.sessionExpiresAt <= now) return null;
    return { ...found, now, current: found.rotatedAt === null && found.expiresAt > now };
  };

  const first = await deps.run(deps.auth.systemContext(req, companyId), async (uow) => {
    const session = await read(uow);
    if (session === null) return null;
    const facts = await deps.users.readSignInFacts(uow, session.userId);
    return { current: session.current, userId: session.userId, role: facts?.role };
  });
  if (first === null) return;

  const user: VerifiedUser | null =
    first.current && first.role !== undefined ? { companyId, userId: first.userId, role: first.role } : null;

  const revoke = (context: ExecutionContext, asUser: boolean) =>
    deps.run(context, async (uow) => {
      const before = await read(uow);
      if (before === null) return true;
      await deps.sessions.lockSession(uow, before.sessionId);
      const session = await read(uow);
      if (session === null) return true;
      // A token rotated meanwhile proves less: the write is then the system's.
      if (asUser && !session.current) return false;
      const { sessionId, userId, now } = session;
      await deps.sessions.revokeSession(uow, sessionId, "logout", now);
      await uow.audit.append({
        entryType: AUDIT_TYPES.sessionRevoked,
        sourceObjectType: "Session",
        sourceObjectId: sessionId,
        metadata: { reason: "logout", count: 1, ...(asUser ? {} : { userId }) },
      });
      await recordRevoked(uow, { userId, sessionId, reason: "logout", count: 1 });
      return true;
    });

  if (user !== null && (await revoke(deps.auth.userContext(req, user), true))) return;
  await revoke(deps.auth.systemContext(req, companyId), false);
}

/** Every live session and live challenge of a user (UC2-04, UC2-05). The user's row is locked. */
async function revokeAll(deps: IdentityDependencies, uow: UnitOfWork, userId: string): Promise<void> {
  const now = await deps.users.readNow(uow);
  const count = await deps.sessions.revokeUserSessions(uow, userId, "revoke_all", now);
  const challenges = await deps.twoFactor.endUserChallenges(uow, userId, now);
  if (count === 0 && challenges === 0) return;
  await uow.audit.append({
    entryType: AUDIT_TYPES.sessionRevoked,
    sourceObjectType: "User",
    sourceObjectId: userId,
    metadata: { reason: "revoke_all", count },
  });
  if (count > 0) await recordRevoked(uow, { userId, sessionId: null, reason: "revoke_all", count });
}

/** UC2-04. */
export async function revokeOwnSessions(deps: IdentityDependencies, context: ExecutionContext): Promise<void> {
  const { userId } = actorOf(context);
  await deps.run(context, async (uow) => {
    const [self] = await deps.users.lockUsers(uow, [userId]);
    if (self?.status !== "active") throw new ForbiddenError();
    await revokeAll(deps, uow, userId);
  });
}

/** UC2-05. The CEO may name themselves. */
export async function revokeUserSessions(
  deps: IdentityDependencies,
  context: ExecutionContext,
  userId: string,
): Promise<void> {
  const actor = actorOf(context);
  if (actor.role !== "ceo") throw new ForbiddenError();
  await deps.run(context, async (uow) => {
    const locked = await deps.users.lockUsers(uow, [actor.userId, userId]);
    const facts = await deps.users.readSignInFacts(uow, actor.userId);
    if (facts?.status !== "active" || facts.role !== "ceo") throw new ForbiddenError();
    if (!locked.some((user) => user.userId === userId.toLowerCase())) throw new NotFoundError();
    await revokeAll(deps, uow, userId);
  });
}
