/**
 * One row in every table of `financial`, made by the helper in one transaction, and the schema of spec 3 typed from the
 * text (not read from the migrations).
 */
import { randomUUID } from 'node:crypto';
import type { Harness } from '../harness.ts';
import { endedShift } from '../phase4/seeds.ts';
import { insert } from '../phase4a/seeds.ts';
import type { Tx } from './seeds.ts';
import * as p5 from './seeds.ts';
import { seedWorld, type World } from './world.ts';

export interface Books {
  readonly w: World;
  /** W1, billable time lowered to half the worked time; exported. */
  readonly ts: { submissionId: string; recordId: string };
  /** W2, not exported. */
  readonly ts2: { submissionId: string; recordId: string };
  /** W1, voided. */
  readonly voided: string;
  /** W1's billable EUR cost with a receipt, and its client charge. */
  readonly expense: { submissionId: string; recordId: string; lineId: string };
  /** A direct cost of C1, and its client charge. */
  readonly direct: { submissionId: string; recordId: string; lineId: string };
  /** W1's report: two materials, one per-hour and one per-use equipment line. */
  readonly report: { submissionId: string; mutations: [string, string]; usage: [string, string] };
  readonly pendingRequest: string;
  readonly correctionId: string;
  readonly correctedRequest: string;
  readonly exportId: string;
  readonly payrollRecordId: string;
}

export const REPORT_LINES = (w: World) => ({
  stock: [{ itemId: w.items[0], quantity: '2' }, { itemId: w.items[1], quantity: '3' }],
  equipment: [{ assetId: w.assets[0], minutes: 90 }, { assetId: w.assets[1], minutes: 90 }],
});

export async function seedBooks(h: Harness): Promise<Books> {
  const w = await seedWorld(h);
  const shifts = [await endedShift(h, w), await endedShift(h, w, 'w2'), await endedShift(h, w), await endedShift(h, w)];
  const [c1, c2] = [w.ceo.userId, w.ceo2.userId];
  const company = w.companyId;
  return p5.committed(h, async (c) => {
    const approve = async (id: string) => {
      await p5.openSubmission(c, company, id, c2);
      await p5.approveSubmission(c, company, id, c2);
      return id;
    };
    const timesheet = async (i: number, more: p5.TimesheetMore = {}) => {
      const submissionId = await approve(await p5.pendingTimesheet(c, w, shifts[i]!, more));
      return { submissionId, recordId: await p5.timesheetEntry(c, company, submissionId) };
    };
    const cost = async (spec: Partial<p5.ExpenseSpec>) => {
      const submissionId = await approve(await p5.pendingExpense(c, { companyId: company, jobId: w.j1, submitterId: w.worker1.userId, billable: true, ...spec }));
      const recordId = await p5.expenseEntry(c, company, submissionId);
      return { submissionId, recordId, lineId: await p5.invoiceLine(c, company, submissionId, recordId) };
    };
    const ts = await timesheet(0, { billableSeconds: 1800 });
    const ts2 = await timesheet(1);
    const third = await timesheet(2);
    const expense = await cost({ currency: 'EUR', amount: '40.00', receipt: true });
    const direct = await cost({ submitterId: c1, directReason: 'Gate direct reason' });
    const reportId = await approve(await p5.pendingReport(c, shifts[3]!, REPORT_LINES(w)));
    const mutation = (lineNo: number) => p5.inventoryMutation(c, company, reportId, { lineNo, locationId: w.depot });
    const usage = (lineNo: number, costModel: 'per_hour' | 'per_use', costRate: string) =>
      p5.equipmentUsage(c, company, reportId, { lineNo, costModel, costRate });
    const report = {
      submissionId: reportId,
      mutations: [await mutation(1), await mutation(2)] as [string, string],
      usage: [await usage(1, 'per_hour', '3.00'), await usage(2, 'per_use', '9.00')] as [string, string],
    };
    const done = await p5.correct(c, { companyId: company, recordId: third.recordId, kind: 'void', requestedBy: c1, approvedBy: c1 });
    const pendingRequest = await p5.requestCorrection(c, { companyId: company, recordId: expense.recordId, kind: 'void', requestedBy: c1 });
    const paid = await p5.payrollExport(c, { companyId: company, createdBy: c1, recordIds: [ts.recordId] });
    return {
      w, ts, ts2, voided: third.recordId, expense, direct, report, pendingRequest,
      correctionId: done.correctionId, correctedRequest: done.requestId, exportId: paid.exportId, payrollRecordId: paid.payrollRecordIds[0]!,
    };
  });
}

