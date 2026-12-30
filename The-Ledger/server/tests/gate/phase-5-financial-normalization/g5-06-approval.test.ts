/**
 * G5-06, 07, 08 and 84: nothing is made without its approval, and a record holds what was approved (spec
 * docs/backend/phases/PHASE-5-financial-normalization.md 3.9, 9.2; invariants 1, 6, INV5-02, INV5-08).
 *
 * Every trial runs in one rolled-back transaction AS `ledger_app`: it approves a committed, opened submission and
 * inserts with raw SQL. Each refusal has its twin that is accepted, with all deferred rules asked.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { asRole } from '../../support/phase1/db-outcome.ts';
import { endedShift } from '../../support/phase4/seeds.ts';
import { atEnd, broke, byGrant, byTrigger } from '../../support/phase4a/db.ts';
import { insert } from '../../support/phase4a/seeds.ts';
import { REPORT_LINES } from '../../support/phase5/books.ts';
import * as p5 from '../../support/phase5/seeds.ts';
import { seedWorld, type World } from '../../support/phase5/world.ts';

let h: Harness;
let w: World;
let company: string;
/** Opened and waiting, each approved again inside each trial. */
let sub: Record<'timesheet' | 'expense' | 'cash' | 'direct' | 'reentry' | 'report' | 'approvedBefore', string>;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  w = await seedWorld(h);
  company = w.companyId;
  const shifts = [await endedShift(h, w), await endedShift(h, w), await endedShift(h, w)];
  const [c1, c2] = [w.ceo.userId, w.ceo2.userId];
  sub = await p5.committed(h, async (c) => {
    const base = { companyId: company, jobId: w.j1, submitterId: w.worker1.userId };
    const opened = async (id: string) => {
      await p5.openSubmission(c, company, id, c2);
      return id;
    };
    const rejected = await opened(await p5.pendingExpense(c, base));
    await p5.rejectSubmission(c, company, rejected, c2);
    const approvedBefore = await opened(await p5.pendingExpense(c, { ...base, billable: true }));
    await p5.approveSubmission(c, company, approvedBefore, c2);
    await p5.expenseEntry(c, company, approvedBefore, { recordId: randomUUID() });
    return {
      timesheet: await opened(await p5.pendingTimesheet(c, w, shifts[0]!)),
      expense: await opened(await p5.pendingExpense(c, { ...base, billable: true, currency: 'EUR', amount: '40.00', receipt: true })),
      cash: await opened(await p5.pendingExpense(c, base)),
      direct: await opened(await p5.pendingExpense(c, { ...base, submitterId: c1, billable: true, directReason: 'Gate direct reason' })),
      reentry: await opened(await p5.pendingExpense(c, { ...base, submitterId: w.pm1.userId, workOf: w.worker1.userId, rejectedRef: rejected })),
      report: await opened(await p5.pendingReport(c, shifts[1]!, REPORT_LINES(w))),
      approvedBefore,
    };
  });
});
afterAll(async () => {
  await h?.close();
});

/** Approves, as the app, then runs `work`; every deferred rule is asked at the end. Nothing stays. */
const approving = (submissionId: string, work: (c: p5.Tx) => Promise<unknown>) =>
  atEnd(h, async (c) => {
    await c.query('SET LOCAL ROLE ledger_app');
    // What an approval may still change: the timesheet's billable time differs from worked, the cost has no receipt.
    if (submissionId === sub.timesheet) await p5.lowerBillable(c, company, submissionId, 1800);
    if (submissionId === sub.cash) await p5.overrideReceipt(c, company, submissionId, 'Gate override reason');
    await p5.approveSubmission(c, company, submissionId, w.ceo2.userId);
    await work(c);
  });
const appTrial = (work: (c: p5.Tx) => Promise<unknown>) =>
  atEnd(h, async (c) => {
    await c.query('SET LOCAL ROLE ledger_app');
    await work(c);
  });
const accepted = async (label: string, o: ReturnType<typeof atEnd>) => expect([label, await o]).toEqual([label, { ok: true }]);

