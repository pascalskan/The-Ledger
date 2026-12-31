import { and, asc, eq, gt, isNull, lt, sql, type SQL } from "drizzle-orm";
import { tenantValues, tenantWhere, type DbTransaction, type UnitOfWork } from "../../../platform";
import type { AccountStatus, LinkPurpose, RevocationReason } from "../domain/account";
import type {
  CredentialRepository,
  LinkCounterRepository,
  LinkRepository,
  SessionRepository,
  SignInCounterRepository,
} from "../domain/repositories";
import { at, atOrNull, milliseconds } from "./expressions";
import { accounts, credentials, passwordTokens, refreshTokens, sessions, signInAttempts } from "./schema";

// The portal's own copies of Identity's access rows: credentials, sessions, links and counters.

export const credentialRepository: CredentialRepository<UnitOfWork> = {
  async insert(uow, accountId) {
    const row = tenantValues(credentials, uow.context, { accountId });
    await uow.tx.execute(
      sql`INSERT INTO ${credentials} (company_id, account_id, password_hash) VALUES (${row.companyId}, ${row.accountId}, NULL)`,
    );
  },

  async clear(uow, accountId) {
    await uow.tx
      .update(credentials)
      .set({ passwordHash: null, changedAt: sql`clock_timestamp()` })
      .where(tenantWhere(credentials, uow.context, eq(credentials.accountId, accountId)));
  },

  async read(uow, accountId) {
    const [row] = await uow.tx
      .select({ passwordHash: credentials.passwordHash })
      .from(credentials)
      .where(tenantWhere(credentials, uow.context, eq(credentials.accountId, accountId)));
    return row?.passwordHash ?? null;
  },

  async save(uow, accountId, passwordHash) {
    await uow.tx
      .update(credentials)
      .set({ passwordHash, changedAt: sql`clock_timestamp()` })
      .where(tenantWhere(credentials, uow.context, eq(credentials.accountId, accountId)));
  },
};

/** Ends the company's live sessions that match, locking them first in `session_id` order. */
async function revoke(uow: UnitOfWork, matching: SQL, reason: RevocationReason, now: Date): Promise<number> {
  const live = tenantWhere(sessions, uow.context, isNull(sessions.revokedAt), gt(sessions.absoluteExpiresAt, now), matching);
  await uow.tx
    .select({ sessionId: sessions.sessionId })
    .from(sessions)
    .where(live)
    .orderBy(asc(sessions.sessionId))
    .for("no key update");
  const rows = await uow.tx
    .update(sessions)
    .set({ revokedAt: at(now), revokedReason: reason })
    .where(live)
    .returning({ sessionId: sessions.sessionId });
  return rows.length;
}

