import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { tenantScope, tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { CommandAttempt, CommandRepository, CommandRow, SendRequest } from "../domain/command-store";
import type { HeldRecord } from "../domain/held";
import type { Provider } from "../domain/providers";
import type {
  ConfirmedHow,
  HeldState,
  LateOutcome,
  Operation,
  Outcome,
  RequestScope,
  SettledAs,
  SyncStatus,
} from "../domain/values";
import { sendRequests, syncAttempts, syncRecords } from "./schema";

const micros = (time: SQL) => sql<string | null>`to_char(${time} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const NOW = sql`clock_timestamp()`;

/** A key of `prior`, as text: money and times keep every digit. */
const prior = (key: string) => sql<string | null>`${syncAttempts.prior} ->> ${key}`;

const REQUEST = {
  requestId: sendRequests.requestId,
  provider: sendRequests.provider,
  requestedBy: sendRequests.requestedBy,
  scope: sendRequests.scope,
  recordCount: sendRequests.recordCount,
  createdAt: micros(sql`${sendRequests.createdAt}`),
  endedAt: micros(sql`${sendRequests.endedAt}`),
  endedHow: sendRequests.endedHow,
};

const requestOf = (row: {
  requestId: string;
  provider: string;
  requestedBy: string;
  scope: string;
  recordCount: number;
  createdAt: string | null;
  endedAt: string | null;
  endedHow: string | null;
}): SendRequest => ({
  ...row,
  provider: row.provider as Provider,
  scope: row.scope as RequestScope,
  createdAt: row.createdAt!,
});

const heldColumns = (held: HeldRecord, by: string | undefined) => ({
  heldState: held.state,
  heldAmount: held.amount,
  heldEntryDate: held.entryDate,
  heldCategory: held.category,
  heldSequence: held.sequence,
  heldAttemptId: held.attemptId,
  externalId: held.externalId,
  confirmedHow: held.confirmedHow,
  confirmedBy: by ?? held.confirmedBy,
  confirmedAt: by === undefined ? held.confirmedAt : NOW,
});

export const commandRepository: CommandRepository<UnitOfWork> = {
  async lockRows(uow, recordIds) {
    const found = await uow.tx
      .select({ row: syncRecords, confirmedAt: micros(sql`${syncRecords.confirmedAt}`) })
      .from(syncRecords)
      .where(tenantWhere(syncRecords, uow.context, inArray(syncRecords.recordId, [...recordIds])))
      .orderBy(asc(syncRecords.syncId))
      .for("no key update");
    return found.map(
      ({ row, confirmedAt }): CommandRow => ({
        syncId: row.syncId,
        recordId: row.recordId,
        jobId: row.jobId,
        approvedOn: row.approvedOn,
        provider: row.provider as Provider,
        status: row.status as SyncStatus,
        failureCode: row.failureCode,
        needsCheck: row.needsCheck,
        excluded: row.excludedAt !== null,
        attemptCount: row.attemptCount,
        attemptId: row.attemptId,
        checkAttemptId: row.checkAttemptId,
        sendRequestId: row.sendRequestId,
        nextAttempt: row.nextAttemptAt !== null,
        held: {
          state: row.heldState as HeldState,
          amount: row.heldAmount,
          entryDate: row.heldEntryDate,
          category: row.heldCategory,
          sequence: row.heldSequence,
          attemptId: row.heldAttemptId,
          externalId: row.externalId,
          confirmedHow: row.confirmedHow as ConfirmedHow | null,
          confirmedBy: row.confirmedBy,
          confirmedAt,
        },
        stored: {
          voided: row.currentVoided,
          amount: row.currentAmount,
          entryDate: row.currentEntryDate,
          category: row.currentCategory,
          sequence: row.currentSequence,
          correctionId: row.currentCorrectionId,
        },
        correctionRequiredFor: row.correctionRequiredFor,
      }),
    );
  },

  async attemptsOf(uow, syncIds) {
    if (syncIds.length === 0) return [];
    const found = await uow.tx
      .select({
        row: syncAttempts,
        state: prior("held_state"),
        amount: prior("held_amount"),
        entryDate: prior("held_entry_date"),
        category: prior("held_category"),
        sequence: prior("held_sequence"),
        heldAttemptId: prior("held_attempt_id"),
        externalId: prior("external_id"),
        confirmedHow: prior("confirmed_how"),
        confirmedBy: prior("confirmed_by"),
        confirmedAt: prior("confirmed_at"),
      })
      .from(syncAttempts)
      .where(tenantWhere(syncAttempts, uow.context, inArray(syncAttempts.syncId, [...syncIds])))
      .orderBy(asc(syncAttempts.attemptNo));
    return found.map(
      ({ row, ...before }): CommandAttempt => ({
        syncId: row.syncId,
        attemptId: row.attemptId,
        attemptNo: row.attemptNo,
        provider: row.provider as Provider,
        operation: row.operation as Operation,
        amount: row.amount,
        entryDate: row.entryDate,
        category: row.category,
        sequence: row.sequence,
        externalId: row.externalId,
        lateExternalId: row.lateExternalId,
        outcome: row.outcome as Outcome | null,
        lateOutcome: row.lateOutcome as LateOutcome | null,
        settledAs: row.settledAs as SettledAs | null,
        prior: {
          state: before.state as HeldState,
          amount: before.amount,
          entryDate: before.entryDate,
          category: before.category,
          sequence: before.sequence === null ? null : Number(before.sequence),
          attemptId: before.heldAttemptId,
          externalId: before.externalId,
          confirmedHow: before.confirmedHow as ConfirmedHow | null,
          confirmedBy: before.confirmedBy,
          confirmedAt: before.confirmedAt,
        },
      }),
    );
  },

  async settle(uow, attemptId, settledAs, settledBy) {
    await uow.tx
      .update(syncAttempts)
      .set({ settledAs, settledBy, settledAt: NOW })
      .where(tenantWhere(syncAttempts, uow.context, eq(syncAttempts.attemptId, attemptId)));
  },

  async write(uow, syncId, write) {
    const { values, held, exclusion, status, attemptCount, failureCode, needsCheck } = write;
    await uow.tx
      .update(syncRecords)
      .set({
        ...(values === undefined
          ? {}
          : {
              currentSequence: values.sequence,
              currentCorrectionId: values.correctionId,
              currentAmount: values.amount,
              currentVoided: values.voided,
              currentEntryDate: values.entryDate,
              currentCategory: values.category,
            }),
        ...(held === undefined ? {} : heldColumns(held, write.by)),
        ...(status === undefined ? {} : { status }),
        ...(attemptCount === undefined ? {} : { attemptCount }),
        ...(failureCode === undefined ? {} : { failureCode }),
        ...(needsCheck === undefined ? {} : { needsCheck }),
        ...(write.checkAttempt === "cleared" ? { checkAttemptId: null } : {}),
        ...(write.clearRequest ? { sendRequestId: null } : {}),
        ...(write.sendRequestId === undefined ? {} : { sendRequestId: write.sendRequestId }),
        ...(write.queuedNow ? { queuedAt: NOW } : {}),
        ...(write.clearNextAttempt ? { nextAttemptAt: null } : {}),
        ...(write.correctionRequiredFor === undefined ? {} : { correctionRequiredFor: write.correctionRequiredFor }),
        ...(write.answerNote === undefined ? {} : { answerNote: write.answerNote }),
        ...(exclusion === undefined
          ? {}
          : exclusion === null
            ? { excludedAt: null, excludedBy: null, excludeReason: null }
            : { excludedAt: NOW, excludedBy: exclusion.by, excludeReason: exclusion.reason }),
        updatedAt: NOW,
      })
      .where(tenantWhere(syncRecords, uow.context, eq(syncRecords.syncId, syncId)));
  },

  async moveTo(uow, syncId, provider) {
    await uow.tx
      .update(syncRecords)
      .set({ provider, updatedAt: NOW })
      .where(tenantWhere(syncRecords, uow.context, eq(syncRecords.syncId, syncId)));
  },

  async request(uow, requestId) {
    const [row] = await uow.tx
      .select(REQUEST)
      .from(sendRequests)
      .where(tenantWhere(sendRequests, uow.context, eq(sendRequests.requestId, requestId)));
    return row === undefined ? null : requestOf(row);
  },

  async insertRequest(uow, request) {
    const [row] = await uow.tx
      .insert(sendRequests)
      .values(tenantValues(sendRequests, uow.context, request))
      .onConflictDoNothing({ target: [sendRequests.companyId, sendRequests.requestId] })
      .returning(REQUEST);
    return row === undefined ? null : requestOf(row);
  },

  async requests(uow, after, limit) {
    const found = await uow.tx
      .select(REQUEST)
      .from(sendRequests)
      .where(
        tenantWhere(
          sendRequests,
          uow.context,
          after === null
            ? undefined
            : sql`(${sendRequests.createdAt}, ${sendRequests.requestId}) < (${after.createdAt}::timestamptz, ${after.requestId}::uuid)`,
        ),
      )
      .orderBy(desc(sendRequests.createdAt), desc(sendRequests.requestId))
      .limit(limit);
    return found.map(requestOf);
  },

  async endRequest(uow, requestId, how) {
    const [row] = await uow.tx
      .update(sendRequests)
      .set({ endedAt: NOW, endedHow: how })
      .where(
        tenantWhere(
          sendRequests,
          uow.context,
          and(eq(sendRequests.requestId, requestId), sql`${sendRequests.endedAt} IS NULL`),
        ),
      )
      .returning(REQUEST);
    return row === undefined ? null : requestOf(row);
  },

  async namedBy(uow, requestId) {
    const carried = await uow.tx
      .select({ recordId: syncRecords.recordId })
      .from(syncRecords)
      .where(tenantWhere(syncRecords, uow.context, eq(syncRecords.sendRequestId, requestId)));
    const sent = await uow.tx
      .select({ recordId: syncRecords.recordId })
      .from(syncRecords)
      .where(
        tenantWhere(
          syncRecords,
          uow.context,
          sql`EXISTS (SELECT 1 FROM ${syncAttempts} WHERE ${syncAttempts.companyId} = ${syncRecords.companyId}
            AND ${syncAttempts.syncId} = ${syncRecords.syncId} AND ${syncAttempts.requestId} = ${requestId})`,
        ),
      );
    return [...carried, ...sent].map((row) => row.recordId);
  },

  async countWaiting(uow, provider) {
    const [row] = await uow.tx
      .select({ total: sql<number>`count(*)::int` })
      .from(syncRecords)
      .where(
        and(
          tenantScope(syncRecords, uow.context),
          eq(syncRecords.provider, provider),
          sql`${syncRecords.status} IN ('pending', 'failed') AND ${syncRecords.excludedAt} IS NULL AND NOT ${syncRecords.needsCheck}`,
        ),
      );
    return row!.total;
  },
};
