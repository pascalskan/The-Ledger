import { and, asc, eq, gt, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { SessionRepository } from "../domain/repositories";
import type { RevocationReason } from "../domain/session";
import { parseRole, type UserStatus } from "../domain/user";
import { at } from "./expressions";
import { refreshTokens, sessions, userRoles, users } from "./schema";

// sessions and refresh_tokens, and the platform's one-statement check of a request.

const live = (now: Date) => [isNull(sessions.revokedAt), gt(sessions.absoluteExpiresAt, now)];

const theSession = (uow: UnitOfWork, sessionId: string, ...conditions: (SQL | undefined)[]) =>
  tenantWhere(sessions, uow.context, eq(sessions.sessionId, sessionId), ...conditions);

/** Locks the company's sessions that match, in `session_id` order (§5.4). */
async function lockInOrder(uow: UnitOfWork, matching: SQL): Promise<void> {
  await uow.tx
    .select({ sessionId: sessions.sessionId })
    .from(sessions)
    .where(matching)
    .orderBy(asc(sessions.sessionId))
    .for("no key update");
}

/** Revokes the company's live sessions that match, locking them first unless the caller has. */
async function revokeAll(
  uow: UnitOfWork,
  reason: RevocationReason,
  now: Date,
  locked: boolean,
  ...conditions: (SQL | undefined)[]
): Promise<number> {
  const matching = tenantWhere(sessions, uow.context, ...live(now), ...conditions);
  if (!locked) await lockInOrder(uow, matching);
  const rows = await uow.tx
    .update(sessions)
    .set({ revokedAt: at(now), revokeReason: reason })
    .where(matching)
    .returning({ sessionId: sessions.sessionId });
  return rows.length;
}

export const sessionRepository: SessionRepository<UnitOfWork> = {
  async insertSession(uow, session) {
    const row = tenantValues(sessions, uow.context, {
      userId: session.userId,
      tenantLifecycleVersion: session.lifecycleVersion,
      absoluteExpiresAt: session.absoluteExpiresAt,
      mayReplaceAuthenticator: session.mayReplaceAuthenticator,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${sessions} (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at,
            may_replace_authenticator)
          VALUES (DEFAULT, ${row.companyId}, ${row.userId}, ${row.tenantLifecycleVersion},
            ${at(row.absoluteExpiresAt)}, ${row.mayReplaceAuthenticator})
          RETURNING session_id, created_at::text AS created_at`,
    );
    const made = result.rows[0] as { session_id: string; created_at: string };
    return { sessionId: made.session_id, createdAt: new Date(made.created_at) };
  },

  async insertRefreshToken(uow, sessionId, tokenHash, expiresAt) {
    const row = tenantValues(refreshTokens, uow.context, { sessionId, tokenHash, expiresAt });
    await uow.tx.execute(
      sql`INSERT INTO ${refreshTokens} (company_id, session_id, token_hash, expires_at)
          VALUES (${row.companyId}, ${row.sessionId}, ${row.tokenHash}, ${at(row.expiresAt)})`,
    );
  },

  async findRefreshToken(uow, tokenHash) {
    const [row] = await uow.tx
      .select({
        tokenId: refreshTokens.tokenId,
        sessionId: sessions.sessionId,
        userId: sessions.userId,
        expiresAt: refreshTokens.expiresAt,
        rotatedAt: refreshTokens.rotatedAt,
        sessionRevokedAt: sessions.revokedAt,
        sessionExpiresAt: sessions.absoluteExpiresAt,
        lifecycleVersion: sessions.tenantLifecycleVersion,
      })
      .from(refreshTokens)
      .innerJoin(sessions, and(eq(sessions.sessionId, refreshTokens.sessionId), tenantWhere(sessions, uow.context)))
      .where(tenantWhere(refreshTokens, uow.context, eq(refreshTokens.tokenHash, tokenHash)));
    return row ?? null;
  },

  async lockSession(uow, sessionId) {
    await uow.tx
      .select({ sessionId: sessions.sessionId })
      .from(sessions)
      .where(theSession(uow, sessionId))
      .for("no key update");
  },

  async rotateRefreshToken(uow, tokenId, now) {
    const rows = await uow.tx
      .update(refreshTokens)
      .set({ rotatedAt: at(now) })
      .where(
        tenantWhere(refreshTokens, uow.context, eq(refreshTokens.tokenId, tokenId), isNull(refreshTokens.rotatedAt)),
      )
      .returning({ tokenId: refreshTokens.tokenId });
    return rows.length === 1;
  },

  async readSession(uow, userId, sessionId) {
    const [row] = await uow.tx
      .select({ createdAt: sessions.createdAt, mayReplaceAuthenticator: sessions.mayReplaceAuthenticator })
      .from(sessions)
      .where(theSession(uow, sessionId, eq(sessions.userId, userId)));
    return row ?? null;
  },

  async withdrawReplacementRight(uow, sessionId) {
    await uow.tx.update(sessions).set({ mayReplaceAuthenticator: false }).where(theSession(uow, sessionId));
  },

  listLiveSessions: (uow, userId, now) =>
    uow.tx
      .select({ sessionId: sessions.sessionId, tokenIssuedAt: refreshTokens.issuedAt })
      .from(sessions)
      .innerJoin(
        refreshTokens,
        and(
          eq(refreshTokens.sessionId, sessions.sessionId),
          isNull(refreshTokens.rotatedAt),
          tenantWhere(refreshTokens, uow.context),
        ),
      )
      .where(tenantWhere(sessions, uow.context, eq(sessions.userId, userId), ...live(now))),

  async revokeSession(uow, sessionId, reason, now) {
    const rows = await uow.tx
      .update(sessions)
      .set({ revokedAt: at(now), revokeReason: reason })
      .where(theSession(uow, sessionId, isNull(sessions.revokedAt)))
      .returning({ sessionId: sessions.sessionId });
    return rows.length === 1;
  },

  lockSessions: (uow, userId, alsoSessionId, now) =>
    lockInOrder(
      uow,
      tenantWhere(
        sessions,
        uow.context,
        eq(sessions.userId, userId),
        or(and(...live(now)), eq(sessions.sessionId, alsoSessionId)),
      ),
    ),

  revokeUserSessions: (uow, userId, reason, now, { exceptSessionId, locked = false } = {}) =>
    revokeAll(
      uow,
      reason,
      now,
      locked,
      eq(sessions.userId, userId),
      exceptSessionId === undefined ? undefined : ne(sessions.sessionId, exceptSessionId),
    ),

  revokeStaleSessions: (uow, lifecycleVersion, reason, now) =>
    revokeAll(uow, reason, now, false, lt(sessions.tenantLifecycleVersion, lifecycleVersion)),

  async readAuthority(uow, userId, sessionId) {
    const [row] = await uow.tx
      .select({
        status: users.status,
        role: userRoles.role,
        lifecycleVersion: sessions.tenantLifecycleVersion,
        sessionLive: sql<boolean>`coalesce(${sessions.revokedAt} IS NULL
          AND ${sessions.absoluteExpiresAt} > statement_timestamp(), false)`,
      })
      .from(users)
      .innerJoin(userRoles, and(eq(userRoles.userId, users.userId), tenantWhere(userRoles, uow.context)))
      .leftJoin(
        sessions,
        and(eq(sessions.userId, users.userId), eq(sessions.sessionId, sessionId), tenantWhere(sessions, uow.context)),
      )
      .where(tenantWhere(users, uow.context, eq(users.userId, userId)));
    return row === undefined
      ? null
      : { ...row, status: row.status as UserStatus, role: parseRole(row.role) };
  },
};
