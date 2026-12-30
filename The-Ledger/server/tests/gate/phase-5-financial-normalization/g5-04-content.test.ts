/**
 * G5-04 and 09: content is immutable, nobody corrects their own record, and no row names another company's (spec
 * docs/backend/phases/PHASE-5-financial-normalization.md 3.9, 4.3, 9.2; invariants 2, 3, 24; D-36, D-49).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { asRole } from '../../support/phase1/db-outcome.ts';
import { endedShift } from '../../support/phase4/seeds.ts';
import { atEnd, broke, byGrant, byTrigger, trial } from '../../support/phase4a/db.ts';
import { columnsOf, insertBare, NAMES, seedBooks, type Books } from '../../support/phase5/books.ts';
import * as p5 from '../../support/phase5/seeds.ts';

let h: Harness;
let b: Books;
let other: Books;
/** A rejected cost of W1 entered again by P1: the record's worker is W1, its sender P1. */
let again: { recordId: string; lineId: string };

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  b = await seedBooks(h);
  other = await seedBooks(h);
  const { w } = b;
  const company = w.companyId;
  again = await p5.committed(h, async (c) => {
    const base = { companyId: company, jobId: w.j1, billable: true };
    const first = await p5.pendingExpense(c, { ...base, submitterId: w.worker1.userId });
    await p5.openSubmission(c, company, first, w.ceo.userId);
    await p5.rejectSubmission(c, company, first, w.ceo.userId);
    const id = await p5.pendingExpense(c, { ...base, submitterId: w.pm1.userId, workOf: w.worker1.userId, rejectedRef: first });
    await p5.openSubmission(c, company, id, w.ceo.userId);
    await p5.approveSubmission(c, company, id, w.ceo.userId);
    const recordId = await p5.expenseEntry(c, company, id);
    return { recordId, lineId: await p5.invoiceLine(c, company, id, recordId) };
  });
});
afterAll(async () => {
  await h?.close();
});

/** A value that differs from the column's own, by its type. */
const CHANGED: Record<string, (column: string) => string> = {
  uuid: () => 'gen_random_uuid()',
  text: (c) => `coalesce(${c}, '') || 'x'`,
  int4: (c) => `coalesce(${c}, 0) + 1`,
  int8: (c) => `coalesce(${c}, 0) + 1`,
  numeric: (c) => `coalesce(${c}, 0) + 1`,
  bool: (c) => `NOT ${c}`,
  date: (c) => `coalesce(${c}, current_date) + 1`,
  timestamptz: (c) => `coalesce(${c}, now()) + interval '1 second'`,
  xid8: () => 'pg_current_xact_id()',
};

