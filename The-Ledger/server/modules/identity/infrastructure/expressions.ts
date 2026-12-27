import { sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { tenantValues, type TenantTable, type UnitOfWork } from "../../../platform";
import { ATTEMPT_BLOCK_MS, ATTEMPT_LIMIT, ATTEMPT_WINDOW_MS } from "../domain/attempt-throttle";
import type { Counted } from "../domain/repositories";

// SQL shared by the repositories.

export const at = (time: Date): SQL => sql`${time.toISOString()}::timestamptz`;
export const atOrNull = (time: Date | null): SQL => (time === null ? sql`NULL` : at(time));
export const milliseconds = (ms: number): SQL => sql`${ms}::bigint * interval '1 millisecond'`;

/**
 * The one trimming of a list of times: those within `windowMs` of `now` (as `isWithin`), the newest `keep`
 * of them, oldest first.
 */
export function timesWithin(column: AnyPgColumn, now: Date, windowMs: number, keep: number): SQL {
  return sql`ARRAY(SELECT kept FROM (SELECT t AS kept FROM unnest(${column}) AS t
    WHERE t > ${at(now)} - ${milliseconds(windowMs)} AND t < ${at(now)} + ${milliseconds(windowMs)} ORDER BY t DESC LIMIT ${keep}) AS newest ORDER BY kept)`;
}

/**
 * The throttle of §4.5 as the values of one UPDATE, for the address's sign-in count and the user's
 * `reentry` count. The caller's WHERE refuses a row whose block is still running, so a block left
 * here is one that has ended. `statement_timestamp()` is one reading for the whole statement.
 */
export function attemptValues(count: SQL, windowStartedAt: SQL, blockedUntil: SQL) {
  const now = sql`statement_timestamp()`;
  const restart = sql`(${blockedUntil} IS NOT NULL OR ${now} - ${windowStartedAt} >= ${milliseconds(ATTEMPT_WINDOW_MS)}
    OR ${windowStartedAt} - ${now} >= ${milliseconds(ATTEMPT_WINDOW_MS)})`;
  const next = sql`(CASE WHEN ${restart} THEN 1 ELSE ${count} + 1 END)`;
  return {
    count: next,
    windowStartedAt: sql`(CASE WHEN ${restart} THEN ${now} ELSE ${windowStartedAt} END)`,
    blockedUntil: sql`(CASE WHEN ${next} >= ${ATTEMPT_LIMIT} THEN ${now} + ${milliseconds(ATTEMPT_BLOCK_MS)} END)`,
  };
}

/**
 * No block, one that has ended, or one more than twice a block ahead (the clock went back). As
 * `countAttempt`: twice, so that a statement that started a moment before the blocking one is refused.
 */
export const notBlocked = (blockedUntil: SQL): SQL =>
  sql`(${blockedUntil} IS NULL OR ${blockedUntil} <= statement_timestamp()
    OR ${blockedUntil} > statement_timestamp() + ${milliseconds(2 * ATTEMPT_BLOCK_MS)})`;

/** A success takes one from the count, and unblocks below the limit. */
export const takenBack = (count: AnyPgColumn, blockedUntil: AnyPgColumn) => ({
  count: sql`greatest(${count} - 1, 0)`,
  blockedUntil: sql`CASE WHEN ${count} - 1 < ${ATTEMPT_LIMIT} THEN NULL ELSE ${blockedUntil} END`,
});

/** The answer of a counting statement, which returns no row when the block is running. */
export async function counted(
  row: { count: number; window: string } | undefined,
  blockedUntil: () => Promise<Date | null | undefined>,
): Promise<Counted> {
  if (row !== undefined) return { allowed: true, window: row.window, newlyBlocked: row.count >= ATTEMPT_LIMIT };
  const until = await blockedUntil();
  if (!until) throw new Error("Nothing was counted and there is no block");
  return { allowed: false, blockedUntil: until };
}

/** The unit's company, for an insert whose other values the database works out. */
export const companyOf = <T extends TenantTable>(table: T, uow: UnitOfWork) =>
  tenantValues(table, uow.context, {} as never).companyId;

/** An update that changes anything but one row is a fault, never a quiet success. */
export function onlyRow(rows: readonly unknown[]): void {
  if (rows.length !== 1) throw new Error(`Expected to write one identity row, wrote ${rows.length}`);
}
