/**
 * The owner-side seed helper (spec docs/backend/phases/PHASE-5-financial-normalization.md 9.1, shared with Phase 4a's
 * tests, 11.2): a submission with its content, its approval, then header and kind rows that match it, all in the
 * caller's ONE transaction; for a correction a request, its approval and the correction record; a payroll export.
 *
 * Every function takes a client and plain ids, so that any phase's scene can use it. `h.ownerQuery` is never called
 * inside a transaction: seed shifts, items, locations and assets first.
 *
 * Record rows are copied from the frozen `review` rows with `INSERT … SELECT` (3.9, "Copied in SQL": a JavaScript date
 * drops microseconds). `over` replaces one copied column with a value: how a row breaks exactly one rule.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { Harness } from '../harness.ts';
import { committed, insertRow, insertTimesheet, type SeededShift, type Values } from '../phase4/seeds.ts';
import type { Scene } from '../phase4/app.ts';
import { insert } from '../phase4a/seeds.ts';

export { committed };
export type Tx = pg.PoolClient;

// ---------------------------------------------------------------------------
// Submissions (schema `review`)
// ---------------------------------------------------------------------------

export interface TimesheetMore {
  /** Billable time lowered while pending, with its reason: it then differs from worked time (D-47). */
  readonly billableSeconds?: number;
  readonly reason?: string;
}
export async function pendingTimesheet(c: Tx, scene: Scene, shift: SeededShift, more: TimesheetMore = {}): Promise<string> {
  const id = await insertTimesheet(c, scene, shift);
  if (more.billableSeconds !== undefined) await lowerBillable(c, shift.companyId, id, more.billableSeconds, more.reason);
  return id;
}
/** Only in the transaction that approves: the database asks at commit. */
export const lowerBillable = (c: Tx, companyId: string, id: string, seconds: number, reason = 'Gate billable reason') =>
  c.query(
    `UPDATE review.timesheet_pricing SET billable_seconds = $3, billable_adjustment_reason = $4 WHERE company_id = $1 AND submission_id = $2`,
    [companyId, id, seconds, reason],
  );
export const overrideReceipt = (c: Tx, companyId: string, id: string, reason: string) =>
  c.query('UPDATE review.expense_submissions SET receipt_override_reason = $3 WHERE company_id = $1 AND submission_id = $2', [companyId, id, reason]);

export interface ExpenseSpec {
  readonly companyId: string;
  readonly jobId: string;
  readonly submitterId: string;
  /** A leaver's cost entered again (D-36): their id, and the rejected original. */
  readonly workOf?: string;
  readonly rejectedRef?: string;
  /** A direct cost (D-48) has a reason. */
  readonly directReason?: string;
  readonly amount?: string;
  readonly currency?: string;
  readonly category?: string;
  readonly dateIncurred?: string;
  readonly description?: string;
  readonly billable?: boolean;
  /** An uploaded receipt, or the reason there is none (which only the approval's transaction may write). */
  readonly receipt?: true;
  readonly overrideReason?: string;
}
export async function pendingExpense(c: Tx, e: ExpenseSpec): Promise<string> {
  const id = randomUUID();
  await insertRow(c, 'submissions', {
    company_id: e.companyId, submission_id: id, submission_type: 'expense', job_id: e.jobId, submitter_id: e.submitterId, requires_ceo: false,
    work_of: e.workOf, rejected_submission_ref: e.rejectedRef, is_direct: e.directReason === undefined ? undefined : true,
  });
  await insertRow(c, 'expense_submissions', {
    company_id: e.companyId, submission_id: id, amount: e.amount ?? '12.50', currency: e.currency ?? 'GBP', category: e.category ?? 'travel',
    date_incurred: e.dateIncurred ?? '2026-01-05', description: e.description ?? 'Gate expense', billable_to_client: e.billable ?? false,
    direct_reason: e.directReason,
  });
  if (e.receipt) {
    const fileId = randomUUID();
    await insertRow(c, 'files', {
      company_id: e.companyId, file_id: fileId, submission_id: id, purpose: 'receipt', position: 1, content_type: 'image/jpeg',
      byte_size: 1000, uploaded_by: e.submitterId,
    });
    await c.query('UPDATE review.files SET storage_key = $3, uploaded_at = clock_timestamp() WHERE company_id = $1 AND file_id = $2', [
      e.companyId, fileId, `${e.companyId}/files/${randomUUID()}`,
    ]);
  }
  if (e.overrideReason !== undefined) await overrideReceipt(c, e.companyId, id, e.overrideReason);
  return id;
}