describe('G5-04 no content changes', () => {
  it.each(NAMES)('G5-04: an UPDATE of any column of financial.%s is refused to the app by grant and to the owner by trigger', async (table) => {
    const columns = (await h.ownerQuery<{ name: string; type: string }>(
      `SELECT a.attname AS name, t.typname AS type FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid
        WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''`, [`financial.${table}`],
    )).rows;
    expect(columns.length).toBeGreaterThan(0);
    const appMay = table === 'records' ? ['status'] : table === 'correction_requests' ? ['status', 'decided_by', 'decided_at', 'decision_note'] : [];
    const rule = table === 'records' ? 'records_status_only' : table === 'correction_requests' ? 'correction_requests_rules' : `${table}_no_update`;
    for (const { name, type } of columns.filter((c) => columnsOf(table).includes(c.name))) {
      const statement = `UPDATE financial.${table} SET ${name} = ${CHANGED[type]!(name)}`;
      if (!appMay.includes(name)) byGrant(await asRole(h, 'ledger_app', statement), `app ${table}.${name}`);
      // `status` is the one content column the rules let change, and only as G5-04's next test says.
      if (table === 'correction_requests' && appMay.includes(name)) continue;
      byTrigger(await trial(h, (c) => c.query(statement)), rule, `owner ${table}.${name}`);
    }
  });

  const asApp = (work: (c: p5.Tx) => Promise<unknown>) =>
    atEnd(h, async (c) => {
      await c.query('SET LOCAL ROLE ledger_app');
      await work(c);
    });

  it('G5-04: the app sets no status without a correction, and changes no request’s content or decision', async () => {
    const { w } = b;
    for (const status of ['voided', 'adjusted'] as const) {
      byTrigger(await asApp((c) => p5.setRecordStatus(c, w.companyId, b.ts.recordId, status)), 'records_status_only', status);
    }
    byGrant(await asRole(h, 'ledger_app', `UPDATE financial.correction_requests SET reason = 'Another reason here'`), 'content');
    byTrigger(await asApp((c) => p5.decideRequest(c, w.companyId, b.correctedRequest, w.ceo2.userId, 'rejected')), 'correction_requests_rules', 'decided twice');
    byTrigger(await asApp((c) => c.query(`UPDATE financial.correction_requests SET decision_note = 'Another decision note' WHERE request_id = $1`, [b.correctedRequest])),
      'correction_requests_rules', 'a note after the decision');
    // The twin: a pending one is rejected once.
    expect(await asApp((c) => p5.decideRequest(c, w.companyId, b.pendingRequest, w.ceo.userId, 'rejected'))).toEqual({ ok: true });
  });

  /** A request by one, decided by another, its correction record and status, as the app. */
  const chain = (recordId: string, requestedBy: string, decidedBy: string, over: Record<string, unknown> = {}) =>
    asApp(async (c) => {
      const { companyId } = b.w;
      const requestId = await p5.requestCorrection(c, { companyId, recordId, kind: 'void', requestedBy });
      await p5.decideRequest(c, companyId, requestId, decidedBy);
      await p5.correctionRecord(c, companyId, requestId, over);
      await p5.setRecordStatus(c, companyId, recordId, 'voided');
    });

  it('G5-04: the record’s own worker requests, decides and approves no correction of it, and its sender requests none (D-36)', async () => {
    const { w } = b;
    const [c1, worker, sender] = [w.ceo.userId, w.worker1.userId, w.pm1.userId];
    for (const [record, label] of [[b.ts.recordId, 'timesheet'], [again.recordId, 'a re-entry']] as const) {
      expect([label, await chain(record, c1, c1)]).toEqual([label, { ok: true }]);
      byTrigger(await chain(record, worker, c1), 'correction_requests_rules', `${label}: requested by the worker`);
      byTrigger(await chain(record, c1, worker), 'correction_requests_rules', `${label}: decided by the worker`);
      byTrigger(await chain(record, c1, c1, { approved_by: worker }), 'correction_records_match_request', `${label}: approved by the worker`);
    }
    byTrigger(await chain(again.recordId, sender, c1), 'correction_requests_rules', 'requested by the sender');
    // The sender may decide another's request: who may is the code's to say.
    expect(await chain(again.recordId, c1, sender)).toEqual({ ok: true });
  });

  it('G5-04: on a client charge the database refuses none of them (D-49)', async () => {
    const { w } = b;
    const [c1, worker, sender] = [w.ceo.userId, w.worker1.userId, w.pm1.userId];
    for (const [label, by, decided] of [['worker requests', worker, c1], ['worker decides', c1, worker], ['sender requests', sender, c1]] as const) {
      expect([label, await chain(again.lineId, by, decided)]).toEqual([label, { ok: true }]);
    }
  });
});

describe('G5-09 no row of one company names another’s', () => {
  it('G5-09: a row in A naming B’s job, submission, user, item, location, asset, record or export breaks that key', async () => {
    const o = other;
    const user = o.w.ceo.userId;
    const cases: Array<[string, string, unknown]> = [
      ['records', 'job_id', o.w.j1], ['records', 'submission_id', o.report.submissionId], ['records', 'worker_id', o.w.worker1.userId],
      ['records', 'submitted_by', user], ['records', 'approved_by', user],
      ...['timesheet_entries', 'expense_entries', 'inventory_mutations', 'equipment_usage_records', 'invoice_line_items']
        .map((t): [string, string, unknown] => [t, 'record_id', o.expense.recordId]),
      ['inventory_mutations', 'stock_item_id', o.w.items[0]], ['inventory_mutations', 'location_id', o.w.depot],
      ['equipment_usage_records', 'asset_id', o.w.assets[0]], ['invoice_line_items', 'source_record_id', o.expense.recordId],
      ['correction_requests', 'record_id', o.ts2.recordId], ['correction_requests', 'requested_by', user], ['correction_requests', 'decided_by', user],
      ['correction_records', 'request_id', o.pendingRequest], ['correction_records', 'record_id', o.ts2.recordId],
      ['correction_records', 'job_id', o.w.j1], ['correction_records', 'approved_by', user],
      ['payroll_exports', 'created_by', user], ['payroll_records', 'export_id', o.exportId], ['payroll_records', 'worker_id', o.w.worker2.userId],
      ['payroll_record_entries', 'record_id', o.ts2.recordId], ['payroll_record_entries', 'payroll_record_id', o.payrollRecordId],
    ];
    for (const [table, column, value] of cases) {
      const change: Record<string, unknown> = { [column]: value };
      if (column === 'decided_by') Object.assign(change, { status: 'rejected', decision_note: 'Gate decision note', decided_at: new Date().toISOString() });
      // The entry template of this table: W1's exported record is taken, so another one of A's, unless that is the column.
      if (table === 'payroll_record_entries') {
        Object.assign(change, { record_id: b.ts2.recordId, payroll_record_id: b.payrollRecordId, worked_seconds: 1, billable_seconds: 1, gross_value: '1', correction_sequence: 0 }, { [column]: value });
      }
      broke(await trial(h, (c) => insertBare(c, b, table, change)), '23503', `${table}_${column}_fkey`);
    }
  });
});
