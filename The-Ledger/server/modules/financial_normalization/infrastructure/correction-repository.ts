import { sql } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { CorrectionStore, ListedRequest, OwnedRequest } from "../domain/correction-store";
import type { CorrectionKind, RecordType, RequestStatus } from "../domain/values";
import { correctionRecords, correctionRequests, expenseEntries, records, timesheetEntries } from "./schema";

// The writes and locks of §4.13 and §5.3, and the reads only corrections make. Each insert names
// exactly the columns of §3.8, and every table of a statement is held to the unit's company. A time of
// decision is the database's own, and reaches a correction record by copy (§3.9).

type Row = Record<string, unknown>;
const maybe = (value: unknown) => (value === null || value === undefined ? null : String(value));
const moment = (value: unknown) => new Date(Number(value));

const requestColumns = sql`
  q.request_id, q.record_id, q.kind, q.reason, q.new_quantity::text AS new_quantity, q.new_worked_seconds,
  q.new_unit_value::text AS new_unit_value, q.new_amount::text AS new_amount, q.new_category,
  q.new_date_incurred::text AS new_date_incurred, q.new_description, q.base_sequence, q.requested_by,
  (extract(epoch FROM q.requested_at) * 1000)::float8 AS requested_at, q.status, q.decided_by,
  (extract(epoch FROM q.decided_at) * 1000)::float8 AS decided_at, q.decision_note`;

function requestOf(row: Row): OwnedRequest {
  return {
    requestId: String(row.request_id),
    recordId: String(row.record_id),
    kind: String(row.kind) as CorrectionKind,
    reason: String(row.reason),
    newQuantity: maybe(row.new_quantity),
    newWorkedSeconds: row.new_worked_seconds === null ? null : Number(row.new_worked_seconds),
    newUnitValue: maybe(row.new_unit_value),
    newAmount: maybe(row.new_amount),
    newCategory: maybe(row.new_category),
    newDateIncurred: maybe(row.new_date_incurred),
    newDescription: maybe(row.new_description),
    baseSequence: Number(row.base_sequence),
    requestedBy: String(row.requested_by),
    requestedAt: moment(row.requested_at),
    status: String(row.status) as RequestStatus,
    decidedBy: maybe(row.decided_by),
    decidedAt: row.decided_at === null ? null : moment(row.decided_at),
    decisionNote: maybe(row.decision_note),
  };
}

// One job is compared alone, so that an index can give the order.
const among = (ids: readonly string[]) =>
  ids.length === 1 ? sql`= ${ids[0]}` : sql`= ANY(${sql.param([...ids])}::uuid[])`;

/** The current value of a column of the record `r`: its latest correction's, else the one given. */
const latest = sql`LEFT JOIN LATERAL (
  SELECT x.* FROM ${correctionRecords} AS x
   WHERE x.company_id = r.company_id AND x.record_id = r.record_id
   ORDER BY x.sequence DESC LIMIT 1) AS c ON true`;

