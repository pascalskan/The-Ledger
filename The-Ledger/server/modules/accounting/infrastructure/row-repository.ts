import { eq, gt, lt, ne, sql, type SQL } from "drizzle-orm";
import { tenantWhere, type UnitOfWork } from "../../../platform";
import type { LockedRow, RowRepository } from "../domain/change-store";
import type { Provider } from "../domain/providers";
import type { HeldState, LateOutcome, Outcome, SettledAs, SyncStatus } from "../domain/values";
import { syncAttempts, syncRecords } from "./schema";

/** The ids as one parameter, however many they are. */
const among = (column: SQL, ids: readonly string[]): SQL => sql`${column} = ANY(${sql.param(ids)}::uuid[])`;

export const rowRepository: RowRepository<UnitOfWork> = {
  async lockCandidates(uow, of, after, limit) {
    const which =
      of.kind === "new_default"
        ? [ne(syncRecords.provider, of.provider)]
        : [ne(syncRecords.status, "not_needed"), lt(syncRecords.approvedOn, of.sendFrom)];
    const rows = await uow.tx
      .select({
        syncId: syncRecords.syncId,
        provider: syncRecords.provider,
        status: syncRecords.status,
        failureCode: syncRecords.failureCode,
        needsCheck: syncRecords.needsCheck,
        excludedAt: syncRecords.excludedAt,
        attemptCount: syncRecords.attemptCount,
        attemptId: syncRecords.attemptId,
        sendRequestId: syncRecords.sendRequestId,
        nextAttemptAt: syncRecords.nextAttemptAt,
        heldState: syncRecords.heldState,
        heldAmount: syncRecords.heldAmount,
        heldEntryDate: syncRecords.heldEntryDate,
        heldCategory: syncRecords.heldCategory,
        currentVoided: syncRecords.currentVoided,
        currentAmount: syncRecords.currentAmount,
        currentEntryDate: syncRecords.currentEntryDate,
        currentCategory: syncRecords.currentCategory,
        approvedOn: syncRecords.approvedOn,
      })
      .from(syncRecords)
      .where(
        tenantWhere(
          syncRecords,
          uow.context,
          eq(syncRecords.heldState, "nothing"),
          ne(syncRecords.status, "syncing"),
          eq(syncRecords.needsCheck, false),
          after === null ? undefined : gt(syncRecords.syncId, after),
          ...which,
        ),
      )
      .orderBy(syncRecords.syncId)
      .limit(limit)
      .for("no key update");
    return rows.map(
      ({ excludedAt, nextAttemptAt, ...row }): LockedRow => ({
        ...row,
        provider: row.provider as Provider,
        status: row.status as SyncStatus,
        heldState: row.heldState as HeldState,
        excluded: excludedAt !== null,
        nextAttempt: nextAttemptAt !== null,
      }),
    );
  },

  async attemptsOf(uow, syncIds) {
    const rows = await uow.tx
      .select({
        syncId: syncAttempts.syncId,
        attemptId: syncAttempts.attemptId,
        outcome: syncAttempts.outcome,
        settledAs: syncAttempts.settledAs,
        lateOutcome: syncAttempts.lateOutcome,
      })
      .from(syncAttempts)
      .where(tenantWhere(syncAttempts, uow.context, among(sql`${syncAttempts.syncId}`, syncIds)));
    return rows.map((row) => ({
      ...row,
      outcome: row.outcome as Outcome | null,
      settledAs: row.settledAs as SettledAs | null,
      lateOutcome: row.lateOutcome as LateOutcome | null,
    }));
  },

  async patch(uow, syncIds, patch) {
    const { status, attemptCount, failureCode } = patch;
    await uow.tx
      .update(syncRecords)
      .set({
        ...(status === undefined ? {} : { status }),
        ...(attemptCount === undefined ? {} : { attemptCount }),
        ...(failureCode === undefined ? {} : { failureCode }),
        ...(patch.clearRequest ? { sendRequestId: null } : {}),
        ...(patch.queuedNow ? { queuedAt: sql`clock_timestamp()` } : {}),
        ...(patch.clearNextAttempt ? { nextAttemptAt: null } : {}),
        updatedAt: sql`clock_timestamp()`,
      })
      .where(tenantWhere(syncRecords, uow.context, among(sql`${syncRecords.syncId}`, syncIds)));
  },

  async moveTo(uow, syncIds, provider) {
    await uow.tx
      .update(syncRecords)
      .set({ provider, updatedAt: sql`clock_timestamp()` })
      .where(tenantWhere(syncRecords, uow.context, among(sql`${syncRecords.syncId}`, syncIds)));
  },
};