describe('G5-06 only inside its approval', () => {
  const forged = () => ({ approved_by: w.ceo2.userId, approved_at: new Date().toISOString() });

  it('G5-06: a pending, rejected, unknown or earlier-approved submission makes nothing', async () => {
    const header = { header: forged() };
    byTrigger(await appTrial((c) => p5.expenseEntry(c, company, sub.expense, header)), 'records_approved_only', 'pending');
    byTrigger(await appTrial(async (c) => {
      await p5.rejectSubmission(c, company, sub.expense, w.ceo2.userId);
      await p5.expenseEntry(c, company, sub.expense);
    }), 'records_approved_only', 'rejected');
    byTrigger(await appTrial((c) => insert(c, 'financial.records', {
      company_id: company, record_id: randomUUID(), record_type: 'expense_entry', job_id: w.j1, submission_id: randomUUID(), line_no: 0,
      worker_id: w.worker1.userId, amount: '1', currency: 'GBP', ...forged(),
    })), 'records_approved_only', 'unknown');
    byTrigger(await appTrial((c) => p5.expenseEntry(c, company, sub.approvedBefore)), 'records_approved_only', 'approved earlier');
  });

  it('G5-06: inside an approval, another approver, time, job, worker or record type is refused', async () => {
    await accepted('twin', approving(sub.expense, (c) => p5.expenseEntry(c, company, sub.expense)));
    for (const header of [
      { approved_by: w.ceo.userId }, { approved_at: '2001-01-01T00:00:00Z' }, { job_id: w.j2 }, { worker_id: w.worker2.userId },
      { record_type: 'timesheet_entry' },
    ]) {
      byTrigger(await approving(sub.expense, (c) => p5.expenseEntry(c, company, sub.expense, { header })), 'records_approved_only', JSON.stringify(header));
    }
  });

  it('G5-06: on a re-entry the worker is whose work it is, not the sender', async () => {
    await accepted('twin', approving(sub.reentry, (c) => p5.expenseEntry(c, company, sub.reentry)));
    byTrigger(
      await approving(sub.reentry, (c) => p5.expenseEntry(c, company, sub.reentry, { header: { worker_id: w.pm1.userId } })),
      'records_approved_only',
    );
  });

  it('G5-06: `submitted_by` and `is_direct` are not the app’s to supply, and are those of the submission', async () => {
    for (const header of [{ submitted_by: w.worker1.userId }, { is_direct: false }]) {
      byGrant(await approving(sub.expense, (c) => p5.expenseEntry(c, company, sub.expense, { header })), JSON.stringify(header));
    }
    await accepted('set by the trigger', approving(sub.reentry, async (c) => {
      const id = await p5.expenseEntry(c, company, sub.reentry);
      const row = await c.query('SELECT submitted_by, is_direct, worker_id FROM financial.records WHERE record_id = $1', [id]);
      expect(row.rows[0]).toEqual({ submitted_by: w.pm1.userId, is_direct: false, worker_id: w.worker1.userId });
    }));
  });
});

type Case = [label: string, over: p5.RecordOver];
const header = (values: Record<string, unknown>): p5.RecordOver => ({ header: values });
const kind = (values: Record<string, unknown>): p5.RecordOver => ({ kind: values });
const named = (cases: Case[]) => cases;