export const correctionRepository: CorrectionStore<UnitOfWork> = {
  async lockRecord(uow, recordId) {
    await uow.tx.execute(sql`
      SELECT 1 FROM ${records} AS r
       WHERE r.company_id = ${uow.context.companyId} AND r.record_id = ${recordId}
         FOR NO KEY UPDATE`);
  },

  async lockRequest(uow, requestId) {
    // One table, so that the row answered is the newest: a join could be older than the lock.
    const result = await uow.tx.execute(sql`
      SELECT ${requestColumns} FROM ${correctionRequests} AS q
       WHERE q.company_id = ${uow.context.companyId} AND q.request_id = ${requestId}
         FOR NO KEY UPDATE`);
    const [row] = result.rows as Row[];
    return row === undefined ? null : requestOf(row);
  },

  async findTarget(uow, requestId) {
    const result = await uow.tx.execute(sql`
      SELECT q.record_id, q.kind, q.status, r.job_id, r.record_type, r.worker_id, r.submitted_by, r.is_direct
        FROM ${correctionRequests} AS q
        JOIN ${records} AS r ON r.company_id = q.company_id AND r.record_id = q.record_id
       WHERE q.company_id = ${uow.context.companyId} AND q.request_id = ${requestId}`);
    const [row] = result.rows as Row[];
    if (row === undefined) return null;
    return {
      recordId: String(row.record_id),
      jobId: String(row.job_id),
      recordType: String(row.record_type) as RecordType,
      workerId: maybe(row.worker_id),
      submittedBy: String(row.submitted_by),
      isDirect: row.is_direct === true,
      kind: String(row.kind) as CorrectionKind,
      status: String(row.status) as RequestStatus,
    };
  },

  async findRequest(uow, requestId) {
    const result = await uow.tx.execute(sql`
      SELECT ${requestColumns} FROM ${correctionRequests} AS q
       WHERE q.company_id = ${uow.context.companyId} AND q.request_id = ${requestId}`);
    const [row] = result.rows as Row[];
    return row === undefined ? null : requestOf(row);
  },

  async listRequestsByStatus(uow, page) {
    if (page.jobIds !== null && page.jobIds.length === 0) return [];
    const after =
      page.after === null
        ? sql``
        : sql`AND (q.requested_at, q.request_id) ${page.oldestFirst ? sql`>` : sql`<`}
                  (${page.after.requestedAt}::timestamptz, ${page.after.requestId}::uuid)`;
    const direction = page.oldestFirst ? sql`ASC` : sql`DESC`;
    const result = await uow.tx.execute(sql`
      SELECT ${requestColumns}, r.record_type, r.job_id,
             to_char(q.requested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS position
        FROM ${correctionRequests} AS q
        JOIN ${records} AS r ON r.company_id = q.company_id AND r.record_id = q.record_id
       WHERE q.company_id = ${uow.context.companyId} AND q.status = ${page.status}
         ${page.jobIds === null ? sql`` : sql`AND r.job_id ${among(page.jobIds)}`} ${after}
       ORDER BY q.requested_at ${direction}, q.request_id ${direction}
       LIMIT ${page.limit}`);
    return (result.rows as Row[]).map(
      (row): ListedRequest => ({
        ...requestOf(row),
        recordType: String(row.record_type) as RecordType,
        jobId: String(row.job_id),
        position: String(row.position),
      }),
    );
  },

  async insertRequest(uow, request) {
    const { values } = request;
    const result = await uow.tx.execute(sql`
      INSERT INTO ${correctionRequests} (company_id, request_id, record_id, kind, reason, new_quantity,
        new_worked_seconds, new_unit_value, new_amount, new_category, new_date_incurred, new_description,
        base_sequence, requested_by)
      VALUES (${uow.context.companyId}, ${request.requestId}, ${request.recordId}, ${request.kind}, ${request.reason},
        ${values.quantity}, ${values.workedSeconds}, ${values.unitValue}, ${values.amount}, ${values.category},
        ${values.dateIncurred}, ${values.description}, ${request.baseSequence}, ${request.requestedBy})
      ON CONFLICT DO NOTHING RETURNING (extract(epoch FROM requested_at) * 1000)::float8 AS at`);
    const [row] = result.rows as Row[];
    return row === undefined ? null : moment(row.at);
  },

  async approveRequest(uow, requestId, decidedBy) {
    await uow.tx.execute(sql`
      UPDATE ${correctionRequests} SET status = 'approved', decided_by = ${decidedBy}, decided_at = clock_timestamp()
       WHERE company_id = ${uow.context.companyId} AND request_id = ${requestId}`);
  },

  async rejectRequest(uow, requestId, decidedBy, note) {
    const result = await uow.tx.execute(sql`
      UPDATE ${correctionRequests}
         SET status = 'rejected', decided_by = ${decidedBy}, decided_at = clock_timestamp(), decision_note = ${note}
       WHERE company_id = ${uow.context.companyId} AND request_id = ${requestId}
      RETURNING (extract(epoch FROM decided_at) * 1000)::float8 AS at`);
    return moment((result.rows as Row[])[0]!.at);
  },

  async lineAmounts(uow, lineRecordId, requestId) {
    const result = await uow.tx.execute(sql`
      SELECT coalesce(d.corrected_amount, r.amount)::text AS at_decision,
             coalesce(c.corrected_amount, r.amount)::text AS now
        FROM ${records} AS r
        JOIN ${correctionRequests} AS q ON q.company_id = r.company_id AND q.request_id = ${requestId}
        ${latest}
        LEFT JOIN LATERAL (
          SELECT x.corrected_amount FROM ${correctionRecords} AS x
           WHERE x.company_id = r.company_id AND x.record_id = r.record_id AND x.approved_at <= q.decided_at
           ORDER BY x.sequence DESC LIMIT 1) AS d ON true
       WHERE r.company_id = ${uow.context.companyId} AND r.record_id = ${lineRecordId}`);
    const [row] = result.rows as Row[];
    return { atDecision: String(row!.at_decision), now: String(row!.now) };
  },

  async insertCorrection(uow, correction) {
    const { values } = correction;
    await uow.tx.execute(sql`
      INSERT INTO ${correctionRecords} (company_id, correction_id, request_id, record_id, sequence, kind, job_id,
        currency, previous_amount, corrected_amount, corrected_quantity, corrected_unit_value,
        corrected_worked_seconds, corrected_category, corrected_date_incurred, corrected_description,
        approved_by, approved_at)
      SELECT q.company_id, ${correction.correctionId}, q.request_id, q.record_id, q.base_sequence + 1, q.kind, r.job_id,
             r.currency, coalesce(c.corrected_amount, r.amount), ${correction.amount}::numeric, ${values.quantity}::numeric,
             ${values.unitValue}::numeric, ${values.workedSeconds}::integer, ${values.category}::text,
             ${values.dateIncurred}::date, ${values.description}::text, q.decided_by, q.decided_at
        FROM ${correctionRequests} AS q
        JOIN ${records} AS r ON r.company_id = q.company_id AND r.record_id = q.record_id
        ${latest}
       WHERE q.company_id = ${uow.context.companyId} AND q.request_id = ${correction.requestId}`);
  },

  async setStatus(uow, recordId, status) {
    await uow.tx.execute(sql`
      UPDATE ${records} SET status = ${status}
       WHERE company_id = ${uow.context.companyId} AND record_id = ${recordId}`);
  },

  async listVoidedEntries(uow, submissionIds) {
    if (submissionIds.length === 0) return [];
    const result = await uow.tx.execute(sql`
      SELECT r.submission_id FROM ${records} AS r
        JOIN ${timesheetEntries} AS t ON t.company_id = r.company_id AND t.record_id = r.record_id
       WHERE r.company_id = ${uow.context.companyId} AND r.status = 'voided'
         AND r.submission_id = ANY(${sql.param([...submissionIds])}::uuid[])`);
    return (result.rows as Row[]).map((row) => String(row.submission_id));
  },

  async listMatchingCosts(uow, like) {
    const whose = like.workerId === null ? sql`r.worker_id IS NULL` : sql`r.worker_id = ${like.workerId}`;
    const result = await uow.tx.execute(sql`
      SELECT r.record_id, r.job_id FROM ${records} AS r
        JOIN ${expenseEntries} AS e ON e.company_id = r.company_id AND e.record_id = r.record_id
        ${latest}
       WHERE r.company_id = ${uow.context.companyId} AND ${whose} AND r.record_type = 'expense_entry'
         AND r.record_id <> ${like.recordId} AND r.status <> 'voided' AND r.currency = ${like.currency}
         AND coalesce(c.corrected_amount, r.amount) = ${like.amount}::numeric
         AND coalesce(c.corrected_date_incurred, e.date_incurred) = ${like.dateIncurred}::date
       ORDER BY r.record_id`);
    return (result.rows as Row[]).map((row) => ({ recordId: String(row.record_id), jobId: String(row.job_id) }));
  },

  async listWaitingOfJob(uow, jobId) {
    const result = await uow.tx.execute(sql`
      SELECT q.request_id FROM ${correctionRequests} AS q
        JOIN ${records} AS r ON r.company_id = q.company_id AND r.record_id = q.record_id
       WHERE q.company_id = ${uow.context.companyId} AND q.status = 'pending' AND r.job_id = ${jobId}
       ORDER BY q.requested_at, q.request_id`);
    return (result.rows as Row[]).map((row) => String(row.request_id));
  },
};