export interface ReportSpec {
  /** The submission's id, where an event already names it (11.2). */
  readonly id?: string;
  readonly workOf?: string;
  readonly rejectedRef?: string;
  /** Sent by someone else than the shift's worker (a re-entry). */
  readonly submitterId?: string;
  readonly stock?: ReadonlyArray<{ itemId: string; quantity: string; unit?: string }>;
  readonly equipment?: ReadonlyArray<{ assetId: string; minutes: number }>;
}
export async function pendingReport(c: Tx, shift: SeededShift, r: ReportSpec = {}): Promise<string> {
  const id = r.id ?? randomUUID();
  const company_id = shift.companyId;
  await insertRow(c, 'submissions', {
    company_id, submission_id: id, submission_type: 'report', job_id: shift.jobId, submitter_id: r.submitterId ?? shift.workerId,
    shift_id: shift.shiftId, requires_ceo: false, work_of: r.workOf, rejected_submission_ref: r.rejectedRef,
  });
  await insertRow(c, 'report_submissions', { company_id, submission_id: id, work_summary: 'Gate work summary' });
  for (const [i, line] of (r.stock ?? []).entries()) {
    await insertRow(c, 'report_stock_lines', {
      company_id, submission_id: id, line_no: i + 1, stock_item_id: line.itemId, quantity: line.quantity, unit: line.unit ?? 'box',
    });
  }
  for (const [i, line] of (r.equipment ?? []).entries()) {
    await insertRow(c, 'report_equipment_lines', { company_id, submission_id: id, line_no: i + 1, asset_id: line.assetId, duration_minutes: line.minutes });
  }
  return id;
}

export const openSubmission = (c: Tx, companyId: string, id: string, by: string) =>
  c.query(`UPDATE review.submissions SET opened_at = clock_timestamp(), opened_by = $3 WHERE company_id = $1 AND submission_id = $2`, [companyId, id, by]);

/** A statement of its own after the opening: the rule reads what was opened before the update. */
export const approveSubmission = (c: Tx, companyId: string, id: string, by: string, decidedAt?: string) =>
  c.query(
    `UPDATE review.submissions SET status = 'approved', decided_by = $3, decided_at = coalesce($4::timestamptz, clock_timestamp())
      WHERE company_id = $1 AND submission_id = $2`,
    [companyId, id, by, decidedAt ?? null],
  );
export async function rejectSubmission(c: Tx, companyId: string, id: string, by: string): Promise<void> {
  await c.query(
    `UPDATE review.submissions SET status = 'rejected', decided_by = $3, decided_at = clock_timestamp() WHERE company_id = $1 AND submission_id = $2`,
    [companyId, id, by],
  );
  await insertRow(c, 'rejections', { company_id: companyId, submission_id: id, reason: 'Gate rejection reason' });
}

// ---------------------------------------------------------------------------
// A child before its parent (3.9)
// ---------------------------------------------------------------------------

export type Statement = readonly [sql: string, params: unknown[]];
/** The statements a helper would run, without running them. */
export async function statementsOf(write: (c: Tx) => Promise<unknown>): Promise<Statement[]> {
  const statements: Statement[] = [];
  const recorder = {
    query: async (sql: string, params: unknown[] = []) => {
      statements.push([sql, params]);
      return { rows: [] };
    },
  };
  await write(recorder as unknown as Tx);
  return statements;
}
/**
 * One statement: the child in a data-modifying `WITH`, then the parent, which reads it and so runs after it. A key is
 * asked only at the end of the statement. `parent` is an `INSERT … SELECT … WHERE …`.
 */
