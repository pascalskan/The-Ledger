import { and, asc, eq, isNull, sql, type SQL } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { Provider } from "../domain/providers";
import type { OpenRequest, SendRepository } from "../domain/send-store";
import type { RequestScope } from "../domain/values";
import { sendRequests, syncAttempts, syncRecords } from "./schema";
import { rowColumns, rowOf, syncRowRepository } from "./sync-row-repository";

const now = sql`clock_timestamp()`;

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

export const sendRepository: SendRepository<UnitOfWork> = {
  ...syncRowRepository,

  async openRequests(uow) {
    const rows = await uow.tx
      .select(openColumns)
      .from(sendRequests)
      .where(tenantWhere(sendRequests, uow.context, isNull(sendRequests.endedAt)))
      .orderBy(asc(sendRequests.createdAt), asc(sendRequests.requestId));
    return rows.map(openOf);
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
