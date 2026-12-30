/**
 * G5-10 and 11: a correction record is what its approved request says, and an entry is exported once, as it stands (spec
 * docs/backend/phases/PHASE-5-financial-normalization.md 3.5, 3.6, 3.9, 9.2; invariants 3, 4, INV5-04, INV5-05).
 * Each case is its own rolled-back transaction, with a twin that is accepted.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { endedShift } from '../../support/phase4/seeds.ts';
import { atEnd, broke, byTrigger, trial } from '../../support/phase4a/db.ts';
import { insert } from '../../support/phase4a/seeds.ts';
import { seedBooks, type Books } from '../../support/phase5/books.ts';
import * as p5 from '../../support/phase5/seeds.ts';

let h: Harness;
let b: Books;
let company: string;
/** Two more entries of W1, in no export. */
let spare: string;
let spare2: string;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  b = await seedBooks(h);
  company = b.w.companyId;
  const entry = async () => {
    const shift = await endedShift(h, b.w);
    return p5.committed(h, async (c) => {
      const id = await p5.pendingTimesheet(c, b.w, shift);
      await p5.openSubmission(c, company, id, b.w.ceo.userId);
      await p5.approveSubmission(c, company, id, b.w.ceo.userId);
      return p5.timesheetEntry(c, company, id);
    });
  };
  spare = await entry();
  spare2 = await entry();
});
afterAll(async () => {
  await h?.close();
});

const asApp = (work: (c: p5.Tx) => Promise<unknown>) =>
  atEnd(h, async (c) => {
    await c.query('SET LOCAL ROLE ledger_app');
    await work(c);
  });
const accepted = async (label: string, o: ReturnType<typeof atEnd>) => expect([label, await o]).toEqual([label, { ok: true }]);

interface Asked {
  readonly recordId: string;
  readonly kind: 'void' | 'adjustment';
  readonly values?: Record<string, unknown>;
  /** Default C1; C2 for a direct cost, which C1 added and so may not ask about (D-36). */
  readonly requestedBy?: string;
}
/** Request and approval, then whatever `after` does. */
const approved = (asked: Asked, after: (c: p5.Tx, requestId: string) => Promise<unknown>) =>
  asApp(async (c) => {
    const requestId = await p5.requestCorrection(c, { companyId: company, requestedBy: b.w.ceo.userId, ...asked });
    await p5.decideRequest(c, company, requestId, b.w.ceo.userId);
    await after(c, requestId);
  });
const corrected = (asked: Asked, over: Record<string, unknown> = {}) =>
  approved(asked, async (c, requestId) => {
    await p5.correctionRecord(c, company, requestId, over);
    await p5.setRecordStatus(c, company, asked.recordId, asked.kind === 'void' ? 'voided' : 'adjusted');
  });

const MATCH = 'correction_records_match_request';