export function childFirst(c: Tx, child: Statement, parent: Statement) {
  const [childSql, childParams] = child;
  const [sql, params] = parent;
  const shifted = sql.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + childParams.length}`);
  return c.query(`WITH child AS (${childSql} RETURNING 1) ${shifted} AND EXISTS (SELECT 1 FROM child)`, [...childParams, ...params]);
}

// ---------------------------------------------------------------------------
// Records (schema `financial`, 3.2 and 3.3)
// ---------------------------------------------------------------------------

export type RecordType = 'timesheet_entry' | 'expense_entry' | 'inventory_mutation' | 'equipment_usage_record' | 'invoice_line_item';
export const KIND_TABLE: Record<RecordType, string> = {
  timesheet_entry: 'timesheet_entries', expense_entry: 'expense_entries', inventory_mutation: 'inventory_mutations',
  equipment_usage_record: 'equipment_usage_records', invoice_line_item: 'invoice_line_items',
};

export interface RecordOver {
  readonly recordId?: string;
  readonly header?: Values;
  readonly kind?: Values;
}

/** `INSERT INTO table (…) SELECT … FROM …`, with `over` taking the place of the copied expression. */
async function insertSelect(c: Tx, table: string, columns: Record<string, string>, from: string, params: unknown[], over: Values = {}): Promise<void> {
  const all = [...params];
  const merged: Record<string, string> = { ...columns };
  for (const [column, value] of Object.entries(over)) {
    all.push(value);
    merged[column] = `$${all.length}`;
  }
  const names = Object.keys(merged);
  const sql = `INSERT INTO financial.${table} (${names.join(', ')}) SELECT ${names.map((n) => merged[n]).join(', ')} FROM ${from}`;
  // PostgreSQL refuses a bound parameter the statement never names: keep those it does, renumbered.
  const used = [...new Set([...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  await c.query(sql.replace(/\$(\d+)/g, (_, n) => `$${used.indexOf(Number(n)) + 1}`), used.map((n) => all[n - 1]));
}

const AUTHOR = 'coalesce(s.work_of, s.submitter_id)';
const headerColumns = (type: RecordType, amount: string, currency: string, lineNo = 0): Record<string, string> => ({
  company_id: 's.company_id', record_id: '$3::uuid', record_type: `'${type}'`, job_id: 's.job_id', submission_id: 's.submission_id',
  line_no: String(lineNo), worker_id: `CASE WHEN s.is_direct THEN NULL ELSE ${AUTHOR} END`, amount, currency,
  approved_by: 's.decided_by', approved_at: 's.decided_at',
});
const childColumns = (columns: Record<string, string>) => ({ company_id: 's.company_id', record_id: '$3::uuid', ...columns });
const WHERE = 'WHERE s.company_id = $1 AND s.submission_id = $2';

async function record(
  c: Tx, type: RecordType, companyId: string, submissionId: string, from: string,
  amount: string, currency: string, lineNo: number, kind: Record<string, string>, over: RecordOver, more: unknown[] = [],
): Promise<string> {
  const id = over.recordId ?? randomUUID();
  const params = [companyId, submissionId, id, ...more];
  await insertSelect(c, 'records', headerColumns(type, amount, currency, lineNo), from, params, over.header);
  await insertSelect(c, KIND_TABLE[type], childColumns(kind), from, params, over.kind);
  return id;
}

const TIMESHEET_FROM = `review.submissions s JOIN review.timesheet_submissions t USING (company_id, submission_id)
  JOIN review.timesheet_pricing p USING (company_id, submission_id) ${WHERE}`;
export const TIMESHEET_COLUMNS: Record<string, string> = {
  shift_id: 's.shift_id', started_at: 't.started_at', ended_at: 't.ended_at', work_date: `(t.started_at AT TIME ZONE 'Europe/London')::date`,
  break_minutes: 't.break_minutes', worked_seconds: 'p.worked_seconds', billable_seconds: 'p.billable_seconds', rate: 'p.rate',
  rate_source: 'p.rate_source', pm_closed: 't.pm_closed', billable_adjustment_reason: 'p.billable_adjustment_reason',
  classification: `(SELECT w.classification FROM operational.worker_profiles w WHERE w.company_id = s.company_id AND w.user_id = ${AUTHOR})`,
};
export const timesheetEntry = (c: Tx, companyId: string, submissionId: string, over: RecordOver = {}) =>
  record(c, 'timesheet_entry', companyId, submissionId, TIMESHEET_FROM, 'p.gross_value', 'p.rate_currency', 0, TIMESHEET_COLUMNS, over);

const EXPENSE_FROM = `review.submissions s JOIN review.expense_submissions e USING (company_id, submission_id) ${WHERE}`;
export const expenseEntry = (c: Tx, companyId: string, submissionId: string, over: RecordOver = {}) =>
  record(c, 'expense_entry', companyId, submissionId, EXPENSE_FROM, 'e.amount', 'e.currency', 0, {
    category: 'e.category', date_incurred: 'e.date_incurred', description: 'e.description', billable_to_client: 'e.billable_to_client',
    receipt_file_id: `(SELECT f.file_id FROM review.files f WHERE f.company_id = s.company_id AND f.submission_id = s.submission_id AND f.purpose = 'receipt')`,
    receipt_override_reason: 'e.receipt_override_reason', direct_reason: 'e.direct_reason',
  }, over);
export const invoiceLine = (c: Tx, companyId: string, submissionId: string, sourceRecordId: string, over: RecordOver = {}) =>
  record(c, 'invoice_line_item', companyId, submissionId, EXPENSE_FROM, 'e.amount', 'e.currency', 0,
    { source_record_id: '$4::uuid', description: 'e.description' }, over, [sourceRecordId]);

const lineFrom = (table: string) =>
  `review.submissions s JOIN review.${table} l USING (company_id, submission_id) ${WHERE} AND l.line_no = $4::int`;
export const inventoryMutation = (c: Tx, companyId: string, submissionId: string, line: { lineNo: number; locationId: string; unitCost?: string }, over: RecordOver = {}) =>
  record(c, 'inventory_mutation', companyId, submissionId, lineFrom('report_stock_lines'), 'round(l.quantity * $6::numeric, 2)', `'GBP'`, line.lineNo,
    { stock_item_id: 'l.stock_item_id', quantity: 'l.quantity', unit: 'l.unit', location_id: '$5::uuid', unit_cost: '$6::numeric' },
    over, [line.lineNo, line.locationId, line.unitCost ?? '2.5000']);
export const equipmentUsage = (c: Tx, companyId: string, submissionId: string, line: { lineNo: number; costModel?: 'per_hour' | 'per_use'; costRate?: string }, over: RecordOver = {}) =>
  record(c, 'equipment_usage_record', companyId, submissionId, lineFrom('report_equipment_lines'),
    `CASE WHEN $5::text = 'per_hour' THEN round(l.duration_minutes * $6::numeric / 60, 2) ELSE $6::numeric END`, `'GBP'`, line.lineNo,
    { asset_id: 'l.asset_id', duration_minutes: 'l.duration_minutes', cost_model: '$5::text', cost_rate: '$6::numeric' },
    over, [line.lineNo, line.costModel ?? 'per_hour', line.costRate ?? '3.00']);

// ---------------------------------------------------------------------------
// Corrections (3.4, 3.5)
// ---------------------------------------------------------------------------

export interface RequestSpec {
  readonly companyId: string;
  readonly recordId: string;
  readonly kind: 'void' | 'adjustment';
  readonly requestedBy: string;
  readonly baseSequence?: number;
  readonly reason?: string;
  /** Any of the `new_*` columns of 3.4. */
  readonly values?: Values;
}
export async function requestCorrection(c: Tx, r: RequestSpec): Promise<string> {
  const id = randomUUID();
  await insert(c, 'financial.correction_requests', {
    company_id: r.companyId, request_id: id, record_id: r.recordId, kind: r.kind, reason: r.reason ?? 'Gate correction reason',
    base_sequence: r.baseSequence ?? 0, requested_by: r.requestedBy, ...r.values,
  });
  return id;
}
export const decideRequest = (c: Tx, companyId: string, requestId: string, by: string, status: 'approved' | 'rejected' = 'approved') =>
  c.query(
    `UPDATE financial.correction_requests SET status = $4, decided_by = $3, decided_at = clock_timestamp(),
       decision_note = CASE WHEN $4 = 'rejected' THEN 'Gate decision note' END WHERE company_id = $1 AND request_id = $2`,
    [companyId, requestId, by, status],
  );

/** The record as it stands (3.5): the highest sequence, else the record itself. */
const STATE = `
  SELECT q.company_id, q.request_id, q.record_id, q.kind, q.base_sequence, r.job_id, r.currency, r.record_type, q.decided_by, q.decided_at,
         q.new_quantity, q.new_worked_seconds, q.new_unit_value, q.new_amount, q.new_category, q.new_date_incurred, q.new_description,
         CASE WHEN last.correction_id IS NULL THEN r.amount ELSE last.corrected_amount END AS amount,
         CASE WHEN last.correction_id IS NULL THEN coalesce(t.billable_seconds::numeric, m.quantity, u.duration_minutes::numeric) ELSE last.corrected_quantity END AS quantity,
         CASE WHEN last.correction_id IS NULL THEN coalesce(t.rate, m.unit_cost, u.cost_rate) ELSE last.corrected_unit_value END AS unit_value,
         CASE WHEN last.correction_id IS NULL THEN t.worked_seconds ELSE last.corrected_worked_seconds END AS worked,
         coalesce(last.corrected_category, e.category) AS category, coalesce(last.corrected_date_incurred, e.date_incurred) AS date_incurred,
         coalesce(last.corrected_description, e.description) AS description, u.cost_model
    FROM financial.correction_requests q
    JOIN financial.records r USING (company_id, record_id)
    LEFT JOIN financial.timesheet_entries t USING (company_id, record_id)
    LEFT JOIN financial.inventory_mutations m USING (company_id, record_id)
    LEFT JOIN financial.equipment_usage_records u USING (company_id, record_id)
    LEFT JOIN financial.expense_entries e USING (company_id, record_id)
    LEFT JOIN LATERAL (SELECT * FROM financial.correction_records x
                        WHERE x.company_id = q.company_id AND x.record_id = q.record_id ORDER BY x.sequence DESC LIMIT 1) last ON true
   WHERE q.company_id = $1 AND q.request_id = $2`;
const NEXT_WORKED = 'coalesce(c.new_worked_seconds, c.worked)';
/** 3.9: an adjustment that raises worked time, states no billable time, and finds the two equal, takes billable with it. */
const NEXT_QUANTITY = `CASE WHEN c.new_quantity IS NULL AND c.record_type = 'timesheet_entry' AND c.new_worked_seconds > c.worked AND c.quantity = c.worked
  THEN c.new_worked_seconds::numeric ELSE coalesce(c.new_quantity, c.quantity) END`;
const NEXT_UNIT = 'coalesce(c.new_unit_value, c.unit_value)';
const ADJUSTED_AMOUNT = `CASE c.record_type
  WHEN 'timesheet_entry' THEN round(${NEXT_UNIT} * ${NEXT_WORKED} / 3600, 2)
  WHEN 'inventory_mutation' THEN round((${NEXT_QUANTITY}) * ${NEXT_UNIT}, 2)
  WHEN 'equipment_usage_record' THEN CASE WHEN c.cost_model = 'per_hour' THEN round((${NEXT_QUANTITY}) * ${NEXT_UNIT} / 60, 2) ELSE ${NEXT_UNIT} END
  ELSE coalesce(c.new_amount, c.amount) END`;
const voided = (value: string, column: string) => `CASE WHEN c.kind = 'void' THEN ${value} ELSE ${column} END`;
const expenseOnly = (column: string) => `CASE WHEN c.record_type = 'expense_entry' THEN ${column} END`;

export const CORRECTION_COLUMNS: Record<string, string> = {
  company_id: 'c.company_id', correction_id: '$3::uuid', request_id: 'c.request_id', record_id: 'c.record_id', sequence: 'c.base_sequence + 1',
  kind: 'c.kind', job_id: 'c.job_id', currency: 'c.currency', previous_amount: 'c.amount', corrected_amount: voided('0', ADJUSTED_AMOUNT),
  corrected_quantity: voided('CASE WHEN c.quantity IS NOT NULL THEN 0 END', NEXT_QUANTITY),
  corrected_unit_value: voided('c.unit_value', NEXT_UNIT), corrected_worked_seconds: voided('CASE WHEN c.worked IS NOT NULL THEN 0 END', NEXT_WORKED),
  corrected_category: expenseOnly('coalesce(c.new_category, c.category)'),
  corrected_date_incurred: expenseOnly('coalesce(c.new_date_incurred, c.date_incurred)'),
  corrected_description: expenseOnly('coalesce(c.new_description, c.description)'),
  approved_by: 'c.decided_by', approved_at: 'c.decided_at',
};
export async function correctionRecord(c: Tx, companyId: string, requestId: string, over: Values = {}): Promise<string> {
  const id = randomUUID();
  await insertSelect(c, 'correction_records', CORRECTION_COLUMNS, `(${STATE}) c`, [companyId, requestId, id], over);
  return id;
}
export const setRecordStatus = (c: Tx, companyId: string, recordId: string, status: 'normalized' | 'voided' | 'adjusted') =>
  c.query('UPDATE financial.records SET status = $3 WHERE company_id = $1 AND record_id = $2', [companyId, recordId, status]);

/** Request, approval, correction record and status: one whole approved correction. */
export async function correct(c: Tx, r: RequestSpec & { approvedBy: string }): Promise<{ requestId: string; correctionId: string }> {
  const requestId = await requestCorrection(c, r);
  await decideRequest(c, r.companyId, requestId, r.approvedBy);
  const correctionId = await correctionRecord(c, r.companyId, requestId);
  await setRecordStatus(c, r.companyId, r.recordId, r.kind === 'void' ? 'voided' : 'adjusted');
  return { requestId, correctionId };
}

// ---------------------------------------------------------------------------
// Payroll (3.6)
// ---------------------------------------------------------------------------

const CURRENT_ENTRY = `
  SELECT r.company_id, r.record_id, r.worker_id, t.classification,
         CASE WHEN last.correction_id IS NULL THEN t.worked_seconds ELSE last.corrected_worked_seconds END AS worked_seconds,
         CASE WHEN last.correction_id IS NULL THEN t.billable_seconds ELSE last.corrected_quantity::bigint END AS billable_seconds,
         CASE WHEN last.correction_id IS NULL THEN r.amount ELSE last.corrected_amount END AS gross_value,
         coalesce(last.sequence, 0) AS correction_sequence
    FROM financial.records r JOIN financial.timesheet_entries t USING (company_id, record_id)
    LEFT JOIN LATERAL (SELECT * FROM financial.correction_records x
                        WHERE x.company_id = r.company_id AND x.record_id = r.record_id ORDER BY x.sequence DESC LIMIT 1) last ON true
   WHERE r.company_id = $1 AND r.record_id = ANY($2::uuid[])`;

export interface ExportSpec {
  readonly companyId: string;
  readonly createdBy: string;
  readonly recordIds: readonly string[];
  readonly periodStart?: string;
  readonly periodEnd?: string;
}
export async function payrollExport(c: Tx, e: ExportSpec): Promise<{ exportId: string; payrollRecordIds: string[] }> {
  const exportId = randomUUID();
  await insert(c, 'financial.payroll_exports', {
    company_id: e.companyId, export_id: exportId, period_start: e.periodStart ?? '2026-01-01', period_end: e.periodEnd ?? '2030-01-01',
    created_by: e.createdBy,
  });
  const groups = await c.query<{ worker_id: string; classification: string }>(
    `SELECT DISTINCT worker_id, classification FROM (${CURRENT_ENTRY}) x ORDER BY 1, 2`, [e.companyId, e.recordIds]);
  const payrollRecordIds: string[] = [];
  for (const g of groups.rows) {
    const id = randomUUID();
    const mine = `(${CURRENT_ENTRY}) x WHERE x.worker_id = $3 AND x.classification = $4`;
    const params = [e.companyId, e.recordIds, g.worker_id, g.classification];
    await c.query(
      `INSERT INTO financial.payroll_records (company_id, payroll_record_id, export_id, worker_id, classification, worked_seconds, billable_seconds, gross_value, entry_count)
       SELECT $1, $5, $6, $3, $4, sum(worked_seconds), sum(billable_seconds), sum(gross_value), count(*) FROM ${mine}`,
      [...params, id, exportId],
    );
    await c.query(
      `INSERT INTO financial.payroll_record_entries (company_id, record_id, payroll_record_id, worked_seconds, billable_seconds, gross_value, correction_sequence)
       SELECT $1, record_id, $5, worked_seconds, billable_seconds, gross_value, correction_sequence FROM ${mine}`,
      [...params, id],
    );
    payrollRecordIds.push(id);
  }
  return { exportId, payrollRecordIds };
}

// ---------------------------------------------------------------------------
// Assets for report lines (Phase 4a 3.5)
// ---------------------------------------------------------------------------

export async function seedUsedAsset(h: Harness, companyId: string, by: string): Promise<string> {
  const id = randomUUID();
  await committed(h, async (c) => {
    await insert(c, 'inventory.assets', {
      company_id: companyId, asset_id: id, name: 'Seeded asset', asset_type: 'security_equipment', status: 'available', created_by: by,
    });
    await insert(c, 'inventory.asset_rates', {
      company_id: companyId, rate_id: randomUUID(), asset_id: id, cost_model: 'per_hour', cost_rate: '3.00', currency: 'GBP', set_by: by,
    });
  });
  return id;
}
