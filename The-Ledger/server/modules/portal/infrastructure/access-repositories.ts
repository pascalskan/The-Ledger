import { asc, eq, gt, isNull, lt, sql, type SQL } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { LinkPurpose, RevocationReason } from "../domain/account";
import type {
  CredentialRepository,
  LinkCounterRepository,
  LinkRepository,
  SessionRepository,
} from "../domain/repositories";
import { at, atOrNull, milliseconds } from "./expressions";
import { credentials, passwordTokens, sessions, signInAttempts } from "./schema";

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
};

export const linkRepository: LinkRepository<UnitOfWork> = {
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
};

// sign_in_attempts has no company (§3.1), so these statements are the module's ones without tenantWhere.
const theCounter = (addressHash: Buffer, purpose: LinkPurpose) =>
  sql`${signInAttempts.addressHash} = ${addressHash} AND ${signInAttempts.purpose} = ${purpose}`;

export const linkCounterRepository: LinkCounterRepository<UnitOfWork> = {
  async lock(uow, addressHash, purpose) {
    await uow.tx.execute(
      sql`INSERT INTO ${signInAttempts} (address_hash, purpose, failure_count, window_started_at)
          VALUES (${addressHash}, ${purpose}, 0, clock_timestamp()) ON CONFLICT (address_hash, purpose) DO NOTHING`,
    );
    const [row] = await uow.tx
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

  async save(uow, addressHash, purpose, counter) {
    await uow.tx
      .update(signInAttempts)
      .set({
        failureCount: counter.count,
        windowStartedAt: at(counter.windowStartedAt),
        blockedUntil: atOrNull(counter.blockedUntil),
      })
      .where(theCounter(addressHash, purpose));
  },
};