describe('G5-10 a correction record is its approved request', () => {
  it('G5-10(a): no correction record without a request approved in this transaction', async () => {
    const without = async (label: string, work: (c: p5.Tx) => Promise<string>) =>
      byTrigger(await asApp(async (c) => p5.correctionRecord(c, company, await work(c), { approved_by: b.w.ceo.userId, approved_at: new Date().toISOString() })), MATCH, label);
    const ask = (c: p5.Tx) => p5.requestCorrection(c, { companyId: company, recordId: b.ts.recordId, kind: 'void', requestedBy: b.w.ceo.userId });
    await without('pending, from before', async () => b.pendingRequest);
    await without('pending, made now', ask);
    await without('rejected now', async (c) => {
      const id = await ask(c);
      await p5.decideRequest(c, company, id, b.w.ceo.userId, 'rejected');
      return id;
    });
    // Approved in an earlier transaction, with its record.
    await without('approved earlier', async () => b.correctedRequest);
    // Inside a submission's approval, the request still waiting.
    await without('inside an approval', async (c) => {
      await c.query('RESET ROLE');
      const id = await p5.pendingExpense(c, { companyId: company, jobId: b.w.j1, submitterId: b.w.worker1.userId });
      await p5.openSubmission(c, company, id, b.w.ceo.userId);
      await c.query('SET LOCAL ROLE ledger_app');
      await p5.approveSubmission(c, company, id, b.w.ceo.userId);
      const recordId = await p5.expenseEntry(c, company, id);
      return p5.requestCorrection(c, { companyId: company, recordId, kind: 'void', requestedBy: b.w.ceo.userId });
    });
  });

  it('G5-10(b): a void that names another record, kind, job, currency, sequence or amount, or does its sums otherwise, is refused', async () => {
    const entry = { recordId: b.ts.recordId, kind: 'void' } as const;
    await accepted('the right void', corrected(entry));
    for (const [label, over] of [
      ['another record', { record_id: b.ts2.recordId }], ['another kind', { kind: 'adjustment' }], ['another job', { job_id: b.w.j2 }],
      ['another currency', { currency: 'EUR' }], ['another sequence', { sequence: 2 }], ['another previous amount', { previous_amount: '1' }],
      ['an amount left', { corrected_amount: '1' }], ['a quantity left', { corrected_quantity: '1' }],
      ['worked time left', { corrected_worked_seconds: 1 }], ['another unit value', { corrected_unit_value: '1' }],
      ['another approver', { approved_by: b.w.ceo2.userId }], ['another time', { approved_at: '2001-01-01T00:00:00Z' }],
      ['a category on a timesheet', { corrected_category: 'travel' }],
    ] as const) {
      byTrigger(await corrected(entry, over), MATCH, label);
    }
    // A cost and its charge start equal: the one is not the other.
    const direct = { recordId: b.direct.recordId, kind: 'void', requestedBy: b.w.ceo2.userId } as const;
    await accepted('the direct cost', corrected(direct));
    byTrigger(await corrected(direct, { record_id: b.direct.lineId }), MATCH, 'the charge for its cost');
    // A per-use total ignores minutes: a void that only zeroes the minutes leaves the rate standing.
    await accepted('a per-use void', corrected({ recordId: b.report.usage[1], kind: 'void' }));
    byTrigger(await corrected({ recordId: b.report.usage[1], kind: 'void' }, { corrected_amount: '9.00' }), MATCH, 'left at its rate');
  });

  it('G5-10(b): an adjustment holds the request’s values and the formula of them, worked time and not billable', async () => {
    // Worked 3600, billable 1800, rate 18.00: the new rate 20.00 pays 20.00, not 10.00.
    const rate = { recordId: b.ts.recordId, kind: 'adjustment', values: { new_unit_value: '20.00' } } as const;
    await accepted('the right rate', corrected(rate, { corrected_amount: '20.00', corrected_unit_value: '20.00', corrected_quantity: '1800', corrected_worked_seconds: 3600 }));
    for (const [label, over] of [
      ['priced on billable time', { corrected_amount: '10.00' }], ['the old rate', { corrected_unit_value: '18.00' }],
      ['billable moved', { corrected_quantity: '3600' }], ['worked moved', { corrected_worked_seconds: 3000 }],
    ] as const) {
      byTrigger(await corrected(rate, over), MATCH, label);
    }
    const cost = { recordId: b.direct.recordId, kind: 'adjustment', requestedBy: b.w.ceo2.userId, values: { new_amount: '20.00', new_category: 'materials' } } as const;
    await accepted('a cost and its facts', corrected(cost));
    for (const [label, over] of [
      ['another amount', { corrected_amount: '20.01' }], ['the old category', { corrected_category: 'travel' }],
      ['another date', { corrected_date_incurred: '2001-01-01' }], ['another description', { corrected_description: 'Another description' }],
    ] as const) {
      byTrigger(await corrected(cost, over), MATCH, label);
    }
  });

  it('G5-10(c): one request has one correction record', async () => {
    byTrigger(await approved({ recordId: b.ts.recordId, kind: 'void' }, async (c, requestId) => {
      await p5.correctionRecord(c, company, requestId);
      await p5.correctionRecord(c, company, requestId);
    }), MATCH);
    // The rule's sequence answers first, so the key is tried with the rule off.
    const o = await trial(h, async (c) => {
      await c.query('ALTER TABLE financial.correction_records DISABLE TRIGGER USER');
      await c.query(
        `INSERT INTO financial.correction_records (company_id, correction_id, request_id, record_id, sequence, kind, job_id, currency,
           previous_amount, corrected_amount, approved_by, approved_at)
         SELECT company_id, $2, request_id, record_id, sequence + 1, kind, job_id, currency, previous_amount, corrected_amount, approved_by, approved_at
           FROM financial.correction_records WHERE correction_id = $1`, [b.correctionId, randomUUID()],
      );
    });
    const key = await h.ownerQuery<{ name: string }>(
      `SELECT i.relname AS name FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid
        WHERE x.indrelid = 'financial.correction_records'::regclass AND x.indisunique
          AND pg_get_indexdef(x.indexrelid) LIKE '%(company_id, request_id)%'`,
    );
    broke(o, '23505', key.rows[0]!.name);
  });

  it('G5-10(d), (e): an approval leaves its record, and the status that its kind says', async () => {
    const entry = { recordId: b.ts.recordId, kind: 'void' } as const;
    byTrigger(await approved(entry, (c, id) => p5.correctionRecord(c, company, id)), 'correction_requests_applied', 'the status left');
    byTrigger(await approved(entry, async (c, id) => {
      await p5.correctionRecord(c, company, id);
      await p5.setRecordStatus(c, company, b.ts.recordId, 'adjusted');
    }), 'records_status_only', 'the other kind');
    byTrigger(await approved(entry, async () => undefined), 'correction_requests_applied', 'no correction record');
  });
});