export const sessionRepository: SessionRepository<UnitOfWork> = {
  revokeAll: (uow, accountId, reason, now) => revoke(uow, eq(sessions.accountId, accountId), reason, now),
  revokeStale: (uow, lifecycleVersion, reason, now) =>
    revoke(uow, lt(sessions.lifecycleVersion, lifecycleVersion), reason, now),

  async insert(uow, session) {
    const row = tenantValues(sessions, uow.context, session);
    const result = await uow.tx.execute(
      sql`INSERT INTO ${sessions} (session_id, company_id, account_id, absolute_expires_at, lifecycle_version,
            client_switch_offs)
          VALUES (DEFAULT, ${row.companyId}, ${row.accountId}, ${at(row.absoluteExpiresAt)}, ${row.lifecycleVersion},
            ${row.clientSwitchOffs})
          RETURNING session_id`,
    );
    return (result.rows[0] as { session_id: string }).session_id;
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
        accountId: sessions.accountId,
        expiresAt: refreshTokens.expiresAt,
        rotatedAt: refreshTokens.rotatedAt,
        sessionRevokedAt: sessions.revokedAt,
        sessionExpiresAt: sessions.absoluteExpiresAt,
        lifecycleVersion: sessions.lifecycleVersion,
        clientSwitchOffs: sessions.clientSwitchOffs,
      })
      .from(refreshTokens)
      .innerJoin(sessions, and(eq(sessions.sessionId, refreshTokens.sessionId), tenantWhere(sessions, uow.context)))
      .where(tenantWhere(refreshTokens, uow.context, eq(refreshTokens.tokenHash, tokenHash)));
    return row ?? null;
  },

  async lock(uow, sessionId) {
    await uow.tx
      .select({ sessionId: sessions.sessionId })
      .from(sessions)
      .where(tenantWhere(sessions, uow.context, eq(sessions.sessionId, sessionId)))
      .for("no key update");
  },

  async rotate(uow, tokenId, now) {
    const rows = await uow.tx
      .update(refreshTokens)
      .set({ rotatedAt: at(now) })
      .where(
        tenantWhere(refreshTokens, uow.context, eq(refreshTokens.tokenId, tokenId), isNull(refreshTokens.rotatedAt)),
      )
      .returning({ tokenId: refreshTokens.tokenId });
    return rows.length === 1;
  },

  async revoke(uow, sessionId, reason, now) {
    const rows = await uow.tx
      .update(sessions)
      .set({ revokedAt: at(now), revokedReason: reason })
      .where(tenantWhere(sessions, uow.context, eq(sessions.sessionId, sessionId), isNull(sessions.revokedAt)))
      .returning({ sessionId: sessions.sessionId });
    return rows.length === 1;
  },

  listLive: (uow, accountId, now) =>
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
      .where(
        tenantWhere(
          sessions,
          uow.context,
          eq(sessions.accountId, accountId),
          isNull(sessions.revokedAt),
          gt(sessions.absoluteExpiresAt, now),
        ),
      ),

  async readAuthority(uow, accountId, sessionId) {
    const [row] = await uow.tx
      .select({
        clientId: accounts.clientId,
        status: accounts.status,
        lifecycleVersion: sessions.lifecycleVersion,
        clientSwitchOffs: sessions.clientSwitchOffs,
        open: sql<boolean>`coalesce(${sessions.revokedAt} IS NULL
          AND ${sessions.absoluteExpiresAt} > statement_timestamp(), false)`,
      })
      .from(accounts)
      .leftJoin(
        sessions,
        and(
          eq(sessions.accountId, accounts.accountId),
          eq(sessions.sessionId, sessionId),
          tenantWhere(sessions, uow.context),
        ),
      )
      .where(tenantWhere(accounts, uow.context, eq(accounts.accountId, accountId)));
    if (row === undefined) return null;
    const { clientId, lifecycleVersion, clientSwitchOffs, open } = row;
    return {
      clientId,
      status: row.status as AccountStatus,
      session:
        lifecycleVersion === null || clientSwitchOffs === null ? null : { open, lifecycleVersion, clientSwitchOffs },
    };
  },
};

