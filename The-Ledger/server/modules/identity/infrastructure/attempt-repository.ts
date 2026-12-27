import { and, eq, sql } from "drizzle-orm";
import type { DbTransaction } from "../../../platform";
import type { AttemptPurpose, AttemptRepository } from "../domain/repositories";
import { at, atOrNull, attemptValues, counted, notBlocked, takenBack } from "./expressions";
import { signInAttempts } from "./schema";

// sign_in_attempts. It has no company (§3.9), so these statements are the module's other ones
// without tenantWhere.

const ORDER: readonly AttemptPurpose[] = ["sign_in", "reset", "invitation", "two_factor"];

const theCounter = (addressHash: Buffer, purpose: AttemptPurpose) =>
  and(eq(signInAttempts.addressHash, addressHash), eq(signInAttempts.purpose, purpose));

export const attemptRepository: AttemptRepository<DbTransaction> = {
  async countSignIn(tx, addressHash) {
    const values = attemptValues(sql`a.failure_count`, sql`a.window_started_at`, sql`a.blocked_until`);
    const result = await tx.execute(
      sql`INSERT INTO ${signInAttempts} AS a (address_hash, purpose, failure_count, window_started_at)
          VALUES (${addressHash}, 'sign_in', 1, statement_timestamp())
          ON CONFLICT (address_hash, purpose) DO UPDATE SET failure_count = ${values.count},
            window_started_at = ${values.windowStartedAt}, blocked_until = ${values.blockedUntil}
          WHERE ${notBlocked(sql`a.blocked_until`)}
          RETURNING failure_count AS count, window_started_at::text AS window`,
    );
    return counted(result.rows[0] as { count: number; window: string } | undefined, async () => {
      const [row] = await tx
        .select({ until: signInAttempts.blockedUntil })
        .from(signInAttempts)
        .where(theCounter(addressHash, "sign_in"));
      return row?.until;
    });
  },

  async takeBackSignIn(tx, addressHash, window) {
    const values = takenBack(signInAttempts.failureCount, signInAttempts.blockedUntil);
    await tx
      .update(signInAttempts)
      .set({ failureCount: values.count, blockedUntil: values.blockedUntil })
      .where(
        and(theCounter(addressHash, "sign_in"), sql`${signInAttempts.windowStartedAt} = ${window}::timestamptz`),
      );
  },

  async clearCounters(tx, addressHash, purposes, now) {
    for (const purpose of ORDER.filter((candidate) => purposes.includes(candidate))) {
      await tx
        .update(signInAttempts)
        .set({ failureCount: 0, blockedUntil: null, windowStartedAt: at(now) })
        .where(theCounter(addressHash, purpose));
    }
  },

  async readNow(tx) {
    const result = await tx.execute(sql`SELECT clock_timestamp()::text AS now`);
    return new Date((result.rows[0] as { now: string }).now);
  },

  async lockLinkCounter(tx, addressHash, purpose) {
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

  async saveLinkCounter(tx, addressHash, purpose, counter) {
    await tx
      .update(signInAttempts)
      .set({
        failureCount: counter.count,
        windowStartedAt: at(counter.windowStartedAt),
        blockedUntil: atOrNull(counter.blockedUntil),
      })
      .where(theCounter(addressHash, purpose));
  },
};