describe('G5-10(f) values that do not belong, and a voided record', () => {
  const RULES = 'correction_requests_rules';
  const asked = (recordId: string, kind: 'void' | 'adjustment', values: Record<string, unknown>, baseSequence = 0) =>
    asApp((c) => p5.requestCorrection(c, { companyId: company, recordId, kind, values, baseSequence, requestedBy: b.w.ceo2.userId }));

  it('G5-10(f): a value the record’s type does not state, any value on a void, a fraction of a second or minute', async () => {
    const [ts, material, usage, cost, line] = [b.ts.recordId, b.report.mutations[0], b.report.usage[0], b.direct.recordId, b.direct.lineId];
    for (const [label, recordId, values] of [
      ['timesheet', ts, { new_worked_seconds: 3000, new_quantity: '3000', new_unit_value: '19.00' }],
      ['material', material, { new_quantity: '2.5', new_unit_value: '3.00' }],
      ['usage', usage, { new_quantity: '91', new_unit_value: '4.00' }],
      ['expense', cost, { new_amount: '20.00', new_category: 'other', new_date_incurred: '2026-01-04', new_description: 'Another' }],
      ['charge', line, { new_amount: '20.00' }],
    ] as const) {
      await accepted(label, asked(recordId, 'adjustment', values));
    }
    for (const [label, recordId, values] of [
      ['an amount on a timesheet', ts, { new_amount: '20.00' }],
      ['worked time on a material', material, { new_worked_seconds: 60 }],
      ['an amount on a material', material, { new_amount: '20.00' }],
      ['worked time on usage', usage, { new_worked_seconds: 60 }],
      ['an amount on usage', usage, { new_amount: '20.00' }],
      ['a quantity on an expense', cost, { new_quantity: '2' }],
      ['a unit value on an expense', cost, { new_unit_value: '2' }],
      ['worked time on an expense', cost, { new_worked_seconds: 60 }],
      ['a quantity on a charge', line, { new_quantity: '2' }],
      ['a unit value on a charge', line, { new_unit_value: '2' }],
      ['worked time on a charge', line, { new_worked_seconds: 60 }],
      ['a fraction of a second', ts, { new_quantity: '1800.5' }],
      ['a fraction of a minute', usage, { new_quantity: '90.5' }],
    ] as const) {
      byTrigger(await asked(recordId, 'adjustment', values), RULES, label);
    }
    for (const values of [
      { new_quantity: '1' }, { new_unit_value: '1' }, { new_worked_seconds: 1 }, { new_amount: '1' },
    ]) {
      byTrigger(await asked(ts, 'void', values), RULES, `on a void: ${JSON.stringify(values)}`);
    }
  });

  it('G5-10(f): a voided record is not voided again, and an adjustment of one states its quantity or amount', async () => {
    const again = { recordId: b.voided, baseSequence: 1, requestedBy: b.w.ceo2.userId } as const;
    const worked = { new_worked_seconds: 1800, new_quantity: '1800' };
    await accepted('reinstated', corrected({ ...again, kind: 'adjustment', values: worked }));
    byTrigger(await corrected({ ...again, kind: 'void' }), MATCH, 'a void of a voided record');
    for (const [label, values] of [
      ['only the rate', { new_unit_value: '20.00' }], ['only worked time', { new_worked_seconds: 1800 }],
      ['only billable time', { new_quantity: '0' }], ['nothing', {}],
    ] as const) {
      byTrigger(await corrected({ ...again, kind: 'adjustment', values }), MATCH, label);
    }
    /** A record voided and then adjusted, in one transaction. */
    const reversed = (recordId: string, values: Record<string, unknown>) =>
      asApp(async (c) => {
        const spec = { companyId: company, recordId, requestedBy: b.w.ceo2.userId, approvedBy: b.w.ceo.userId };
        await p5.correct(c, { ...spec, kind: 'void' });
        await p5.correct(c, { ...spec, kind: 'adjustment', baseSequence: 1, values });
      });
    await accepted('a cost with its amount', reversed(b.direct.recordId, { new_amount: '5.00' }));
    byTrigger(await reversed(b.direct.recordId, { new_category: 'other' }), MATCH, 'a cost with only a category');
    // A per-use rate is the amount whatever the minutes: a rate alone would bring the money back.
    for (const [label, recordId] of [['per-use equipment', b.report.usage[1]], ['a material', b.report.mutations[0]]] as const) {
      await accepted(`${label} with quantity and rate`, reversed(recordId, { new_quantity: '30', new_unit_value: '9.00' }));
      byTrigger(await reversed(recordId, { new_unit_value: '9.00' }), MATCH, `${label} with only a rate`);
    }
  });

  it('G5-10(f): the status follows the highest sequence, also where the deferred rules were asked early', async () => {
    const back = (status: 'voided' | 'adjusted' | null) =>
      asApp(async (c) => {
        const spec = { companyId: company, recordId: b.ts.recordId, requestedBy: b.w.ceo.userId, approvedBy: b.w.ceo.userId };
        await p5.correct(c, { ...spec, kind: 'adjustment', values: { new_unit_value: '20.00' } });
        await p5.correct(c, { ...spec, kind: 'void', baseSequence: 1 });
        await c.query('SET CONSTRAINTS ALL IMMEDIATE');
        if (status !== null) await p5.setRecordStatus(c, company, b.ts.recordId, status);
      });
    await accepted('adjusted, then voided', back(null));
    byTrigger(await back('adjusted'), 'records_status_only');
  });
});