describe('G5-07 a record holds what was approved', () => {
  /** Each perturbation in a transaction of its own, against its twin. */
  async function each(submissionId: string, table: string, make: (c: p5.Tx, over: p5.RecordOver) => Promise<unknown>, cases: Case[]) {
    await accepted(`${table}: the right values`, approving(submissionId, (c) => make(c, {})));
    for (const [label, over] of cases) byTrigger(await approving(submissionId, (c) => make(c, over)), `${table}_matches_source`, `${table}: ${label}`);
  }

  it('G5-07: a timesheet entry: the current rate, billable pricing, and every copied column', async () => {
    await each(sub.timesheet, 'timesheet_entries', (c, over) => p5.timesheetEntry(c, company, sub.timesheet, over), named([
      ['(a) a later rate', { header: { amount: '19.00' }, kind: { rate: '19.00' } }],
      ['(a) priced on billable time', header({ amount: '9.00' })],
      ['currency', header({ currency: 'EUR' })],
      ['shift_id', kind({ shift_id: randomUUID() })],
      ['started_at', kind({ started_at: '2001-01-01T00:00:00Z' })],
      ['ended_at', kind({ ended_at: '2001-01-01T00:00:00Z' })],
      ['work_date', kind({ work_date: '2001-01-01' })],
      ['break_minutes', kind({ break_minutes: 7 })],
      ['worked_seconds', kind({ worked_seconds: 3599 })],
      ['billable_seconds', kind({ billable_seconds: 3600 })],
      ['rate_source', kind({ rate_source: 'job_assignment_override' })],
      ['pm_closed', kind({ pm_closed: true })],
      ['billable_adjustment_reason', kind({ billable_adjustment_reason: 'Another reason' })],
    ]));
  });

  it('G5-07: an expense entry: a EUR cost stored as GBP, and every copied column', async () => {
    await each(sub.expense, 'expense_entries', (c, over) => p5.expenseEntry(c, company, sub.expense, over), named([
      ['(a) EUR stored as GBP', header({ currency: 'GBP' })],
      ['amount', header({ amount: '40.01' })],
      ['category', kind({ category: 'other' })],
      ['date_incurred', kind({ date_incurred: '2001-01-01' })],
      ['description', kind({ description: 'Another description' })],
      ['billable_to_client', kind({ billable_to_client: false })],
      ['receipt_file_id left out', kind({ receipt_file_id: null })],
      ['receipt_file_id of nothing', kind({ receipt_file_id: randomUUID() })],
      ['receipt_override_reason', kind({ receipt_override_reason: 'A reason nobody gave' })],
    ]));
    await each(sub.cash, 'expense_entries', (c, over) => p5.expenseEntry(c, company, sub.cash, over), named([
      ['the override reason left out', kind({ receipt_override_reason: null })],
      ['a receipt where there is none', kind({ receipt_file_id: randomUUID() })],
    ]));
  });

  it('G5-07: a client charge: its source, amount, currency and description, and only for a billable cost', async () => {
    const line = async (c: p5.Tx, over: p5.RecordOver) => {
      const entry = await p5.expenseEntry(c, company, sub.expense);
      return p5.invoiceLine(c, company, sub.expense, entry, over);
    };
    const other = (await h.ownerQuery<{ record_id: string }>(
      `SELECT record_id FROM financial.records WHERE company_id = $1 AND submission_id = $2`, [company, sub.approvedBefore])).rows[0]!.record_id;
    await each(sub.expense, 'invoice_line_items', line, named([
      ['source_record_id', kind({ source_record_id: other })],
      ['amount', header({ amount: '40.01' })],
      ['currency', header({ currency: 'GBP' })],
      ['description', kind({ description: 'Another description' })],
    ]));
    byTrigger(await approving(sub.cash, async (c) => {
      const entry = await p5.expenseEntry(c, company, sub.cash);
      await p5.invoiceLine(c, company, sub.cash, entry);
    }), 'invoice_line_items_matches_source', '(a) a charge for a cost that is not billable');
  });

  it('G5-07: a material: another line’s item or quantity, and every copied column', async () => {
    const make = (c: p5.Tx, over: p5.RecordOver) => p5.inventoryMutation(c, company, sub.report, { lineNo: 1, locationId: w.depot }, over);
    await each(sub.report, 'inventory_mutations', make, named([
      ['(a) line 1 under line 2', header({ line_no: 2 })],
      ['stock_item_id', kind({ stock_item_id: w.items[1] })],
      ['quantity', { header: { amount: '7.50' }, kind: { quantity: '3' } }],
      ['unit', kind({ unit: 'litre' })],
      ['amount', header({ amount: '5.01' })],
    ]));
  });

  it('G5-07: an equipment line: a per-hour amount on a per-use rate, and every copied column', async () => {
    const make = (model: 'per_hour' | 'per_use', rate: string) => (c: p5.Tx, over: p5.RecordOver) =>
      p5.equipmentUsage(c, company, sub.report, { lineNo: 1, costModel: model, costRate: rate }, over);
    await each(sub.report, 'equipment_usage_records', make('per_hour', '3.00'), named([
      ['(a) line 1 under line 2', header({ line_no: 2 })],
      ['asset_id', kind({ asset_id: w.assets[1] })],
      ['duration_minutes', { header: { amount: '4.55' }, kind: { duration_minutes: 91 } }],
      ['amount', header({ amount: '4.51' })],
    ]));
    // 90 minutes: 9.00 a use is not 13.50.
    await each(sub.report, 'equipment_usage_records', make('per_use', '9.00'), named([['(a) priced by the hour', header({ amount: '13.50' })]]));
  });

  it('G5-07(d): a second header under line 1, and a report record under line 0, break `records_line_no_check`', async () => {
    const second = async (submissionId: string, make: (c: p5.Tx, over: p5.RecordOver) => Promise<unknown>, lineNo: number) =>
      broke(await approving(submissionId, async (c) => {
        await make(c, {});
        await make(c, header({ line_no: lineNo }));
      }), '23514', 'records_line_no_check');
    await second(sub.timesheet, (c, over) => p5.timesheetEntry(c, company, sub.timesheet, over), 1);
    await second(sub.expense, (c, over) => p5.expenseEntry(c, company, sub.expense, over), 1);
    await second(sub.expense, async (c, over) => {
      // The entry once, the charge twice.
      const entry = (await c.query<{ record_id: string }>(`SELECT record_id FROM financial.records WHERE submission_id = $1 AND record_type = 'expense_entry'`, [sub.expense])).rows[0]?.record_id
        ?? (await p5.expenseEntry(c, company, sub.expense));
      await p5.invoiceLine(c, company, sub.expense, entry, over);
    }, 1);
    broke(await approving(sub.report, (c) => p5.inventoryMutation(c, company, sub.report, { lineNo: 1, locationId: w.depot }, header({ line_no: 0 }))),
      '23514', 'records_line_no_check');
  });
});

