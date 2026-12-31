import { and, asc, eq, isNull, sql, type SQL } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { HeldRecord } from "../domain/held";
import type { Provider } from "../domain/providers";
import type { Attempt, OpenRequest, SendRepository, SendRow } from "../domain/send-store";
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

const now = sql`clock_timestamp()`;

const rowColumns = {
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
  confirmedAt: syncRecords.confirmedAt,
  currentVoided: syncRecords.currentVoided,
  currentAmount: syncRecords.currentAmount,
  currentEntryDate: syncRecords.currentEntryDate,
  currentCategory: syncRecords.currentCategory,
  currentSequence: syncRecords.currentSequence,
  currentCorrectionId: syncRecords.currentCorrectionId,
  correctionRequiredFor: syncRecords.correctionRequiredFor,
};

type Selected = {
  [Key in keyof typeof rowColumns]: Key extends "leased"
    ? boolean
    : (typeof syncRecords.$inferSelect)[Key & keyof typeof syncRecords.$inferSelect];
};

const rowOf = (row: Selected): SendRow => ({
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
});

const oneRow = (uow: UnitOfWork, syncId: string) => tenantWhere(syncRecords, uow.context, eq(syncRecords.syncId, syncId));
const oneAttempt = (uow: UnitOfWork, attemptId: string) =>
  tenantWhere(syncAttempts, uow.context, eq(syncAttempts.attemptId, attemptId));
const oneRequest = (uow: UnitOfWork, requestId: string) =>
  tenantWhere(
    sendRequests,
    uow.context,
    and(eq(sendRequests.requestId, requestId), isNull(sendRequests.endedAt)),
  );

const openColumns = {
  requestId: sendRequests.requestId,
  provider: sendRequests.provider,
  requestedBy: sendRequests.requestedBy,
  scope: sendRequests.scope,
  recordCount: sendRequests.recordCount,
};
const openOf = (row: { [Key in keyof typeof openColumns]: unknown }): OpenRequest => ({
  requestId: String(row.requestId),
  provider: row.provider as Provider,
  requestedBy: String(row.requestedBy),
  scope: row.scope as RequestScope,
  recordCount: Number(row.recordCount),
});

/** Whether the open request named `q` covers the row. */
const covers = (q: SQL, row: SQL): SQL =>
  sql`${q}.company_id = ${row}.company_id AND ${q}.provider = ${row}.provider AND ${q}.ended_at IS NULL
      AND (${q}.request_id = ${row}.send_request_id OR (${q}.scope = 'all' AND ${row}.queued_at <= ${q}.cutoff))`;

/** The row's columns as `prior` keeps them, keyed by their names: what the evidence trigger compares. */
const priorOf = (uow: UnitOfWork, syncId: string): SQL => sql`(
  SELECT jsonb_build_object(
    'held_state', r.held_state, 'held_amount', r.held_amount, 'held_entry_date', r.held_entry_date,
    'held_category', r.held_category, 'held_sequence', r.held_sequence, 'held_attempt_id', r.held_attempt_id,
    'external_id', r.external_id, 'confirmed_how', r.confirmed_how, 'confirmed_by', r.confirmed_by,
    'confirmed_at', r.confirmed_at)
  FROM accounting.sync_records AS r
  WHERE r.company_id = ${uow.context.companyId} AND r.sync_id = ${syncId})`;

const heldColumns = (held: HeldRecord) => ({
  heldState: held.state,
  heldAmount: held.amount,
  heldEntryDate: held.entryDate,
  heldCategory: held.category,
  heldSequence: held.sequence,
  heldAttemptId: held.attemptId,
  externalId: held.externalId,
  confirmedHow: held.confirmedHow,
  confirmedBy: null,
  confirmedAt: now,
});

