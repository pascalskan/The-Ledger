import { and, desc, eq, lt, sql, type SQL } from "drizzle-orm";
import { tenantScope, tenantWhere, type UnitOfWork } from "../../../platform";
import type { Provider } from "../domain/providers";
import { isUnsettled } from "../domain/state-machine";
import { ROW_STATUSES, type RecordRepository, type RecordRow, type RowStatus } from "../domain/record-store";
import type {
  ConfirmedHow,
  HeldState,
  LateOutcome,
  Operation,
  Outcome,
  SettledAs,
  SyncStatus,
} from "../domain/values";
import { providers, syncAttempts, syncRecords } from "./schema";

const micros = (time: SQL) => sql<string | null>`to_char(${time} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** `displayStatus` of the domain, for filtering and counting; a test holds the two together. */
export const STATUS = sql<RowStatus>`CASE
  WHEN ${syncRecords.needsCheck} THEN 'needs_attention'
  WHEN ${syncRecords.excludedAt} IS NOT NULL AND ${syncRecords.status} <> 'syncing' THEN 'do_not_send'
  WHEN ${syncRecords.status} = 'pending' THEN 'waiting'
  WHEN ${syncRecords.status} = 'syncing' THEN 'sending'
  WHEN ${syncRecords.status} = 'synced' AND ${syncRecords.confirmedHow} = 'provider' THEN 'sent'
  WHEN ${syncRecords.status} = 'synced' THEN 'recorded_by_hand'
  WHEN ${syncRecords.status} = 'failed' THEN 'retry_required'
  ELSE ${syncRecords.status} END`;

/** `correctionRequired` of the domain: something is held, and it differs. */
export const CORRECTION = sql<boolean>`(${syncRecords.heldState} <> 'nothing' AND CASE
  WHEN ${syncRecords.currentVoided} THEN ${syncRecords.heldState} = 'present'
  ELSE ${syncRecords.heldState} <> 'present' OR ${syncRecords.heldAmount} <> ${syncRecords.currentAmount}
    OR ${syncRecords.heldEntryDate} <> ${syncRecords.currentEntryDate}
    OR ${syncRecords.heldCategory} <> ${syncRecords.currentCategory} END)`;

async function rowsWhere(uow: UnitOfWork, condition: SQL | undefined, limit: number): Promise<RecordRow[]> {
  const found = await uow.tx
    .select({
      row: syncRecords,
      createdAt: micros(sql`${syncRecords.createdAt}`),
      nextAttemptAt: micros(sql`${syncRecords.nextAttemptAt}`),
      confirmedAt: micros(sql`${syncRecords.confirmedAt}`),
      correctionRequired: CORRECTION,
      outcome: syncAttempts.outcome,
      settledAs: syncAttempts.settledAs,
      lateOutcome: syncAttempts.lateOutcome,
    })
    .from(syncRecords)
    .leftJoin(
      syncAttempts,
      sql`${syncAttempts.companyId} = ${syncRecords.companyId} AND ${syncAttempts.attemptId} = ${syncRecords.attemptId}`,
    )
    .where(tenantWhere(syncRecords, uow.context, condition))
    .orderBy(desc(syncRecords.createdAt), desc(syncRecords.syncId))
    .limit(limit);
  return found.map(({ row, createdAt, nextAttemptAt, confirmedAt, correctionRequired, ...attempt }) => ({
    syncId: row.syncId,
    createdAt: createdAt!,
    recordId: row.recordId,
    jobId: row.jobId,
    provider: row.provider as Provider,
    status: row.status as SyncStatus,
    needsCheck: row.needsCheck,
    excluded: row.excludedAt !== null,
    correctionRequired,
    unsettledAttemptId: isUnsettled({
      outcome: attempt.outcome as Outcome | null,
      settledAs: attempt.settledAs as SettledAs | null,
      lateOutcome: attempt.lateOutcome as LateOutcome | null,
    })
      ? row.attemptId
      : null,
    checkAttemptId: row.checkAttemptId,
    failureCode: row.failureCode,
    attemptCount: row.attemptCount,
    nextAttemptAt,
    excludedReason: row.excludeReason,
    answerNote: row.answerNote,
    current: {
      amount: row.currentAmount,
      currency: row.currency,
      entryDate: row.currentEntryDate,
      category: row.currentCategory,
      voided: row.currentVoided,
      sequence: row.currentSequence,
    },
    held: {
      state: row.heldState as HeldState,
      amount: row.heldAmount,
      entryDate: row.heldEntryDate,
      category: row.heldCategory,
      externalId: row.externalId,
      confirmedAt,
      how: row.confirmedHow as ConfirmedHow | null,
    },
  }));
}

export const recordRepository: RecordRepository<UnitOfWork> = {
  async list(uow, filter, after, limit) {
    const { status, provider, jobId, correctionRequired } = filter;
    return rowsWhere(
      uow,
      and(
        status === undefined ? undefined : sql`${STATUS} = ${status}`,
        provider === undefined ? undefined : eq(syncRecords.provider, provider),
        jobId === undefined ? undefined : eq(syncRecords.jobId, jobId),
        correctionRequired === undefined ? undefined : sql`${CORRECTION} = ${correctionRequired}`,
        after === null
          ? undefined
          : sql`(${syncRecords.createdAt}, ${syncRecords.syncId}) < (${after.createdAt}::timestamptz, ${after.syncId}::uuid)`,
      ),
      limit,
    );
  },

  async one(uow, recordId) {
    const [row] = await rowsWhere(uow, eq(syncRecords.recordId, recordId), 1);
    return row ?? null;
  },

  async attempts(uow, syncId, before, limit) {
    const found = await uow.tx
      .select({ row: syncAttempts, createdAt: micros(sql`${syncAttempts.createdAt}`) })
      .from(syncAttempts)
      .where(
        tenantWhere(
          syncAttempts,
          uow.context,
          eq(syncAttempts.syncId, syncId),
          before === null ? undefined : lt(syncAttempts.attemptNo, before),
        ),
      )
      .orderBy(desc(syncAttempts.attemptNo))
      .limit(limit);
    return found.map(({ row, createdAt }) => ({
      attemptId: row.attemptId,
      attemptNo: row.attemptNo,
      operation: row.operation as Operation,
      amount: row.amount,
      sequence: row.sequence,
      requestedBy: row.requestedBy,
      createdAt: createdAt!,
      outcome: row.outcome as Outcome | null,
      errorCode: row.errorCode,
      externalId: row.externalId ?? row.lateExternalId,
      lateOutcome: row.lateOutcome as LateOutcome | null,
      settledAs: row.settledAs as SettledAs | null,
      simulated: row.simulated,
    }));
  },

  async summary(uow) {
    const found = await uow.tx
      .select({
        status: STATUS,
        total: sql<number>`count(*)::int`,
        corrections: sql<number>`count(*) FILTER (WHERE ${CORRECTION})::int`,
        simulated: sql<number>`count(*) FILTER (WHERE ${syncRecords.provider} = 'simulated')::int`,
      })
      .from(syncRecords)
      .where(tenantScope(syncRecords, uow.context))
      .groupBy(sql`1`);
    const counts = Object.fromEntries(ROW_STATUSES.map((status) => [status, 0])) as Record<RowStatus, number>;
    let correctionRequired = 0;
    let simulated = 0;
    for (const row of found) {
      counts[row.status] = row.total;
      correctionRequired += row.corrections;
      simulated += row.simulated;
    }
    return { counts, correctionRequired, simulated };
  },

  async enabledProviders(uow) {
    const found = await uow.tx
      .select({ provider: providers.provider })
      .from(providers)
      .where(tenantWhere(providers, uow.context, eq(providers.enabled, true)));
    return found.map((row) => row.provider as Provider);
  },
};
