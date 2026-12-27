import { eq, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { CredentialRepository } from "../domain/repositories";
import { DAY_MS } from "../domain/time";
import { at, attemptValues, counted, notBlocked, onlyRow, takenBack, timesWithin } from "./expressions";
import { credentials, signInChallenges } from "./schema";

// credentials: the password hash, the user's `reentry` count and the e-mail code records.
// The list caps are the limits of §4.15, each one less than the column holds, for the new entry.

const SENDS_KEPT = 9;
const FAILURES_KEPT = 29;
const REFUNDS_KEPT = 9;

const theRow = (uow: UnitOfWork, userId: string, ...conditions: Parameters<typeof tenantWhere>[2][]) =>
  tenantWhere(credentials, uow.context, eq(credentials.userId, userId), ...conditions);

async function change(uow: UnitOfWork, userId: string, values: Parameters<ReturnType<typeof uow.tx.update<typeof credentials>>["set"]>[0]) {
  await uow.tx.update(credentials).set(values).where(theRow(uow, userId));
}

export const credentialRepository: CredentialRepository<UnitOfWork> = {
  async savePassword(uow, userId, passwordHash, now) {
    const row = tenantValues(credentials, uow.context, { userId, passwordHash: passwordHash.reveal() });
    // The WHERE keeps another company's row: the conflict is on user_id alone.
    const result = await uow.tx.execute(
      sql`INSERT INTO ${credentials} (user_id, company_id, password_hash, password_set_at)
          VALUES (${row.userId}, ${row.companyId}, ${row.passwordHash}, ${at(now)})
          ON CONFLICT (user_id) DO UPDATE SET password_hash = excluded.password_hash,
            password_set_at = excluded.password_set_at
          WHERE ${tenantWhere(credentials, uow.context)} RETURNING user_id`,
    );
    onlyRow(result.rows);
  },

  clearPassword: (uow, userId) => change(uow, userId, { passwordHash: null, passwordSetAt: null }),

  async lockCredential(uow, userId) {
    const [row] = await uow.tx
      .select({
        sends: credentials.emailCodeSends,
        lastSendAt: credentials.emailCodeLastSendAt,
        failures: credentials.emailCodeFailures,
        refunds: credentials.emailCodeRefunds,
      })
      .from(credentials)
      .where(theRow(uow, userId))
      .for("no key update");
    return row ?? null;
  },

  async countReentry(uow, userId) {
    // Locked first, so that no one can lift a block between the refusal and the reading of it.
    await uow.tx.select({ userId: credentials.userId }).from(credentials).where(theRow(uow, userId)).for("no key update");
    const values = attemptValues(
      sql`${credentials.reentryCount}`,
      sql`${credentials.reentryWindowStartedAt}`,
      sql`${credentials.reentryBlockedUntil}`,
    );
    const [row] = await uow.tx
      .update(credentials)
      .set({
        reentryCount: values.count,
        reentryWindowStartedAt: values.windowStartedAt,
        reentryBlockedUntil: values.blockedUntil,
      })
      .where(theRow(uow, userId, notBlocked(sql`${credentials.reentryBlockedUntil}`)))
      .returning({ count: credentials.reentryCount, window: sql<string>`${credentials.reentryWindowStartedAt}::text` });
    return counted(row, async () => {
      const [blocked] = await uow.tx
        .select({ until: credentials.reentryBlockedUntil })
        .from(credentials)
        .where(theRow(uow, userId));
      return blocked?.until;
    });
  },

  async takeBackReentry(uow, userId, window) {
    const values = takenBack(credentials.reentryCount, credentials.reentryBlockedUntil);
    await uow.tx
      .update(credentials)
      .set({ reentryCount: values.count, reentryBlockedUntil: values.blockedUntil })
      .where(theRow(uow, userId, sql`${credentials.reentryWindowStartedAt} = ${window}::timestamptz`));
  },

  clearReentry: (uow, userId, now) =>
    change(uow, userId, { reentryCount: 0, reentryBlockedUntil: null, reentryWindowStartedAt: at(now) }),

  async recordEmailSend(uow, userId, now) {
    onlyRow(
      await uow.tx
        .update(credentials)
        .set({
          emailCodeSends: sql`${timesWithin(credentials.emailCodeSends, now, DAY_MS, SENDS_KEPT)} || now()`,
          emailCodeLastSendAt: sql`now()`,
        })
        .where(theRow(uow, userId))
        .returning({ userId: credentials.userId }),
    );
  },

  async refundEmailSend(uow, userId, challengeId, now) {
    // The time never passes through JavaScript, which would lose its microseconds.
    const sent = uow.tx
      .select({ createdAt: signInChallenges.createdAt })
      .from(signInChallenges)
      .where(tenantWhere(signInChallenges, uow.context, eq(signInChallenges.challengeId, challengeId)));
    await change(uow, userId, {
      emailCodeSends: sql`array_remove(${credentials.emailCodeSends}, ${sent})`,
      emailCodeRefunds: sql`${timesWithin(credentials.emailCodeRefunds, now, DAY_MS, REFUNDS_KEPT)} || now()`,
    });
  },

  async addEmailFailure(uow, userId, now) {
    onlyRow(
      await uow.tx
        .update(credentials)
        .set({
          emailCodeFailures: sql`${timesWithin(credentials.emailCodeFailures, now, 30 * DAY_MS, FAILURES_KEPT)} || ${at(now)}`,
        })
        .where(theRow(uow, userId))
        .returning({ userId: credentials.userId }),
    );
  },

  clearEmailRecords: (uow, userId) =>
    change(uow, userId, {
      emailCodeSends: sql`'{}'`,
      emailCodeLastSendAt: null,
      emailCodeFailures: sql`'{}'`,
      emailCodeRefunds: sql`'{}'`,
    }),
};