/** Column `name:type`, `?` where it may be empty, `*` where section 3 states no type, `~` where nothing is said of emptiness. */
export const TABLES: Record<string, string> = {
  records: 'company_id:uuid record_id:uuid record_type:text job_id:uuid submission_id:uuid line_no:integer worker_id:uuid? submitted_by:uuid is_direct:boolean amount:numeric(30,2) currency:text status:text approved_by:uuid approved_at:timestamptz',
  timesheet_entries: 'company_id:uuid record_id:uuid record_type:text~ shift_id:uuid started_at:timestamptz ended_at:timestamptz work_date:date break_minutes:* worked_seconds:* billable_seconds:* rate:numeric(10,2) rate_source:text classification:text pm_closed:boolean billable_adjustment_reason:text?',
  expense_entries: 'company_id:uuid record_id:uuid record_type:text~ category:text date_incurred:date description:text billable_to_client:boolean receipt_file_id:uuid? receipt_override_reason:text? direct_reason:text?',
  inventory_mutations: 'company_id:uuid record_id:uuid record_type:text~ stock_item_id:uuid quantity:numeric(12,3) unit:text location_id:uuid unit_cost:numeric(12,4)',
  equipment_usage_records: 'company_id:uuid record_id:uuid record_type:text~ asset_id:uuid duration_minutes:bigint cost_model:text cost_rate:numeric(10,2)',
  invoice_line_items: 'company_id:uuid record_id:uuid record_type:text~ source_record_id:uuid description:text inclusion_status:text',
  correction_requests: 'company_id:uuid request_id:uuid record_id:uuid kind:text reason:text new_quantity:numeric(19,3)? new_worked_seconds:integer? new_unit_value:numeric(12,4)? new_amount:numeric(30,2)? new_category:text? new_date_incurred:date? new_description:text? base_sequence:integer requested_by:uuid requested_at:timestamptz status:text decided_by:uuid? decided_at:timestamptz? decision_note:text? decided_xact:xid8?',
  correction_records: 'company_id:uuid correction_id:uuid request_id:uuid record_id:uuid sequence:integer kind:text job_id:uuid currency:text previous_amount:numeric(30,2) corrected_amount:numeric(30,2) delta:numeric(30,2)~ corrected_quantity:numeric(19,3)? corrected_unit_value:numeric(12,4)? corrected_worked_seconds:integer? corrected_category:text? corrected_date_incurred:date? corrected_description:text? approved_by:uuid approved_at:timestamptz created_xact:xid8',
  payroll_exports: 'company_id:uuid export_id:uuid period_start:date period_end:date created_by:uuid created_at:timestamptz created_xact:xid8',
  payroll_records: 'company_id:uuid payroll_record_id:uuid export_id:uuid worker_id:uuid classification:text worked_seconds:bigint billable_seconds:bigint gross_value:numeric(30,2) entry_count:*',
  payroll_record_entries: 'company_id:uuid record_id:uuid payroll_record_id:uuid worked_seconds:* billable_seconds:* gross_value:* correction_sequence:*',
};
export const NAMES = Object.keys(TABLES);
export const KINDS = ['timesheet_entries', 'expense_entries', 'inventory_mutations', 'equipment_usage_records', 'invoice_line_items'];
export const columnsOf = (table: string) => TABLES[table]!.split(' ').map((c) => c.slice(0, c.indexOf(':')));

