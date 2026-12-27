import { and, asc, count, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { AuthenticatorRecord, ChallengeRecord, SealedValue } from "../domain/records";
import type { TwoFactorRepository } from "../domain/repositories";
import { RESEND_WINDOW_MS, challengeExpiry, type ChallengeMethod } from "../domain/second-factor";
import { DAY_MS } from "../domain/time";
import { at, atOrNull, companyOf, milliseconds, onlyRow, timesWithin } from "./expressions";
import { authenticators, credentials, recoveryCodes, signInChallenges } from "./schema";

// authenticators, recovery_codes and sign_in_challenges: ledger_app only.

const FAILURES_KEPT = 29;

const sealed = (keyId: string | null, nonce: Buffer | null, ciphertext: Buffer | null): SealedValue | null =>
  keyId === null || nonce === null || ciphertext === null ? null : { keyId, nonce, ciphertext };

const theAuthenticator = (uow: UnitOfWork, userId: string, ...conditions: Parameters<typeof tenantWhere>[2][]) =>
  tenantWhere(authenticators, uow.context, eq(authenticators.userId, userId), ...conditions);

async function selectAuthenticator(uow: UnitOfWork, userId: string, lock: boolean): Promise<AuthenticatorRecord | null> {
  const query = uow.tx.select().from(authenticators).where(theAuthenticator(uow, userId));
  const [row] = await (lock ? query.for("no key update") : query);
  if (row === undefined) return null;
  return {
    secret: sealed(row.keyId, row.secretNonce, row.secretBox),
    confirmedAt: row.confirmedAt,
    pending: sealed(row.pendingKeyId, row.pendingNonce, row.pendingBox),
    pendingCreatedAt: row.pendingCreatedAt,
    pendingFromRecovery: row.pendingFromRecovery,
    changesHeldUntil: row.changesHeldUntil,
    failures: row.recentFailures,
  };
}

async function changeAuthenticator(
  uow: UnitOfWork,
  userId: string,
  values: Parameters<ReturnType<typeof uow.tx.update<typeof authenticators>>["set"]>[0],
) {
  await uow.tx.update(authenticators).set(values).where(theAuthenticator(uow, userId));
}

const theUsersCodes = (uow: UnitOfWork, userId: string) =>
  tenantWhere(
    recoveryCodes,
    uow.context,
    eq(recoveryCodes.userId, userId),
    isNull(recoveryCodes.usedAt),
    isNull(recoveryCodes.revokedAt),
  );

const theChallenge = (uow: UnitOfWork, challengeId: string) =>
  tenantWhere(signInChallenges, uow.context, eq(signInChallenges.challengeId, challengeId));

const toChallenge = (row: typeof signInChallenges.$inferSelect): ChallengeRecord => ({
  challengeId: row.challengeId,
  userId: row.userId,
  method: row.method as ChallengeMethod,
  passwordSetAt: row.passwordSetAt,
  enrolledAt: row.enrolledAt,
  passwordCheckedAt: row.passwordCheckedAt,
  code: sealed(row.codeKeyId, row.codeNonce, row.codeBox),
  expiresAt: row.expiresAt,
  endedAt: row.endedAt,
});

export const twoFactorRepository: TwoFactorRepository<UnitOfWork> = {
  readAuthenticator: (uow, userId) => selectAuthenticator(uow, userId, false),
  lockAuthenticator: (uow, userId) => selectAuthenticator(uow, userId, true),

  async savePendingSecret(uow, userId, secret, fromRecovery, now) {
    const row = tenantValues(authenticators, uow.context, { userId });
    // The WHERE keeps another company's row: the conflict is on user_id alone.
    const result = await uow.tx.execute(
      sql`INSERT INTO ${authenticators} (user_id, company_id, pending_box, pending_nonce, pending_key_id,
            pending_created_at, pending_from_recovery)
          VALUES (${row.userId}, ${row.companyId}, ${secret.ciphertext}, ${secret.nonce}, ${secret.keyId},
            ${at(now)}, ${fromRecovery})
          ON CONFLICT (user_id) DO UPDATE SET pending_box = excluded.pending_box,
            pending_nonce = excluded.pending_nonce, pending_key_id = excluded.pending_key_id,
            pending_created_at = excluded.pending_created_at,
            pending_from_recovery = excluded.pending_from_recovery, updated_at = ${at(now)}
          WHERE ${tenantWhere(authenticators, uow.context)} RETURNING user_id`,
    );
    onlyRow(result.rows);
  },

  async confirmSecret(uow, userId, { step, holdUntil, now }) {
    onlyRow(
      await uow.tx
        .update(authenticators)
        .set({
          secretBox: sql`${authenticators.pendingBox}`,
          secretNonce: sql`${authenticators.pendingNonce}`,
          keyId: sql`${authenticators.pendingKeyId}`,
          confirmedAt: at(now),
          pendingBox: null,
          pendingNonce: null,
          pendingKeyId: null,
          pendingCreatedAt: null,
          pendingFromRecovery: null,
          lastUsedStep: step,
          // greatest() passes over a NULL.
          changesHeldUntil: sql`greatest(${authenticators.changesHeldUntil}, ${atOrNull(holdUntil)})`,
          updatedAt: at(now),
        })
        .where(theAuthenticator(uow, userId, isNotNull(authenticators.pendingBox)))
        .returning({ userId: authenticators.userId }),
    );
  },

  async acceptStep(uow, userId, step) {
    const rows = await uow.tx
      .update(authenticators)
      .set({ lastUsedStep: step, updatedAt: sql`clock_timestamp()` })
      .where(
        theAuthenticator(uow, userId, or(isNull(authenticators.lastUsedStep), sql`${authenticators.lastUsedStep} < ${step}`)),
      )
      .returning({ userId: authenticators.userId });
    return rows.length === 1;
  },

  resealSecret: (uow, userId, secret, now) =>
    changeAuthenticator(uow, userId, {
      secretBox: secret.ciphertext,
      secretNonce: secret.nonce,
      keyId: secret.keyId,
      updatedAt: at(now),
    }),

  async addCodeFailure(uow, userId, now) {
    onlyRow(
      await uow.tx
        .update(authenticators)
        .set({
          recentFailures: sql`${timesWithin(authenticators.recentFailures, now, 30 * DAY_MS, FAILURES_KEPT)} || ${at(now)}`,
          updatedAt: at(now),
        })
        .where(theAuthenticator(uow, userId))
        .returning({ userId: authenticators.userId }),
    );
  },

  clearAuthenticator: (uow, userId, now) =>
    changeAuthenticator(uow, userId, {
      secretBox: null,
      secretNonce: null,
      keyId: null,
      confirmedAt: null,
      pendingBox: null,
      pendingNonce: null,
      pendingKeyId: null,
      pendingCreatedAt: null,
      pendingFromRecovery: null,
      lastUsedStep: null,
      recentFailures: sql`'{}'`,
      updatedAt: at(now),
    }),

  async listKeyUses(uow) {
    const rows = await uow.tx
      .select({ userId: authenticators.userId, keyId: authenticators.keyId, pendingKeyId: authenticators.pendingKeyId })
      .from(authenticators)
      .where(tenantWhere(authenticators, uow.context))
      .orderBy(asc(authenticators.userId));
    return rows.flatMap(({ userId, keyId, pendingKeyId }) =>
      Array.from(new Set([keyId, pendingKeyId]))
        .filter((id): id is string => id !== null)
        .map((id) => ({ userId, keyId: id })),
    );
  },

  async insertRecoveryCodes(uow, userId, codeHashes) {
    const values = codeHashes.map((codeHash) => {
      const row = tenantValues(recoveryCodes, uow.context, { userId, codeHash });
      return sql`(${row.companyId}, ${row.userId}, ${row.codeHash})`;
    });
    await uow.tx.execute(
      sql`INSERT INTO ${recoveryCodes} (company_id, user_id, code_hash) VALUES ${sql.join(values, sql`, `)}`,
    );
  },

  async useRecoveryCode(uow, userId, codeHash, now) {
    const rows = await uow.tx
      .update(recoveryCodes)
      .set({ usedAt: at(now) })
      .where(and(theUsersCodes(uow, userId), eq(recoveryCodes.codeHash, codeHash)))
      .returning({ codeId: recoveryCodes.codeId });
    return rows.length === 1;
  },

  async revokeRecoveryCodes(uow, userId, now) {
    // Locked in id order before they are written (§5.4).
    await uow.tx
      .select({ codeId: recoveryCodes.codeId })
      .from(recoveryCodes)
      .where(theUsersCodes(uow, userId))
      .orderBy(asc(recoveryCodes.codeId))
      .for("no key update");
    await uow.tx.update(recoveryCodes).set({ revokedAt: at(now) }).where(theUsersCodes(uow, userId));
  },

  async countRecoveryCodes(uow, userId) {
    const [row] = await uow.tx.select({ left: count() }).from(recoveryCodes).where(theUsersCodes(uow, userId));
    return row.left;
  },

  async insertChallenge(uow, challenge) {
    const lifetime = challengeExpiry(challenge.method, new Date(0)).getTime();
    const { code } = challenge;
    // Copied in SQL: through JavaScript they would lose their microseconds.
    const passwordSetAt = uow.tx
      .select({ passwordSetAt: credentials.passwordSetAt })
      .from(credentials)
      .where(tenantWhere(credentials, uow.context, eq(credentials.userId, challenge.userId)));
    const confirmedAt = uow.tx
      .select({ confirmedAt: authenticators.confirmedAt })
      .from(authenticators)
      .where(theAuthenticator(uow, challenge.userId));
    const enrolledAt = challenge.method === "app" ? sql`${confirmedAt}` : sql`NULL`;
    await uow.tx.execute(
      sql`INSERT INTO ${signInChallenges} (challenge_id, company_id, user_id, token_hash, method, password_set_at,
            enrolled_at, password_checked_at, code_box, code_nonce, code_key_id, expires_at)
          VALUES (${challenge.challengeId}, ${companyOf(signInChallenges, uow)}, ${challenge.userId},
            ${challenge.tokenHash}, ${challenge.method}, ${passwordSetAt},
            ${enrolledAt}, ${at(challenge.passwordCheckedAt)}, ${code?.ciphertext ?? null},
            ${code?.nonce ?? null}, ${code?.keyId ?? null}, now() + ${milliseconds(lifetime)})`,
    );
  },

  async findChallenge(uow, tokenHash) {
    const [row] = await uow.tx
      .select()
      .from(signInChallenges)
      .where(tenantWhere(signInChallenges, uow.context, eq(signInChallenges.tokenHash, tokenHash)));
    return row === undefined ? null : toChallenge(row);
  },

  async lockChallenge(uow, challengeId) {
    const [row] = await uow.tx.select().from(signInChallenges).where(theChallenge(uow, challengeId)).for("no key update");
    return row === undefined ? null : toChallenge(row);
  },

  async endChallenge(uow, challengeId, now) {
    const rows = await uow.tx
      .update(signInChallenges)
      .set({ endedAt: at(now) })
      .where(and(theChallenge(uow, challengeId), isNull(signInChallenges.endedAt)))
      .returning({ challengeId: signInChallenges.challengeId });
    return rows.length === 1;
  },

  async endUserChallenges(uow, userId, now) {
    const couldStillBeUsed = tenantWhere(
      signInChallenges,
      uow.context,
      eq(signInChallenges.userId, userId),
      isNull(signInChallenges.endedAt),
      // No challenge expired longer ago than this can still be asked again. Without it the index
      // range holds every challenge the user was ever left with.
      sql`${signInChallenges.expiresAt} > ${at(now)} - ${milliseconds(RESEND_WINDOW_MS)}`,
      sql`(${signInChallenges.expiresAt} > ${at(now)} OR (${signInChallenges.method} = 'email'
        AND ${signInChallenges.passwordCheckedAt} > ${at(now)} - ${milliseconds(RESEND_WINDOW_MS)}))`,
    );
    await uow.tx
      .select({ challengeId: signInChallenges.challengeId })
      .from(signInChallenges)
      .where(couldStillBeUsed)
      .orderBy(asc(signInChallenges.challengeId))
      .for("no key update");
    const rows = await uow.tx
      .update(signInChallenges)
      .set({ endedAt: at(now) })
      .where(couldStillBeUsed)
      .returning({ challengeId: signInChallenges.challengeId });
    return rows.length;
  },

  async addRecoveryFailure(uow, challengeId) {
    const [row] = await uow.tx
      .update(signInChallenges)
      .set({ recoveryFailures: sql`${signInChallenges.recoveryFailures} + 1` })
      .where(theChallenge(uow, challengeId))
      .returning({ failures: signInChallenges.recoveryFailures });
    if (row === undefined) throw new Error("A challenge to count on was not found");
    return row.failures;
  },
};