export const sendRepository: SendRepository<UnitOfWork> = {
  async openRequests(uow) {
    const rows = await uow.tx
      .select(openColumns)
      .from(sendRequests)
      .where(tenantWhere(sendRequests, uow.context, isNull(sendRequests.endedAt)))
      .orderBy(asc(sendRequests.createdAt), asc(sendRequests.requestId));
    return rows.map(openOf);
  },

  async endRequest(uow, requestId, how) {
    const ended = await uow.tx
      .update(sendRequests)
      .set({ endedAt: now, endedHow: how })
      .where(oneRequest(uow, requestId))
      .returning({ requestId: sendRequests.requestId });
    return ended.length === 1;
  },

  async endIfDone(uow, requestId) {
    // Left: a row neither excluded nor flagged, still to be sent or settled, that the request covers.
    const left = sql`EXISTS (
      SELECT 1 FROM accounting.sync_records AS r
       WHERE r.company_id = ${sendRequests.companyId} AND r.excluded_at IS NULL AND NOT r.needs_check
         AND r.status IN ('pending','syncing','failed','needs_attention')
         AND ((${sendRequests.scope} = 'records' AND r.send_request_id = ${sendRequests.requestId})
           OR (${sendRequests.scope} = 'all' AND r.provider = ${sendRequests.provider}
             AND r.queued_at <= ${sendRequests.cutoff})))`;
    const ended = await uow.tx
      .update(sendRequests)
      .set({ endedAt: now, endedHow: "done" })
      .where(
        and(
          oneRequest(uow, requestId),
          sql`${sendRequests.createdAt} < clock_timestamp() - interval '1 minute'`,
          sql`NOT ${left}`,
        ),
      )
      .returning({ requestId: sendRequests.requestId });
    return ended.length === 1;
  },

  async passedLeases(uow) {
    const rows = await uow.tx
      .select({ syncId: syncRecords.syncId })
      .from(syncRecords)
      .where(
        tenantWhere(
          syncRecords,
          uow.context,
          and(eq(syncRecords.status, "syncing"), sql`${syncRecords.leasedUntil} <= clock_timestamp()`),
        ),
      )
      .orderBy(asc(syncRecords.leasedUntil));
    return rows.map((row) => row.syncId);
  },

  async nextEligible(uow, { providers, automatic, skip }) {
    const requested = automatic
      ? undefined
      : sql`EXISTS (SELECT 1 FROM accounting.send_requests AS q WHERE ${covers(sql`q`, sql`${syncRecords}`)})`;
    const [row] = await uow.tx
      .select(rowColumns)
      .from(syncRecords)
      .where(
        tenantWhere(
          syncRecords,
          uow.context,
          and(
            sql`${syncRecords.status} IN ('pending','failed')`,
            sql`(${syncRecords.nextAttemptAt} IS NULL OR ${syncRecords.nextAttemptAt} <= clock_timestamp())`,
            isNull(syncRecords.excludedAt),
            eq(syncRecords.needsCheck, false),
            sql`${syncRecords.provider} = ANY(${sql.param(providers)}::text[])`,
            sql`${syncRecords.syncId} <> ALL(${sql.param(skip)}::uuid[])`,
            requested,
          ),
        ),
      )
      .orderBy(asc(syncRecords.queuedAt), asc(syncRecords.syncId))
      .limit(1)
      .for("no key update", { skipLocked: true });
    return row === undefined ? null : rowOf(row);
  },

  async coveringRequest(uow, syncId) {
    const [row] = await uow.tx
      .select(openColumns)
      .from(sendRequests)
      .innerJoin(syncRecords, covers(sql`${sendRequests}`, sql`${syncRecords}`))
      .where(tenantWhere(sendRequests, uow.context, eq(syncRecords.syncId, syncId)))
      .orderBy(
        sql`(${sendRequests.requestId} IS NOT DISTINCT FROM ${syncRecords.sendRequestId}) DESC`,
        sql`${sendRequests.cutoff} DESC`,
      )
      .limit(1);
    return row === undefined ? null : openOf(row);
  },

  async lockRow(uow, syncId) {
    const locked = await uow.tx
      .select({ syncId: syncRecords.syncId })
      .from(syncRecords)
      .where(oneRow(uow, syncId))
      .for("no key update");
    if (locked.length === 0) return null;
    const [row] = await uow.tx.select(rowColumns).from(syncRecords).where(oneRow(uow, syncId));
    return row === undefined ? null : rowOf(row);
  },

  async attemptsOf(uow, syncId) {
    const rows = await uow.tx
      .select()
      .from(syncAttempts)
      .where(tenantWhere(syncAttempts, uow.context, eq(syncAttempts.syncId, syncId)))
      .orderBy(asc(syncAttempts.attemptNo));
    return rows.map(
      (row): Attempt => ({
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
        outcome: row.outcome as Outcome | null,
        settledAs: row.settledAs as SettledAs | null,
        lateOutcome: row.lateOutcome as LateOutcome | null,
      }),
    );
  },

  async insertAttempt(uow, syncId, attemptNo, payload) {
    await uow.tx.insert(syncAttempts).values(
      tenantValues(syncAttempts, uow.context, {
        ...payload,
        syncId,
        attemptNo,
        simulated: payload.provider === "simulated",
        prior: priorOf(uow, syncId),
      }),
    );
  },

  async write(uow, syncId, write) {
    const { values, status, attemptCount, failureCode, needsCheck, correctionRequiredFor, claim, held } = write;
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
        // Only a claimed row is leased.
        ...(status !== undefined && status !== "syncing" ? { leasedUntil: null } : {}),
        ...(attemptCount === undefined ? {} : { attemptCount }),
        ...(failureCode === undefined ? {} : { failureCode }),
        ...(needsCheck === undefined ? {} : { needsCheck }),
        ...(write.checkAttempt === undefined
          ? {}
          : { checkAttemptId: write.checkAttempt === "this" ? (write.checkedAttemptId ?? null) : null }),
        ...(correctionRequiredFor === undefined ? {} : { correctionRequiredFor }),
        ...(write.clearRequest ? { sendRequestId: null } : {}),
        ...(write.queuedNow ? { queuedAt: now } : {}),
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
        updatedAt: now,
      })
      .where(oneRow(uow, syncId))
      .returning({
        next: sql<string | null>`to_char(${syncRecords.nextAttemptAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
      });
    return write.retryLater ? (row?.next ?? null) : null;
  },

  async moveTo(uow, syncId, provider) {
    await uow.tx.update(syncRecords).set({ provider, updatedAt: now }).where(oneRow(uow, syncId));
  },

  async markCalled(uow, attemptId) {
    await uow.tx.update(syncAttempts).set({ calledAt: now }).where(oneAttempt(uow, attemptId));
  },

  async writeOutcome(uow, attemptId, outcome, errorCode, externalId) {
    await uow.tx
      .update(syncAttempts)
      .set({ outcome, errorCode, externalId, finishedAt: now })
      .where(oneAttempt(uow, attemptId));
  },

  async writeLate(uow, attemptId, outcome, externalId) {
    await uow.tx
      .update(syncAttempts)
      .set({ lateOutcome: outcome, lateExternalId: externalId, lateAt: now })
      .where(oneAttempt(uow, attemptId));
  },
};