export type Row = Record<string, unknown>;
export const TYPE_OF: Record<string, string> = {
  timesheet_entries: 'timesheet_entry', expense_entries: 'expense_entry', inventory_mutations: 'inventory_mutation',
  equipment_usage_records: 'equipment_usage_record', invoice_line_items: 'invoice_line_item',
};

/** A row the table accepts, then one fact changed. The triggers are off: only the constraint may answer. */
export function rowOf(b: Books, table: string, recordId: string): Row {
  const { w } = b;
  const company_id = w.companyId;
  switch (table) {
    case 'records': return { company_id, record_id: recordId, record_type: 'inventory_mutation', job_id: w.j1, submission_id: b.report.submissionId, line_no: 9, worker_id: w.worker1.userId, submitted_by: w.worker1.userId, is_direct: false, amount: '1', currency: 'GBP', approved_by: w.ceo.userId, approved_at: new Date().toISOString() };
    case 'timesheet_entries': return { company_id, record_id: recordId, shift_id: randomUUID(), started_at: '2026-01-05T08:00:00Z', ended_at: '2026-01-05T09:00:00Z', work_date: '2026-01-05', break_minutes: 0, worked_seconds: 3600, billable_seconds: 3600, rate: '18.00', rate_source: 'worker_profile', classification: 'employee', pm_closed: false };
    case 'expense_entries': return { company_id, record_id: recordId, category: 'travel', date_incurred: '2026-01-05', description: 'd', billable_to_client: false };
    case 'inventory_mutations': return { company_id, record_id: recordId, stock_item_id: w.items[0], quantity: '1', unit: 'box', location_id: w.depot, unit_cost: '1' };
    case 'equipment_usage_records': return { company_id, record_id: recordId, asset_id: w.assets[0], duration_minutes: 1, cost_model: 'per_hour', cost_rate: '1' };
    case 'invoice_line_items': return { company_id, record_id: recordId, source_record_id: b.expense.recordId, description: 'd' };
    case 'correction_requests': return { company_id, request_id: recordId, record_id: b.ts2.recordId, kind: 'void', reason: 'Gate correction reason', base_sequence: 0, requested_by: w.ceo.userId };
    case 'correction_records': return { company_id, correction_id: recordId, request_id: b.pendingRequest, record_id: b.ts2.recordId, sequence: 7, kind: 'void', job_id: w.j1, currency: 'GBP', previous_amount: '1', corrected_amount: '0', approved_by: w.ceo.userId, approved_at: new Date().toISOString() };
    case 'payroll_exports': return { company_id, export_id: recordId, period_start: '2026-01-01', period_end: '2026-01-31', created_by: w.ceo.userId };
    case 'payroll_record_entries': return { company_id };
    default: return { company_id, payroll_record_id: recordId, export_id: b.exportId, worker_id: w.worker2.userId, classification: 'employee', worked_seconds: 1, billable_seconds: 1, gross_value: '1', entry_count: 1 };
  }
}
/** The template row with `change`, the triggers off: only a constraint may answer. A kind row gets a header first. */
export async function insertBare(client: Tx, b: Books, table: string, change: Row = {}): Promise<void> {
  const id = randomUUID();
  for (const t of new Set(['records', table])) await client.query(`ALTER TABLE financial.${t} DISABLE TRIGGER USER`);
  if (KINDS.includes(table)) {
    const line_no = table === 'inventory_mutations' || table === 'equipment_usage_records' ? 9 : 0;
    await insert(client, 'financial.records', { ...rowOf(b, 'records', id), record_type: TYPE_OF[table], line_no });
  }
  await insert(client, `financial.${table}`, { ...rowOf(b, table, id), ...change });
}
