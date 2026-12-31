import { and, asc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { tenantWhere, type UnitOfWork } from "../../../platform";
import type { Provider } from "../domain/providers";
import type { Attempt, HeldWrite, SendRequest, SyncRow, SyncRowStore } from "../domain/sync-row-store";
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
import { micros, TOUCHED, VERSION } from "./row-version";
import { sendRequests, syncAttempts, syncRecords } from "./schema";

const NOW = sql`clock_timestamp()`;

export const rowColumns = {
  syncId: syncRecords.syncId,
  recordId: syncRecords.recordId,
  jobId: syncRecords.jobId,
  approvedOn: syncRecords.approvedOn,
  currency: syncRecords.currency,
  provider: syncRecords.provider,
  status: syncRecords.status,
  failureCode: syncRecords.failureCode,
  needsCheck: syncRecords.needsCheck,
  excludedAt: syncRecords.excludedAt,
  attemptCount: syncRecords.attemptCount,
  attemptId: syncRecords.attemptId,
  checkAttemptId: syncRecords.checkAttemptId,
  sendRequestId: syncRecords.sendRequestId,
  nextAttemptAt: syncRecords.nextAttemptAt,
  leased: sql<boolean>`coalesce(${syncRecords.leasedUntil} > clock_timestamp(), false)`,
  heldState: syncRecords.heldState,
  heldAmount: syncRecords.heldAmount,
  heldEntryDate: syncRecords.heldEntryDate,
  heldCategory: syncRecords.heldCategory,
  heldSequence: syncRecords.heldSequence,
  heldAttemptId: syncRecords.heldAttemptId,
  externalId: syncRecords.externalId,
  confirmedHow: syncRecords.confirmedHow,
  confirmedBy: syncRecords.confirmedBy,
  confirmedAt: micros(sql`${syncRecords.confirmedAt}`),
  currentVoided: syncRecords.currentVoided,
  currentAmount: syncRecords.currentAmount,
  currentEntryDate: syncRecords.currentEntryDate,
  currentCategory: syncRecords.currentCategory,
  currentSequence: syncRecords.currentSequence,
  currentCorrectionId: syncRecords.currentCorrectionId,
  correctionRequiredFor: syncRecords.correctionRequiredFor,
  version: VERSION,
};

type Selected = {
  [Key in keyof typeof rowColumns]: Key extends "leased"
    ? boolean
    : Key extends "confirmedAt" | "version"
      ? string | null
      : (typeof syncRecords.$inferSelect)[Key & keyof typeof syncRecords.$inferSelect];
};

export const rowOf = (row: Selected): SyncRow => ({
  syncId: row.syncId,
  recordId: row.recordId,
  jobId: row.jobId,
  approvedOn: row.approvedOn,
  currency: row.currency,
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
  leased: row.leased,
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
    confirmedAt: row.confirmedAt,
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
  version: row.version!,
});

export const oneRow = (uow: UnitOfWork, syncId: string) =>
  tenantWhere(syncRecords, uow.context, eq(syncRecords.syncId, syncId));

export const requestColumns = {
  requestId: sendRequests.requestId,
  provider: sendRequests.provider,
  requestedBy: sendRequests.requestedBy,
  scope: sendRequests.scope,
  recordCount: sendRequests.recordCount,
  recordIds: sendRequests.recordIds,
  createdAt: micros(sql`${sendRequests.createdAt}`),
  endedAt: micros(sql`${sendRequests.endedAt}`),
  endedHow: sendRequests.endedHow,
};

export const requestOf = (row: {
  requestId: string;
  provider: string;
  requestedBy: string;
  scope: string;
  recordCount: number;
  recordIds: string[] | null;
  createdAt: string | null;
  endedAt: string | null;
  endedHow: string | null;
}): SendRequest => ({
  ...row,
  provider: row.provider as Provider,
  scope: row.scope as RequestScope,
  createdAt: row.createdAt!,
});

/** A key of `prior`, as text: money and times keep every digit. */
const prior = (key: string) => sql<string | null>`${syncAttempts.prior} ->> ${key}`;

const heldColumns = (held: HeldWrite) => ({
  heldState: held.record.state,
  heldAmount: held.record.amount,
  heldEntryDate: held.record.entryDate,
  heldCategory: held.record.category,
  heldSequence: held.record.sequence,
  heldAttemptId: held.record.attemptId,
  externalId: held.record.externalId,
  confirmedHow: held.record.confirmedHow,
  ...("restored" in held
    ? { confirmedBy: held.record.confirmedBy, confirmedAt: held.record.confirmedAt }
    : { confirmedBy: held.by, confirmedAt: NOW }),
});

const whereRows = (uow: UnitOfWork, condition: SQL) =>
  uow.tx.select(rowColumns).from(syncRecords).where(tenantWhere(syncRecords, uow.context, condition));

/** Locks first and reads in a statement of its own, so that `leased` is asked after any wait. */
async function locked(uow: UnitOfWork, condition: SQL): Promise<SyncRow[]> {
  const found = await uow.tx
    .select({ syncId: syncRecords.syncId })
    .from(syncRecords)
    .where(tenantWhere(syncRecords, uow.context, condition))
    .orderBy(asc(syncRecords.syncId))
    .for("no key update");
  if (found.length === 0) return [];
  return (await whereRows(uow, condition).orderBy(asc(syncRecords.syncId))).map(rowOf);
}

export const syncRowRepository: SyncRowStore<UnitOfWork> = {
  lockRows: (uow, recordIds) => locked(uow, inArray(syncRecords.recordId, [...recordIds])),

  async lockRow(uow, syncId) {
    const [row] = await locked(uow, eq(syncRecords.syncId, syncId));
    return row ?? null;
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
      ({ row, ...before }): Attempt => ({
        attemptId: row.attemptId,
        syncId: row.syncId,
        attemptNo: row.attemptNo,
        provider: row.provider as Provider,
        operation: row.operation as Operation,
        reference: row.reference,
        sendKey: row.sendKey,
        amount: row.amount ?? "",
        currency: row.currency,
        entryDate: row.entryDate,
        category: row.category,
        jobId: row.jobId,
        sequence: row.sequence,
        correctionId: row.correctionId,
        followsCorrection: row.followsCorrection,
        requestId: row.requestId,
        requestedBy: row.requestedBy,
        simulated: row.simulated,
        called: row.calledAt !== null,
        externalId: row.externalId,
        lateExternalId: row.lateExternalId,
        outcome: row.outcome as Outcome | null,
        settledAs: row.settledAs as SettledAs | null,
        lateOutcome: row.lateOutcome as LateOutcome | null,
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

  async write(uow, syncId, write) {
    const { values, status, attemptCount, failureCode, needsCheck, correctionRequiredFor, claim, held, exclusion } =
      write;
    const [row] = await uow.tx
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
        ...(status === undefined ? {} : { status }),
        ...(write.endsLease ? { leasedUntil: null } : {}),
        ...(attemptCount === undefined ? {} : { attemptCount }),
        ...(failureCode === undefined ? {} : { failureCode }),
        ...(needsCheck === undefined ? {} : { needsCheck }),
        ...(write.checkAttempt === undefined
          ? {}
          : { checkAttemptId: write.checkAttempt === "this" ? (write.checkedAttemptId ?? null) : null }),
        ...(correctionRequiredFor === undefined ? {} : { correctionRequiredFor }),
        ...(write.clearRequest ? { sendRequestId: null } : {}),
        ...(write.sendRequestId === undefined ? {} : { sendRequestId: write.sendRequestId }),
        ...(write.queuedNow ? { queuedAt: NOW } : {}),
        ...(write.clearNextAttempt ? { nextAttemptAt: null } : {}),
        ...(write.retryLater
          ? { nextAttemptAt: sql`clock_timestamp() + make_interval(mins => ${write.retryMinutes ?? 0})` }
          : {}),
        ...(claim === undefined
          ? {}
          : {
              attemptId: claim.attemptId,
              leasedUntil: sql`clock_timestamp() + make_interval(secs => ${claim.leaseMs / 1000})`,
            }),
        ...(held === undefined ? {} : heldColumns(held)),
        ...(write.calledFirst ? { firstAttemptAt: sql`coalesce(${syncRecords.firstAttemptAt}, clock_timestamp())` } : {}),
        ...(write.answerNote === undefined ? {} : { answerNote: write.answerNote }),
        ...(exclusion === undefined
          ? {}
          : exclusion === null
            ? { excludedAt: null, excludedBy: null, excludeReason: null }
            : { excludedAt: NOW, excludedBy: exclusion.by, excludeReason: exclusion.reason }),
        updatedAt: TOUCHED,
      })
      .where(oneRow(uow, syncId))
      .returning({
        next: sql<string | null>`to_char(${syncRecords.nextAttemptAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
      });
    return write.retryLater ? (row?.next ?? null) : null;
  },

  async moveTo(uow, syncId, provider) {
    await uow.tx.update(syncRecords).set({ provider, updatedAt: TOUCHED }).where(oneRow(uow, syncId));
  },

  async endRequest(uow, requestId, how) {
    const [row] = await uow.tx
      .update(sendRequests)
      .set({ endedAt: NOW, endedHow: how })
      .where(
        tenantWhere(sendRequests, uow.context, and(eq(sendRequests.requestId, requestId), isNull(sendRequests.endedAt))),
      )
      .returning(requestColumns);
    return row === undefined ? null : requestOf(row);
  },
};