describe('G5-07(e) a child written before its header, by one statement', () => {
  /** `make` writes a header and its row; here the row goes first, in the header's statement. */
  const reversed = async (c: p5.Tx, make: (cap: p5.Tx) => Promise<unknown>) => {
    const [parent, child] = await p5.statementsOf(make);
    await p5.childFirst(c, child!, parent!);
  };
  async function refused(submissionId: string, table: string, make: (c: p5.Tx, over: p5.RecordOver) => Promise<unknown>, wrong: p5.RecordOver) {
    byTrigger(await approving(submissionId, (c) => reversed(c, (cap) => make(cap, wrong))), `${table}_matches_source`, table);
  }

  it('G5-07(e): a wrong rate and amount, for each kind of record', async () => {
    await refused(sub.timesheet, 'timesheet_entries', (c, over) => p5.timesheetEntry(c, company, sub.timesheet, over),
      { header: { amount: '19.00' }, kind: { rate: '19.00' } });
    await refused(sub.expense, 'expense_entries', (c, over) => p5.expenseEntry(c, company, sub.expense, over),
      { header: { amount: '41.00' }, kind: { category: 'other' } });
    await refused(sub.report, 'inventory_mutations', (c, over) => p5.inventoryMutation(c, company, sub.report, { lineNo: 1, locationId: w.depot }, over),
      { header: { amount: '6.00' }, kind: { quantity: '3' } });
    await refused(sub.report, 'equipment_usage_records', (c, over) => p5.equipmentUsage(c, company, sub.report, { lineNo: 1 }, over),
      { header: { amount: '6.00' }, kind: { cost_rate: '4.00' } });
    byTrigger(await approving(sub.expense, async (c) => {
      const entry = await p5.expenseEntry(c, company, sub.expense);
      await reversed(c, (cap) => p5.invoiceLine(cap, company, sub.expense, entry, { header: { amount: '41.00' }, kind: { description: 'Another description' } }));
    }), 'invoice_line_items_matches_source', 'invoice_line_items');
  });

  // The right values are accepted header first (G5-07), so only the header that is not there yet refuses these.
  it.each([
    ['timesheet_entries', 'timesheet', (c: p5.Tx) => p5.timesheetEntry(c, company, sub.timesheet)],
    ['expense_entries', 'expense', (c: p5.Tx) => p5.expenseEntry(c, company, sub.expense)],
    ['inventory_mutations', 'report', (c: p5.Tx) => p5.inventoryMutation(c, company, sub.report, { lineNo: 1, locationId: w.depot })],
    ['equipment_usage_records', 'report', (c: p5.Tx) => p5.equipmentUsage(c, company, sub.report, { lineNo: 1 })],
  ] as const)('G5-07(e): %s with the right values, its header after it', async (table, submission, make) => {
    byTrigger(await approving(sub[submission], (c) => reversed(c, make)), `${table}_matches_source`, table);
  });

  it('G5-07(e): a client charge with the right values, its header after it', async () => {
    byTrigger(await approving(sub.expense, async (c) => {
      const entry = await p5.expenseEntry(c, company, sub.expense);
      await reversed(c, (cap) => p5.invoiceLine(cap, company, sub.expense, entry));
    }), 'invoice_line_items_matches_source');
  });

  it('G5-07(e): a correction request before its record, by the record’s own worker', async () => {
    byTrigger(await approving(sub.expense, async (c) => {
      const recordId = randomUUID();
      const [header, row] = await p5.statementsOf((cap) => p5.expenseEntry(cap, company, sub.expense, { recordId }));
      const [request] = await p5.statementsOf((cap) => p5.requestCorrection(cap, { companyId: company, recordId, kind: 'void', requestedBy: w.worker1.userId }));
      await p5.childFirst(c, request!, header!);
      await c.query(row![0], row![1]);
    }), 'correction_requests_rules');
  });
});