interface Line {
  readonly recordId?: string;
  readonly over?: Record<string, unknown>;
}
/** A payroll row written by hand: in `exportId`, else in a new export. */
async function byHand(c: p5.Tx, line: Line, row: Record<string, unknown> = {}, periodEnd = '2030-01-01'): Promise<void> {
  const exportId = randomUUID();
  const payrollRecordId = randomUUID();
  const { ceo, worker1 } = b.w;
  await insert(c, 'financial.payroll_exports', { company_id: company, export_id: exportId, period_start: '2000-01-01', period_end: periodEnd, created_by: ceo.userId });
  await insert(c, 'financial.payroll_records', {
    company_id: company, payroll_record_id: payrollRecordId, export_id: exportId, worker_id: worker1.userId, classification: 'employee',
    worked_seconds: 3600, billable_seconds: 3600, gross_value: '18.00', entry_count: 1, ...row,
  });
  await insert(c, 'financial.payroll_record_entries', {
    company_id: company, record_id: line.recordId ?? spare, payroll_record_id: payrollRecordId, worked_seconds: 3600, billable_seconds: 3600,
    gross_value: '18.00', correction_sequence: 0, ...line.over,
  });
}

describe('G5-11 payroll and the pending key', () => {
  it('G5-11(a): one entry is never in two exports', async () => {
    const twice = await trial(h, (c) => p5.payrollExport(c, { companyId: company, createdBy: b.w.ceo.userId, recordIds: [b.ts.recordId] }));
    broke(twice, '23505', 'payroll_record_entries_pkey');
    await accepted('an entry not yet exported', asApp((c) => p5.payrollExport(c, { companyId: company, createdBy: b.w.ceo.userId, recordIds: [spare] })));
  });

  it('G5-11(b): two requests of one record do not both wait', async () => {
    const ask = (c: p5.Tx, recordId: string) => p5.requestCorrection(c, { companyId: company, recordId, kind: 'void', requestedBy: b.w.ceo.userId });
    const o = await asApp((c) => ask(c, b.expense.recordId));
    const key = await h.ownerQuery<{ name: string }>(
      `SELECT i.relname AS name FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid
        WHERE x.indrelid = 'financial.correction_requests'::regclass AND x.indisunique AND x.indpred IS NOT NULL`,
    );
    broke(o, '23505', key.rows[0]!.name);
    await accepted('a record with none waiting', asApp((c) => ask(c, b.ts.recordId)));
  });

  it('G5-11(c): nothing is added to an earlier export', async () => {
    const add = (entryCount: number) => asApp((c) => insert(c, 'financial.payroll_records', {
      company_id: company, payroll_record_id: randomUUID(), export_id: b.exportId, worker_id: b.w.worker2.userId, classification: 'employee',
      worked_seconds: 0, billable_seconds: 0, gross_value: '0', entry_count: entryCount,
    }));
    broke(await add(0), '23514', 'payroll_records_entry_count_check');
    byTrigger(await add(1), 'payroll_records_totals');
  });

  it('G5-11(d): an entry joins only its own export, its own worker’s and class’s row, payable, in the period, as it stands', async () => {
    await accepted('by hand', asApp((c) => byHand(c, {})));
    const rules = 'payroll_record_entries_rules';
    byTrigger(await asApp((c) => insert(c, 'financial.payroll_record_entries', {
      company_id: company, record_id: spare, payroll_record_id: b.payrollRecordId, worked_seconds: 3600, billable_seconds: 3600, gross_value: '18.00', correction_sequence: 0,
    })), rules, 'an earlier export');
    for (const [label, line, row, periodEnd] of [
      ['another worker', {}, { worker_id: b.w.worker2.userId }],
      ['another class', {}, { classification: 'contractor' }],
      ['voided', { recordId: b.voided, over: { worked_seconds: 0, billable_seconds: 0, gross_value: '0', correction_sequence: 1 } }, { worked_seconds: 0, billable_seconds: 0, gross_value: '0' }],
      ['after the period', {}, {}, '2001-01-01'],
      ['other hours', { over: { worked_seconds: 3599 } }, { worked_seconds: 3599 }],
      ['other billable time', { over: { billable_seconds: 3599 } }, { billable_seconds: 3599 }],
      ['other pay', { over: { gross_value: '18.01' } }, { gross_value: '18.01' }],
      ['another correction sequence', { over: { correction_sequence: 1 } }, {}],
    ] as Array<[string, Line, Record<string, unknown>, string?]>) {
      byTrigger(await asApp((c) => byHand(c, line, row, periodEnd)), rules, label);
    }
  });

  it('G5-11(e): an entry after its row was summed, and an entry before its row in one statement', async () => {
    const later = (early: boolean) =>
      asApp(async (c) => {
        const paid = await p5.payrollExport(c, { companyId: company, createdBy: b.w.ceo.userId, recordIds: [spare] });
        if (early) await c.query('SET CONSTRAINTS ALL IMMEDIATE');
        await insert(c, 'financial.payroll_record_entries', {
          company_id: company, record_id: spare2, payroll_record_id: paid.payrollRecordIds[0], worked_seconds: 3600, billable_seconds: 3600,
          gross_value: '18.00', correction_sequence: 0,
        });
      });
    byTrigger(await later(false), 'payroll_records_totals', 'at the end');
    byTrigger(await later(true), 'payroll_records_totals', 'asked early');

    const oneStatement = await asApp(async (c) => {
      const [exportId, payrollRecordId] = [randomUUID(), randomUUID()];
      await insert(c, 'financial.payroll_exports', { company_id: company, export_id: exportId, period_start: '2000-01-01', period_end: '2030-01-01', created_by: b.w.ceo.userId });
      await c.query(
        `WITH child AS (
           INSERT INTO financial.payroll_record_entries (company_id, record_id, payroll_record_id, worked_seconds, billable_seconds, gross_value, correction_sequence)
           VALUES ($1, $2, $3, 3600, 3600, 18.00, 0) RETURNING 1)
         INSERT INTO financial.payroll_records (company_id, payroll_record_id, export_id, worker_id, classification, worked_seconds, billable_seconds, gross_value, entry_count)
         SELECT $1, $3, $4, $5, 'employee', 3600, 3600, 18.00, 1 FROM child`,
        [company, spare, payrollRecordId, exportId, b.w.worker1.userId],
      );
    });
    byTrigger(oneStatement, 'payroll_record_entries_rules');
  });

  it('G5-11(e): a row’s totals are its entries’', async () => {
    for (const row of [{ worked_seconds: 3601 }, { billable_seconds: 3601 }, { gross_value: '18.01' }, { entry_count: 2 }]) {
      byTrigger(await asApp((c) => byHand(c, {}, row)), 'payroll_records_totals', JSON.stringify(row));
    }
  });
});
