import { sql, type SQL } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type {
  RecordFilter,
  RecordReadRepository,
  StoredDetail,
  StoredRecord,
} from "../domain/read-model";
import type { CorrectionKind, CostModel, RecordStatus, RecordType, RequestStatus } from "../domain/values";
import {
  correctionRecords,
  correctionRequests,
  equipmentUsageRecords,
  expenseEntries,
  inventoryMutations,
  invoiceLineItems,
  payrollRecordEntries,
  records,
  timesheetEntries,
} from "./schema";

// The reads of §5.6 over the module's own tables. Every table of a statement is held to the unit's
// company. A record's current state is that of its correction of highest sequence, else its own.

// A time is read as milliseconds since 1970, since the driver's own timestamp text is not relied on; a
// sort position is kept as text, to the microsecond.
const epoch = (column: SQL) => sql`(extract(epoch FROM ${column}) * 1000)::float8`;
const micros = (column: SQL) => sql`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

type Row = Record<string, unknown>;
const text = (value: unknown) => String(value);
const maybe = (value: unknown) => (value === null || value === undefined ? null : String(value));
const whole = (value: unknown) => Number(value);
const maybeWhole = (value: unknown) => (value === null || value === undefined ? null : Number(value));
const at = (value: unknown) => new Date(Number(value));

/** The latest correction of the record `of`, as the relation `name`; no row where there is none. */
const latest = (of: SQL, name: SQL) => sql`LEFT JOIN LATERAL (
  SELECT x.* FROM ${correctionRecords} AS x
   WHERE x.company_id = ${of}.company_id AND x.record_id = ${of}.record_id
   ORDER BY x.sequence DESC LIMIT 1) AS ${name} ON true`;

/** The page's headers chosen first, then each joined to what it holds. */
function recordStatement(company: string, chosen: SQL): SQL {
  return sql`
    WITH page AS (${chosen})
    SELECT r.record_id, r.record_type, r.job_id, r.submission_id, r.line_no, r.worker_id, r.submitted_by,
           r.is_direct, r.currency, r.amount::text AS original_amount,
           coalesce(c.corrected_amount, r.amount)::text AS current_amount, r.status,
           coalesce(c.sequence, 0) AS sequence, q.request_id AS pending_request_id, r.approved_by,
           ${epoch(sql`r.approved_at`)} AS approved_at, ${micros(sql`r.approved_at`)} AS position,
           t.shift_id, ceil(extract(epoch FROM (t.ended_at - t.started_at)))::int AS shift_span,
           ${epoch(sql`t.started_at`)} AS started_at, ${epoch(sql`t.ended_at`)} AS ended_at,
           t.work_date::text AS work_date, t.break_minutes, t.worked_seconds, t.billable_seconds,
           t.rate::text AS rate, t.rate_source, t.classification, t.pm_closed, t.billable_adjustment_reason,
           e.category, e.date_incurred::text AS date_incurred, e.description, e.billable_to_client,
           e.receipt_file_id, e.receipt_override_reason, e.direct_reason,
           m.stock_item_id, m.quantity::text AS quantity, m.unit, m.location_id, m.unit_cost::text AS unit_cost,
           u.asset_id, u.duration_minutes, u.cost_model, u.cost_rate::text AS cost_rate,
           l.source_record_id, l.description AS line_description, l.inclusion_status,
           coalesce(c.corrected_quantity, t.billable_seconds, m.quantity, u.duration_minutes)::text AS now_quantity,
           coalesce(c.corrected_unit_value, t.rate, m.unit_cost, u.cost_rate)::text AS now_unit_value,
           coalesce(c.corrected_worked_seconds, t.worked_seconds) AS now_worked_seconds,
           coalesce(c.corrected_category, e.category) AS now_category,
           coalesce(c.corrected_date_incurred, e.date_incurred)::text AS now_date_incurred,
           coalesce(c.corrected_description, e.description) AS now_description,
           o.record_id AS other_record_id, coalesce(oc.corrected_amount, o.amount)::text AS other_amount,
           p.payroll_record_id
      FROM page AS r
      LEFT JOIN ${timesheetEntries} AS t ON t.company_id = r.company_id AND t.record_id = r.record_id
      LEFT JOIN ${expenseEntries} AS e ON e.company_id = r.company_id AND e.record_id = r.record_id
      LEFT JOIN ${inventoryMutations} AS m ON m.company_id = r.company_id AND m.record_id = r.record_id
      LEFT JOIN ${equipmentUsageRecords} AS u ON u.company_id = r.company_id AND u.record_id = r.record_id
      LEFT JOIN ${invoiceLineItems} AS l ON l.company_id = r.company_id AND l.record_id = r.record_id
      ${latest(sql`r`, sql`c`)}
      LEFT JOIN ${correctionRequests} AS q
        ON q.company_id = r.company_id AND q.record_id = r.record_id AND q.status = 'pending'
      -- The other of a billable cost and its client charge, by the submission's key.
      LEFT JOIN ${records} AS o
        ON o.company_id = ${company} AND o.submission_id = r.submission_id AND o.line_no = 0
       AND o.record_type = CASE r.record_type
             WHEN 'expense_entry' THEN 'invoice_line_item'
             WHEN 'invoice_line_item' THEN 'expense_entry' END
      ${latest(sql`o`, sql`oc`)}
      LEFT JOIN ${payrollRecordEntries} AS p ON p.company_id = r.company_id AND p.record_id = r.record_id
     ORDER BY r.approved_at DESC, r.record_id DESC`;
}

function detailOf(recordType: RecordType, row: Row): StoredDetail {
  switch (recordType) {
    case "timesheet_entry":
      return {
        recordType,
        shiftId: text(row.shift_id),
        shiftSpanSeconds: whole(row.shift_span),
        startedAt: at(row.started_at),
        endedAt: at(row.ended_at),
        workDate: text(row.work_date),
        breakMinutes: whole(row.break_minutes),
        workedSeconds: whole(row.worked_seconds),
        billableSeconds: whole(row.billable_seconds),
        rate: text(row.rate),
        rateSource: text(row.rate_source),
        classification: text(row.classification),
        pmClosed: row.pm_closed === true,
        billableAdjustmentReason: maybe(row.billable_adjustment_reason),
      };
    case "expense_entry":
      return {
        recordType,
        category: text(row.category),
        dateIncurred: text(row.date_incurred),
        description: text(row.description),
        billableToClient: row.billable_to_client === true,
        receiptFileId: maybe(row.receipt_file_id),
        receiptOverrideReason: maybe(row.receipt_override_reason),
        directReason: maybe(row.direct_reason),
      };
    case "inventory_mutation":
      return {
        recordType,
        stockItemId: text(row.stock_item_id),
        quantity: text(row.quantity),
        unit: text(row.unit),
        locationId: text(row.location_id),
        unitCost: text(row.unit_cost),
      };
    case "equipment_usage_record":
      return {
        recordType,
        assetId: text(row.asset_id),
        durationMinutes: whole(row.duration_minutes),
        costModel: text(row.cost_model) as CostModel,
        costRate: text(row.cost_rate),
      };
    case "invoice_line_item":
      return {
        recordType,
        sourceRecordId: text(row.source_record_id),
        description: text(row.line_description),
        inclusionStatus: text(row.inclusion_status),
      };
  }
}

function recordOf(row: Row): StoredRecord {
  const recordType = text(row.record_type) as RecordType;
  const [recordId, currentAmount] = [text(row.record_id), text(row.current_amount)];
  const other = maybe(row.other_record_id);
  const isCost = recordType === "expense_entry";
  return {
    recordId,
    jobId: text(row.job_id),
    submissionId: text(row.submission_id),
    lineNo: whole(row.line_no),
    workerId: maybe(row.worker_id),
    submittedBy: text(row.submitted_by),
    isDirect: row.is_direct === true,
    currency: text(row.currency),
    originalAmount: text(row.original_amount),
    currentAmount,
    status: text(row.status) as RecordStatus,
    sequence: whole(row.sequence),
    pendingRequestId: maybe(row.pending_request_id),
    approvedBy: text(row.approved_by),
    approvedAt: at(row.approved_at),
    position: text(row.position),
    detail: detailOf(recordType, row),
    current: {
      quantity: maybe(row.now_quantity),
      unitValue: maybe(row.now_unit_value),
      workedSeconds: maybeWhole(row.now_worked_seconds),
      category: maybe(row.now_category),
      dateIncurred: maybe(row.now_date_incurred),
      description: maybe(row.now_description),
    },
    charge:
      other === null
        ? null
        : {
            expenseRecordId: isCost ? recordId : other,
            expenseAmount: isCost ? currentAmount : text(row.other_amount),
            lineRecordId: isCost ? other : recordId,
            chargeAmount: isCost ? text(row.other_amount) : currentAmount,
          },
    payrollRecordId: maybe(row.payroll_record_id),
  };
}

/**
 * The submissions whose cost and charge differ now (§3.10). Both start equal, so one of the two has
 * been corrected: the search starts from the partial index of those, and compares the current amounts.
 */
function differingSubmissions(company: string, jobs: SQL | undefined): SQL {
  return sql`
    SELECT d.submission_id
      FROM ${records} AS d
      JOIN ${records} AS a ON a.company_id = d.company_id AND a.submission_id = d.submission_id
       AND a.record_type = 'expense_entry' AND a.line_no = 0
      JOIN ${records} AS b ON b.company_id = d.company_id AND b.submission_id = d.submission_id
       AND b.record_type = 'invoice_line_item' AND b.line_no = 0
      ${latest(sql`a`, sql`ac`)}
      ${latest(sql`b`, sql`bc`)}
     WHERE d.company_id = ${company} AND d.status <> 'normalized'
       AND d.record_type IN ('expense_entry', 'invoice_line_item')
       ${jobs === undefined ? sql`` : sql`AND d.job_id ${jobs}`}
       AND coalesce(ac.corrected_amount, a.amount) <> coalesce(bc.corrected_amount, b.amount)`;
}

// One job is compared alone, so that the index of §3.10 also gives the order (PostgreSQL 16 does not do
// that for `ANY`). Several are one array parameter, whatever their number.
const among = (ids: readonly string[]) =>
  ids.length === 1 ? sql`= ${ids[0]}` : sql`= ANY(${sql.param([...ids])}::uuid[])`;

function chosenHeaders(company: string, filter: RecordFilter): SQL {
  const jobs = filter.jobIds === null ? undefined : among(filter.jobIds);
  const conditions: SQL[] = [sql`h.company_id = ${company}`];
  if (jobs !== undefined) conditions.push(sql`h.job_id ${jobs}`);
  if (filter.workerId !== null) conditions.push(sql`h.worker_id = ${filter.workerId}`);
  if (filter.recordType !== null) conditions.push(sql`h.record_type = ${filter.recordType}`);
  if (filter.status !== null) conditions.push(sql`h.status = ${filter.status}`);
  if (filter.chargeDiffers) {
    conditions.push(
      sql`h.record_type IN ('expense_entry', 'invoice_line_item')`,
      sql`h.submission_id IN (${differingSubmissions(company, jobs)})`,
    );
  }
  if (filter.payrollRecordId !== null) {
    conditions.push(sql`EXISTS (SELECT 1 FROM ${payrollRecordEntries} AS pe
      WHERE pe.company_id = h.company_id AND pe.record_id = h.record_id
        AND pe.payroll_record_id = ${filter.payrollRecordId})`);
  }
  if (filter.after !== null) {
    conditions.push(
      sql`(h.approved_at, h.record_id) < (${filter.after.approvedAt}::timestamptz, ${filter.after.recordId}::uuid)`,
    );
  }
  return sql`SELECT h.* FROM ${records} AS h WHERE ${sql.join(conditions, sql` AND `)}
    ORDER BY h.approved_at DESC, h.record_id DESC LIMIT ${filter.limit}`;
}

export const recordReadRepository: RecordReadRepository<UnitOfWork> = {
  async listRecords(uow, filter) {
    if (filter.jobIds?.length === 0) return [];
    const { companyId } = uow.context;
    const result = await uow.tx.execute(recordStatement(companyId, chosenHeaders(companyId, filter)));
    return result.rows.map(recordOf);
  },

  async findRecord(uow, recordId) {
    const { companyId } = uow.context;
    const result = await uow.tx.execute(
      recordStatement(
        companyId,
        sql`SELECT h.* FROM ${records} AS h WHERE h.company_id = ${companyId} AND h.record_id = ${recordId}`,
      ),
    );
    const row = result.rows[0];
    return row === undefined ? null : recordOf(row);
  },

  // One statement, so that the two are of one moment: a correction and its request's approval are
  // written together.
  async readChain(uow, recordId) {
    const result = await uow.tx.execute(sql`
      SELECT q.request_id, q.kind, q.reason, q.new_quantity::text AS new_quantity, q.new_worked_seconds,
             q.new_unit_value::text AS new_unit_value, q.new_amount::text AS new_amount, q.new_category,
             q.new_date_incurred::text AS new_date_incurred, q.new_description, q.base_sequence,
             q.requested_by, ${epoch(sql`q.requested_at`)} AS requested_at, q.status, q.decided_by,
             ${epoch(sql`q.decided_at`)} AS decided_at, q.decision_note,
             c.correction_id, c.sequence, c.previous_amount::text AS previous_amount,
             c.corrected_amount::text AS corrected_amount, c.delta::text AS delta,
             c.corrected_quantity::text AS corrected_quantity,
             c.corrected_unit_value::text AS corrected_unit_value, c.corrected_worked_seconds,
             c.corrected_category, c.corrected_date_incurred::text AS corrected_date_incurred,
             c.corrected_description, c.approved_by, ${epoch(sql`c.approved_at`)} AS approved_at
        FROM ${correctionRequests} AS q
        LEFT JOIN ${correctionRecords} AS c ON c.company_id = q.company_id AND c.request_id = q.request_id
       WHERE q.company_id = ${uow.context.companyId} AND q.record_id = ${recordId}
       ORDER BY q.requested_at, q.request_id`);
    const rows: Row[] = result.rows;
    return {
      requests: rows.map((row) => ({
        requestId: text(row.request_id),
        kind: text(row.kind) as CorrectionKind,
        reason: text(row.reason),
        newQuantity: maybe(row.new_quantity),
        newWorkedSeconds: maybeWhole(row.new_worked_seconds),
        newUnitValue: maybe(row.new_unit_value),
        newAmount: maybe(row.new_amount),
        newCategory: maybe(row.new_category),
        newDateIncurred: maybe(row.new_date_incurred),
        newDescription: maybe(row.new_description),
        baseSequence: whole(row.base_sequence),
        requestedBy: text(row.requested_by),
        requestedAt: at(row.requested_at),
        status: text(row.status) as RequestStatus,
        decidedBy: maybe(row.decided_by),
        decidedAt: row.decided_at === null ? null : at(row.decided_at),
        decisionNote: maybe(row.decision_note),
      })),
      corrections: rows
        .filter((row) => row.correction_id !== null)
        .map((row) => ({
          correctionId: text(row.correction_id),
          requestId: text(row.request_id),
          sequence: whole(row.sequence),
          kind: text(row.kind) as CorrectionKind,
          previousAmount: text(row.previous_amount),
          correctedAmount: text(row.corrected_amount),
          delta: text(row.delta),
          correctedQuantity: maybe(row.corrected_quantity),
          correctedUnitValue: maybe(row.corrected_unit_value),
          correctedWorkedSeconds: maybeWhole(row.corrected_worked_seconds),
          correctedCategory: maybe(row.corrected_category),
          correctedDateIncurred: maybe(row.corrected_date_incurred),
          correctedDescription: maybe(row.corrected_description),
          reason: text(row.reason),
          approvedBy: text(row.approved_by),
          approvedAt: at(row.approved_at),
        }))
        .sort((one, other) => one.sequence - other.sequence),
    };
  },

  async listUsageCandidates(uow, page) {
    const after =
      page.after === null
        ? sql``
        : sql`AND (h.approved_at, h.record_id) < (${page.after.approvedAt}::timestamptz, ${page.after.recordId}::uuid)`;
    const result = await uow.tx.execute(sql`
      SELECT h.record_id, h.record_type, h.job_id, h.worker_id, h.submission_id,
             ${epoch(sql`h.approved_at`)} AS approved_at, ${micros(sql`h.approved_at`)} AS position,
             m.stock_item_id, m.location_id, m.quantity::text AS quantity, u.asset_id, u.duration_minutes
        FROM ${records} AS h
        LEFT JOIN ${inventoryMutations} AS m ON m.company_id = h.company_id AND m.record_id = h.record_id
        LEFT JOIN ${equipmentUsageRecords} AS u ON u.company_id = h.company_id AND u.record_id = h.record_id
       WHERE h.company_id = ${uow.context.companyId}
         AND h.record_type IN ('inventory_mutation', 'equipment_usage_record')
         AND h.approved_at < clock_timestamp() - interval '15 minutes' ${after}
       ORDER BY h.approved_at DESC, h.record_id DESC
       LIMIT ${page.limit}`);
    return result.rows.map((row: Row) => ({
      recordId: text(row.record_id),
      jobId: text(row.job_id),
      workerId: text(row.worker_id),
      submissionId: text(row.submission_id),
      approvedAt: at(row.approved_at),
      position: text(row.position),
      usage:
        row.record_type === "inventory_mutation"
          ? {
              recordType: "inventory_mutation",
              stockItemId: text(row.stock_item_id),
              locationId: text(row.location_id),
              quantity: text(row.quantity),
            }
          : {
              recordType: "equipment_usage_record",
              assetId: text(row.asset_id),
              durationMinutes: whole(row.duration_minutes),
            },
    }));
  },

  async listCorrectionCandidates(uow, page) {
    const after =
      page.after === null
        ? sql``
        : sql`AND (c.approved_at, c.correction_id) < (${page.after.approvedAt}::timestamptz, ${page.after.recordId}::uuid)`;
    const result = await uow.tx.execute(sql`
      SELECT c.correction_id, c.record_id, h.record_type, h.job_id, h.worker_id, h.submission_id,
             ${epoch(sql`c.approved_at`)} AS approved_at, ${micros(sql`c.approved_at`)} AS position,
             m.stock_item_id, m.location_id, c.corrected_quantity::text AS corrected_quantity,
             coalesce(p.corrected_quantity, m.quantity)::text AS previous_quantity
        FROM ${correctionRecords} AS c
        JOIN ${records} AS h ON h.company_id = c.company_id AND h.record_id = c.record_id
        LEFT JOIN ${inventoryMutations} AS m ON m.company_id = h.company_id AND m.record_id = h.record_id
        LEFT JOIN ${correctionRecords} AS p
          ON p.company_id = c.company_id AND p.record_id = c.record_id AND p.sequence = c.sequence - 1
       WHERE c.company_id = ${uow.context.companyId}
         AND c.approved_at < clock_timestamp() - interval '15 minutes' ${after}
       ORDER BY c.approved_at DESC, c.correction_id DESC
       LIMIT ${page.limit}`);
    return result.rows.map((row: Row) => ({
      correctionId: text(row.correction_id),
      recordId: text(row.record_id),
      recordType: text(row.record_type) as RecordType,
      jobId: text(row.job_id),
      workerId: row.worker_id === null ? null : text(row.worker_id),
      submissionId: text(row.submission_id),
      approvedAt: at(row.approved_at),
      position: text(row.position),
      stock:
        row.record_type === "inventory_mutation"
          ? {
              stockItemId: text(row.stock_item_id),
              locationId: text(row.location_id),
              previousQuantity: text(row.previous_quantity),
              correctedQuantity: text(row.corrected_quantity),
            }
          : null,
    }));
  },

  async sumJob(uow, jobId) {
    const { companyId } = uow.context;
    // A job with no records still answers the count of its waiting requests.
    const result = await uow.tx.execute(sql`
      SELECT r.record_type, r.currency, sum(coalesce(c.corrected_amount, r.amount))::text AS amount,
             NULL::int AS pending
        FROM ${records} AS r
        ${latest(sql`r`, sql`c`)}
       WHERE r.company_id = ${companyId} AND r.job_id = ${jobId}
       GROUP BY r.record_type, r.currency
      UNION ALL
      SELECT NULL, NULL, NULL, count(*)::int
        FROM ${correctionRequests} AS q
        JOIN ${records} AS r ON r.company_id = q.company_id AND r.record_id = q.record_id
       WHERE q.company_id = ${companyId} AND q.status = 'pending' AND r.job_id = ${jobId}`);
    return {
      sums: result.rows
        .filter((row: Row) => row.record_type !== null)
        .map((row: Row) => ({
          recordType: text(row.record_type) as RecordType,
          currency: text(row.currency),
          amount: text(row.amount),
        })),
      pendingRequests: whole(result.rows.find((row: Row) => row.record_type === null)?.pending),
    };
  },
};