export const linkRepository: LinkRepository<UnitOfWork> = {
  // An advisory lock: the worker may lock no account row.
  async hold(uow, accountId) {
    await uow.tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`portal.links:${accountId}`}, 0))`);
  },

  async supersedeAll(uow, accountId, now) {
    const open = tenantWhere(
      passwordTokens,
      uow.context,
      eq(passwordTokens.accountId, accountId),
      isNull(passwordTokens.usedAt),
      isNull(passwordTokens.supersededAt),
    );
    await uow.tx
      .select({ tokenId: passwordTokens.tokenId })
      .from(passwordTokens)
      .where(open)
      .orderBy(asc(passwordTokens.tokenId))
      .for("no key update");
    await uow.tx.update(passwordTokens).set({ supersededAt: at(now) }).where(open);
  },

  async insert(uow, { accountId, purpose, tokenHash, addressHash, lifetimeMs }) {
    const row = tenantValues(passwordTokens, uow.context, {} as never);
    await uow.tx.execute(
      sql`INSERT INTO ${passwordTokens} (company_id, account_id, purpose, token_hash, address_hash, expires_at)
          VALUES (${row.companyId}, ${accountId}, ${purpose}, ${tokenHash}, ${addressHash},
            now() + ${milliseconds(lifetimeMs)})`,
    );
  },

  async find(uow, tokenHash) {
    const [row] = await uow.tx
      .select({
        tokenId: passwordTokens.tokenId,
        accountId: passwordTokens.accountId,
        purpose: passwordTokens.purpose,
        addressHash: passwordTokens.addressHash,
        expiresAt: passwordTokens.expiresAt,
        usedAt: passwordTokens.usedAt,
        supersededAt: passwordTokens.supersededAt,
      })
      .from(passwordTokens)
      .where(tenantWhere(passwordTokens, uow.context, eq(passwordTokens.tokenHash, tokenHash)));
    return row === undefined ? null : { ...row, purpose: row.purpose as LinkPurpose };
  },

  async markUsed(uow, tokenId, now) {
    const rows = await uow.tx
      .update(passwordTokens)
      .set({ usedAt: at(now) })
      .where(
        tenantWhere(
          passwordTokens,
          uow.context,
          eq(passwordTokens.tokenId, tokenId),
          isNull(passwordTokens.usedAt),
          isNull(passwordTokens.supersededAt),
        ),
      )
      .returning({ tokenId: passwordTokens.tokenId });
    return rows.length === 1;
  },
};

// sign_in_attempts has no company (§3.1), so these statements are the module's ones without tenantWhere.
const theCounter = (addressHash: Buffer, purpose: LinkPurpose | "sign_in") =>
  sql`${signInAttempts.addressHash} = ${addressHash} AND ${signInAttempts.purpose} = ${purpose}`;

export const linkCounterRepository: LinkCounterRepository<DbTransaction> = {
  async lock(tx, addressHash, purpose) {
    await tx.execute(
      sql`INSERT INTO ${signInAttempts} (address_hash, purpose, failure_count, window_started_at)
          VALUES (${addressHash}, ${purpose}, 0, clock_timestamp()) ON CONFLICT (address_hash, purpose) DO NOTHING`,
    );
    const [row] = await tx
      .select({
        count: signInAttempts.failureCount,
        windowStartedAt: signInAttempts.windowStartedAt,
        blockedUntil: signInAttempts.blockedUntil,
      })
      .from(signInAttempts)
      .where(theCounter(addressHash, purpose))
      .for("no key update");
    return row;
  },

  async save(tx, addressHash, purpose, counter) {
    await tx
      .update(signInAttempts)
      .set({
        failureCount: counter.count,
        windowStartedAt: at(counter.windowStartedAt),
        blockedUntil: atOrNull(counter.blockedUntil),
      })
      .where(theCounter(addressHash, purpose));
  },

  async readNow(tx) {
    const result = await tx.execute(sql`SELECT clock_timestamp()::text AS now`);
    return new Date((result.rows[0] as { now: string }).now);
  },
};

export const signInCounterRepository: SignInCounterRepository<DbTransaction> = {
  // Identity's statement (`attempt-repository.ts`): one upsert, which returns no row while a block
  // runs. A block ahead by more than twice its length means the clock went back.
  async count(tx, addressHash, { limit, windowMs, blockMs }) {
    const now = sql`statement_timestamp()`;
    const restart = sql`(a.blocked_until IS NOT NULL OR ${now} - a.window_started_at >= ${milliseconds(windowMs)}
      OR a.window_started_at - ${now} >= ${milliseconds(windowMs)})`;
    const next = sql`(CASE WHEN ${restart} THEN 1 ELSE a.failure_count + 1 END)`;
    const result = await tx.execute(
      sql`INSERT INTO ${signInAttempts} AS a (address_hash, purpose, failure_count, window_started_at)
          VALUES (${addressHash}, 'sign_in', 1, statement_timestamp())
          ON CONFLICT (address_hash, purpose) DO UPDATE SET failure_count = ${next},
            window_started_at = (CASE WHEN ${restart} THEN ${now} ELSE a.window_started_at END),
            blocked_until = (CASE WHEN ${next} >= ${limit} THEN ${now} + ${milliseconds(blockMs)} END)
          WHERE a.blocked_until IS NULL OR a.blocked_until <= ${now}
            OR a.blocked_until > ${now} + ${milliseconds(2 * blockMs)}
          RETURNING failure_count AS count, window_started_at::text AS window`,
    );
    const row = result.rows[0] as { count: number; window: string } | undefined;
    return row === undefined
      ? { allowed: false }
      : { allowed: true, window: row.window, newlyBlocked: row.count >= limit };
  },

  async takeBack(tx, addressHash, window, { limit }) {
    await tx
      .update(signInAttempts)
      .set({
        failureCount: sql`greatest(${signInAttempts.failureCount} - 1, 0)`,
        blockedUntil: sql`CASE WHEN ${signInAttempts.failureCount} - 1 < ${limit} THEN NULL ELSE ${signInAttempts.blockedUntil} END`,
      })
      .where(
        sql`${theCounter(addressHash, "sign_in")} AND ${signInAttempts.windowStartedAt} = ${window}::timestamptz`,
      );
  },

  async clear(tx, addressHash, now) {
    await tx
      .update(signInAttempts)
      .set({ failureCount: 0, blockedUntil: null, windowStartedAt: at(now) })
      .where(theCounter(addressHash, "sign_in"));
  },
};
