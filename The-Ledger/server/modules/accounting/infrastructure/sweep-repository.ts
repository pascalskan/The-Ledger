import { randomUUID } from "node:crypto";
import { eq, sql, type SQL } from "drizzle-orm";
import { tenantScope, tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import { isUnsettled } from "../domain/state-machine";
import type { Provider } from "../domain/providers";
import type { SweepRow } from "../domain/sweep";
import type { Feed, SweepRepository } from "../domain/sweep-store";
import type { HeldState, LateOutcome, Outcome, SettledAs, SyncStatus } from "../domain/values";
import { providers, settings, sweepState, syncAttempts, syncRecords } from "./schema";

/** How far behind its watermark a recent pass reads (§4.4). */
const OVERLAP = sql`interval '15 minutes'`;
const NIL = "00000000-0000-0000-0000-000000000000";

/** The row's version: any update gives it a new one. */
const VERSION = sql<string>`xmin::text`;
const unchanged = (token: string) => sql`${sweepState}.xmin::text = ${token}`;

const micros = (time: SQL) => sql<string>`to_char(${time} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const COLUMNS = {
  records: {
    watermark: sweepState.recordsRecentWatermark,
    cursorAt: sweepState.recordsRecentCursorAt,
    cursorId: sweepState.recordsRecentCursorId,
    keys: ["recordsRecentWatermark", "recordsRecentCursorAt", "recordsRecentCursorId"],
  },
  corrections: {
    watermark: sweepState.correctionsRecentWatermark,
    cursorAt: sweepState.correctionsRecentCursorAt,
    cursorId: sweepState.correctionsRecentCursorId,
    keys: ["correctionsRecentWatermark", "correctionsRecentCursorAt", "correctionsRecentCursorId"],
  },
} as const;

/** Where a recent pass reads from. */
const from = (feed: Feed) => {
  const { watermark, cursorAt, cursorId } = COLUMNS[feed];
  return {
    at: micros(sql`coalesce(${cursorAt}, ${watermark} - ${OVERLAP})`),
    id: sql<string>`coalesce(${cursorId}, ${NIL}::uuid)`,
  };
};

async function rowsWhere(uow: UnitOfWork, condition: SQL): Promise<SweepRow[]> {
  const found = await uow.tx
    .select({
      row: syncRecords,
      outcome: syncAttempts.outcome,
      settledAs: syncAttempts.settledAs,
      lateOutcome: syncAttempts.lateOutcome,
    })
    .from(syncRecords)
    .leftJoin(
      syncAttempts,
      sql`${syncAttempts.companyId} = ${syncRecords.companyId} AND ${syncAttempts.attemptId} = ${syncRecords.attemptId}`,
    )
    .where(tenantWhere(syncRecords, uow.context, condition));
  return found.map(({ row, outcome, settledAs, lateOutcome }) => ({
    syncId: row.syncId,
    recordId: row.recordId,
    jobId: row.jobId,
    provider: row.provider as Provider,
    status: row.status as SyncStatus,
    failureCode: row.failureCode,
    needsCheck: row.needsCheck,
    unsettled: isUnsettled({
      outcome: outcome as Outcome | null,
      settledAs: settledAs as SettledAs | null,
      lateOutcome: lateOutcome as LateOutcome | null,
    }),
    // A row names its latest attempt for good once it has had one.
    neverAttempted: row.attemptId === null,
    excluded: row.excludedAt !== null,
    attemptCount: row.attemptCount,
    held: {
      state: row.heldState as HeldState,
      amount: row.heldAmount,
      entryDate: row.heldEntryDate,
      category: row.heldCategory,
    },
    stored: {
      voided: row.currentVoided,
      amount: row.currentAmount,
      entryDate: row.currentEntryDate,
      category: row.currentCategory,
      sequence: row.currentSequence,
      correctionId: row.currentCorrectionId,
    },
    approvedOn: row.approvedOn,
    sendRequestId: row.sendRequestId,
    nextAttempt: row.nextAttemptAt !== null,
    correctionRequiredFor: row.correctionRequiredFor,
  }));
}

const current = (values: SweepRow["stored"]) => ({
  currentSequence: values.sequence,
  currentCorrectionId: values.correctionId,
  currentAmount: values.amount,
  currentVoided: values.voided,
  currentEntryDate: values.entryDate,
  currentCategory: values.category,
});

const oneRow = (uow: UnitOfWork, syncId: string) => tenantWhere(syncRecords, uow.context, eq(syncRecords.syncId, syncId));

export const sweepRepository: SweepRepository<UnitOfWork> = {
  async lockProvidersShared(uow) {
    const key = `accounting.provider:${uow.context.companyId}`;
    await uow.tx.execute(sql`SELECT pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))`);
  },

  async settings(uow) {
    const [row] = await uow.tx
      .select({ defaultProvider: providers.provider, sendFrom: settings.sendFrom })
      .from(settings)
      .leftJoin(
        providers,
        sql`${providers.companyId} = ${settings.companyId} AND ${providers.provider} = ${settings.defaultProvider} AND ${providers.enabled}`,
      )
      .where(tenantScope(settings, uow.context));
    return { defaultProvider: (row?.defaultProvider ?? null) as Provider | null, sendFrom: row?.sendFrom ?? null };
  },

  async state(uow, sendFrom) {
    const start = `${sendFrom}T00:00:00Z`;
    await uow.tx
      .insert(sweepState)
      .values(
        tenantValues(sweepState, uow.context, {
          recordsRecentWatermark: start,
          correctionsRecentWatermark: start,
        }),
      )
      .onConflictDoNothing();
    const records = from("records");
    const corrections = from("corrections");
    const [row] = await uow.tx
      .select({
        recordsAt: records.at,
        recordsId: records.id,
        correctionsAt: corrections.at,
        correctionsId: corrections.id,
        token: VERSION,
        fullAt: micros(sql`${sweepState.recordsFullCursorAt}`),
        fullId: sweepState.recordsFullCursorId,
      })
      .from(sweepState)
      .where(tenantScope(sweepState, uow.context));
    if (row === undefined) throw new Error("The sweep's state is missing after it was made");
    return {
      recent: {
        records: { approvedAt: row.recordsAt, id: row.recordsId },
        corrections: { approvedAt: row.correctionsAt, id: row.correctionsId },
      },
      token: row.token,
      full: row.fullId === null ? null : { approvedAt: row.fullAt, id: row.fullId },
    };
  },

  async saveRecent(uow, feed, token, cursor, reached) {
    const { watermark: column, keys } = COLUMNS[feed];
    const [watermarkKey, atKey, idKey] = keys;
    const saved = await uow.tx
      .update(sweepState)
      .set({
        [atKey]: cursor?.approvedAt ?? null,
        [idKey]: cursor?.id ?? null,
        ...(cursor === null && reached !== null
          ? { [watermarkKey]: sql`greatest(${column}, ${reached}::timestamptz)` }
          : {}),
      })
      .where(tenantWhere(sweepState, uow.context, unchanged(token)))
      .returning({ token: VERSION });
    return saved[0]?.token ?? null;
  },

  async saveFull(uow, token, cursor) {
    const saved = await uow.tx
      .update(sweepState)
      .set({ recordsFullCursorAt: cursor?.approvedAt ?? null, recordsFullCursorId: cursor?.id ?? null })
      .where(tenantWhere(sweepState, uow.context, unchanged(token)))
      .returning({ token: VERSION });
    return saved[0]?.token ?? null;
  },

  async rowsOf(uow, recordIds) {
    return rowsWhere(uow, sql`${syncRecords.recordId} = ANY(${sql.param(recordIds)}::uuid[])`);
  },

  async lockRow(uow, recordId) {
    const one = tenantWhere(syncRecords, uow.context, eq(syncRecords.recordId, recordId));
    const locked = await uow.tx.select({ syncId: syncRecords.syncId }).from(syncRecords).where(one).for("no key update");
    if (locked.length === 0) return null;
    const [row] = await rowsWhere(uow, sql`${syncRecords.recordId} = ${recordId}::uuid`);
    return row ?? null;
  },

  async insert(uow, row) {
    const made = await uow.tx
      .insert(syncRecords)
      .values(
        tenantValues(syncRecords, uow.context, {
          syncId: randomUUID(),
          recordId: row.recordId,
          jobId: row.jobId,
          approvedOn: row.approvedOn,
          reference: `ledger:${row.recordId}`,
          provider: row.provider,
          currency: row.currency,
          ...current(row.values),
        }),
      )
      .onConflictDoNothing({ target: [syncRecords.companyId, syncRecords.recordId] })
      .returning({ syncId: syncRecords.syncId });
    return made[0]?.syncId ?? null;
  },

  async update(uow, syncId, patch) {
    const { values, status, attemptCount, failureCode, correctionRequiredFor } = patch;
    await uow.tx
      .update(syncRecords)
      .set({
        ...(values === undefined ? {} : current(values)),
        ...(status === undefined ? {} : { status }),
        ...(attemptCount === undefined ? {} : { attemptCount }),
        ...(failureCode === undefined ? {} : { failureCode }),
        ...(correctionRequiredFor === undefined ? {} : { correctionRequiredFor }),
        ...(patch.clearRequest ? { sendRequestId: null } : {}),
        ...(patch.queuedNow ? { queuedAt: sql`clock_timestamp()` } : {}),
        ...(patch.clearNextAttempt ? { nextAttemptAt: null } : {}),
        updatedAt: sql`clock_timestamp()`,
      })
      .where(oneRow(uow, syncId));
  },

  async moveTo(uow, syncId, provider) {
    await uow.tx.update(syncRecords).set({ provider, updatedAt: sql`clock_timestamp()` }).where(oneRow(uow, syncId));
  },
};