describe('G5-08 a header has its row', () => {
  it('G5-08: a header with no row of its kind is refused when the transaction ends', async () => {
    byTrigger(await approving(sub.cash, (c) => c.query(
      `INSERT INTO financial.records (company_id, record_id, record_type, job_id, submission_id, line_no, worker_id, amount, currency, approved_by, approved_at)
       SELECT s.company_id, $2, 'expense_entry', s.job_id, s.submission_id, 0, s.submitter_id, e.amount, e.currency, s.decided_by, s.decided_at
         FROM review.submissions s JOIN review.expense_submissions e USING (company_id, submission_id) WHERE s.submission_id = $1`,
      [sub.cash, randomUUID()])), 'records_child_present');
  });
});

describe('G5-84 a direct cost has no worker, and nothing else lacks one (D-48)', () => {
  const noWorker = header({ worker_id: null });

  it('G5-84: no worker on an ordinary cost, its charge, a timesheet or a usage record', async () => {
    const cost = async (c: p5.Tx, over: p5.RecordOver) => p5.expenseEntry(c, company, sub.expense, over);
    byTrigger(await approving(sub.expense, (c) => cost(c, noWorker)), 'records_approved_only', 'entry');
    byTrigger(await approving(sub.expense, async (c) => p5.invoiceLine(c, company, sub.expense, await cost(c, {}), noWorker)), 'records_approved_only', 'charge');
    byTrigger(await approving(sub.timesheet, (c) => p5.timesheetEntry(c, company, sub.timesheet, noWorker)), 'records_approved_only', 'timesheet');
    byTrigger(await approving(sub.report, (c) => p5.equipmentUsage(c, company, sub.report, { lineNo: 1 }, noWorker)), 'records_approved_only', 'usage');
  });

  it('G5-84: no worker on a direct cost’s records, its reason as sent, and `is_direct` set', async () => {
    const both = async (c: p5.Tx, entry: p5.RecordOver = {}, line: p5.RecordOver = {}) => {
      const id = await p5.expenseEntry(c, company, sub.direct, entry);
      await p5.invoiceLine(c, company, sub.direct, id, line);
    };
    await accepted('the right values', approving(sub.direct, async (c) => {
      await both(c);
      const rows = await c.query('SELECT worker_id, is_direct, submitted_by FROM financial.records WHERE submission_id = $1', [sub.direct]);
      expect(rows.rows).toEqual(Array(2).fill({ worker_id: null, is_direct: true, submitted_by: w.ceo.userId }));
    }));
    const added = header({ worker_id: w.ceo.userId });
    byTrigger(await approving(sub.direct, (c) => both(c, added)), 'records_approved_only', 'the adder on the entry');
    byTrigger(await approving(sub.direct, (c) => both(c, {}, added)), 'records_approved_only', 'the adder on the charge');
    for (const [label, direct_reason] of [['no reason', null], ['another reason', 'Another direct reason']] as const) {
      byTrigger(await approving(sub.direct, (c) => both(c, kind({ direct_reason }))), 'expense_entries_matches_source', label);
    }
    byTrigger(
      await approving(sub.expense, (c) => p5.expenseEntry(c, company, sub.expense, kind({ direct_reason: 'A reason on an ordinary cost' }))),
      'expense_entries_matches_source', 'a reason on an ordinary cost',
    );
  });
});
