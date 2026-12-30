/** Phase 5 gate, part 5.2: leavers, late work and direct costs (spec 9.3: G5-68, 71, 74, 78, 83; 4.5). */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { call } from '../../support/phase3/api.ts';
import { seedWorkerRate } from '../../support/phase3/part-1.ts';
import { walkJob } from '../../support/phase3/part-2.ts';
import { seedHeld } from '../../support/phase3/shifts.ts';
import { expense, file, post, report, sent } from '../../support/phase4/intake.ts';
import { direct, ownDate, sentExpense, timesheet } from '../../support/phase4/review.ts';
import { at } from '../../support/phase4/app.ts';
import { endedShift } from '../../support/phase4/seeds.ts';
import { level } from '../../support/phase4a/seeds.ts';
import { approved, appModules, company5, deliver5, eventsOf, gate5, recordsOf, reportSent, type Gate5 } from '../../support/phase5/app.ts';
import { again } from '../../support/phase2/users-api.ts';
import { asked } from '../../support/phase5/corrections.ts';
import { data, listed } from '../../support/phase5/figures.ts';
import type { Gate32 } from '../../support/phase3/api-2.ts';
import { lifecycle } from '../../support/phase3/lifecycle.ts';

let h: Harness;
let g: Gate5;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await gate5(h);
});
afterAll(async () => {
  await g?.worker.stop();
  g?.close();
  await h?.close();
});

/** Archived or back (D-23): archiving only stops the person signing in, so the account's state is what matters here. */
async function setAccount(userId: string, status: 'active' | 'deactivated'): Promise<void> {
  const set = (to: string, at: string) => h.ownerQuery(`UPDATE identity.users SET status = '${to}', deactivated_at = ${at} WHERE user_id = $1`, [userId]);
  if (status === 'deactivated') await set('deactivated', 'now()');
  else {
    // The database lets an archived account only be invited again; accepting then makes it active.
    await set('invited', 'NULL');
    await set('active', 'NULL');
  }
}
const financialRows = async (companyId: string) => [
  (await h.ownerQuery('SELECT 1 FROM financial.records WHERE company_id = $1', [companyId])).rowCount,
  (await eventsOf(h, companyId)).filter((e) => e.source_module === 'financial_normalization').length,
];
const classify = (companyId: string, userId: string, classification: 'employee' | 'contractor') =>
  h.ownerQuery('UPDATE operational.worker_profiles SET classification = $3 WHERE company_id = $1 AND user_id = $2', [companyId, userId, classification]);
const jobStatus = async (jobId: string) => (await h.ownerQuery<{ status: string }>('SELECT status FROM operational.jobs WHERE job_id = $1', [jobId])).rows[0]!.status;

describe('G5-68 an archived worker’s hours', () => {
  it('G5-68: three entries at the rate frozen for each shift, the classification of each approval, nothing written by archive or return', async () => {
    const { w, t } = await company5(h);
    await classify(w.companyId, w.worker1.userId, 'employee');
    const first = await timesheet(h, w, {});
    const second = await timesheet(h, w, {});
    const third = await timesheet(h, w, {});
    sent(await post(g.gate, t.p1, `/timesheets/${third.id}/open`), 200);
    sent(await post(g.gate, t.p1, `/timesheets/${third.id}/reject`, { reason: 'Gate rejection' }), 200);
    const people = lifecycle(h, g.gate as unknown as Gate32, w.companyId, t.c1, appModules);
    const before = await financialRows(w.companyId);
    // The real command, with the CEO's password and code, then the delivery of what it told.
    await people.archive(w.worker1.userId, again(g.gate));
    g.gate.clock.advanceSteps();
    await people.runOutbox();
    const told = await h.ownerQuery<{ status: string }>(
      `SELECT status FROM intelligence.event_outbox WHERE company_id = $1 AND event_type = 'UserDeactivated'`, [w.companyId]);
    expect(told.rows).toEqual([{ status: 'delivered' }]);
    expect(await financialRows(w.companyId)).toEqual(before);
    await seedWorkerRate(h, w.companyId, w.worker1.userId, w.ceo.userId, { rate: '50.00', setAt: new Date() });
    await approved(g, t.p1, 'timesheets', first.id);
    const [one] = await recordsOf(h, first.id);
    await classify(w.companyId, w.worker1.userId, 'contractor');
    const archived = await financialRows(w.companyId);
    await people.reactivate(w.worker1.userId, 'worker');
    const w1 = await people.comeBack(w.worker1, 'worker');
    expect(await financialRows(w.companyId)).toEqual(archived);
    await seedWorkerRate(h, w.companyId, w.worker1.userId, w.ceo.userId, { rate: '70.00', setAt: new Date() });
    await approved(g, t.p1, 'timesheets', second.id);
    const sheet = { submissionId: randomUUID(), shiftId: third.shift.shiftId, rejectedSubmissionRef: third.id, workedSeconds: 3600, breakMinutes: 0, offlineQueued: false };
    sent(await post(g.gate, w1, '/me/timesheets', sheet));
    await approved(g, t.c1, 'timesheets', sheet.submissionId);
    const made = [one!, ...(await recordsOf(h, second.id)), ...(await recordsOf(h, sheet.submissionId))];
    expect(made.map((r) => [r.amount, r.entry.classification])).toEqual([['18.00', 'employee'], ['18.00', 'contractor'], ['18.00', 'contractor']]);
    expect(await recordsOf(h, first.id)).toEqual([one]);
  });
});

describe('G5-71 a leaver’s cost and report', () => {
  it('G5-71: made as for anyone, and the worker process moves the level', async () => {
    const { w, t } = await company5(h);
    const cost = await sentExpense(g as never, t.w1, w.j1, { billableToClient: true });
    const sheet = await reportSent(h, g, w, t.w1, {
      stockLines: [{ stockItemId: w.items[0], quantity: '2' }], equipmentLines: [{ assetId: w.assets[0], durationMinutes: 60 }],
    });
    await setAccount(w.worker1.userId, 'deactivated');
    await approved(g, t.c1, 'expenses', cost);
    await approved(g, t.c1, 'reports', sheet);
    expect((await recordsOf(h, cost)).map((r) => [r.record_type, r.worker_id])).toEqual([['expense_entry', w.worker1.userId], ['invoice_line_item', w.worker1.userId]]);
    expect((await recordsOf(h, sheet)).map((r) => r.record_type)).toEqual(['equipment_usage_record', 'inventory_mutation']);
    await deliver5(h, g, w.companyId);
    expect(await level(h, w.companyId, w.items[0], w.depot)).toBe(8);
    const read = (await listed(g, t.c1)).map((r) => [r.recordType, r.worker?.userId, r.worker?.archived]);
    expect(read).toHaveLength(4);
    for (const [type, userId, archived] of read) expect([type, userId, archived]).toEqual([type, w.worker1.userId, true]);
  });
});

describe('G5-74 hours that arrive late', () => {
  it('G5-74: accepted on a closed and on a cancelled job, one entry each at the rate at the shift’s end; declined, nothing; a late report refused', async () => {
    const { w, t } = await company5(h);
    // The late report's shift is one that ended while the job was open.
    const shift = await endedShift(h, w);
    await walkJob(h, w.companyId, w.j1, 'closed', w.ceo.userId);
    await walkJob(h, w.companyId, w.j2, 'cancelled', w.ceo.userId);
    const held = (jobId: string, assignmentId: string, from: number) =>
      seedHeld(h, { companyId: w.companyId, jobId, workerId: w.worker1.userId, assignmentId, startedAt: at(w, from), endedAt: at(w, from + 3600) });
    const onClosed = await held(w.j1, w.assignments.w1j1, -90000);
    const onCancelled = await held(w.j2, w.assignments.w1j2, -80000);
    const declined = await held(w.j1, w.assignments.w1j1, -70000);
    await seedWorkerRate(h, w.companyId, w.worker1.userId, w.ceo.userId, { rate: '60.00', setAt: new Date() });
    const labour = async () => {
      const [ceo, pm] = await Promise.all([t.c1, t.p1].map((token) => data(g, token, `/jobs/${w.j1}/totals`)));
      return [ceo.labourCost, pm.labourCost];
    };
    expect(await labour()).toEqual(['0.00', '0.00']);
    for (const shiftId of [onClosed, onCancelled]) sent(await call(g.gate, 'post', `/held-hours/${shiftId}/accept`, t.c1, { reason: 'Gate accepted' }), 200);
    sent(await call(g.gate, 'post', `/held-hours/${declined}/decline`, t.c1, { reason: 'Gate declined' }), 200);
    const found = await h.ownerQuery<{ shift_id: string; job_id: string; amount: string }>(
      `SELECT t.shift_id, r.job_id, r.amount FROM financial.records r JOIN financial.timesheet_entries t USING (company_id, record_id) WHERE r.company_id = $1 ORDER BY t.started_at`,
      [w.companyId],
    );
    expect(found.rows).toEqual([
      { shift_id: onClosed, job_id: w.j1, amount: '18.00' },
      { shift_id: onCancelled, job_id: w.j2, amount: '18.00' },
    ]);
    expect([await jobStatus(w.j1), await jobStatus(w.j2)]).toEqual(['closed', 'cancelled']);
    const res = await post(g.gate, t.w1, '/me/reports', report(shift.shiftId));
    expect([res.status, res.body.error?.code]).toEqual([422, 'JOB_NOT_OPEN']);
    expect(await labour()).toEqual(['18.00', '18.00']);
    const accepted = (await h.ownerQuery<{ record_id: string }>(
      'SELECT record_id FROM financial.timesheet_entries WHERE company_id = $1 AND shift_id = $2', [w.companyId, onClosed])).rows[0]!.record_id;
    await asked(g, t.p1, accepted, { workedSeconds: 1800, billableSeconds: 1800 });
  });
  // G5-74's two exports around an acceptance are in g5-74-export.test.ts.
});

describe('G5-78 costs on finished jobs, and a leaver’s entered again', () => {
  it('G5-78: a late billable and non-billable cost on a closed and a cancelled job: entries, one charge, status unchanged', async () => {
    const { w, t } = await company5(h);
    await walkJob(h, w.companyId, w.j1, 'closed', w.ceo.userId);
    await walkJob(h, w.companyId, w.j2, 'cancelled', w.ceo.userId);
    const billed = await sentExpense(g as never, t.w1, w.j1, { billableToClient: true });
    const not = await sentExpense(g as never, t.w1, w.j2, {});
    await approved(g, t.c1, 'expenses', billed);
    await approved(g, t.p2, 'expenses', not);
    expect((await recordsOf(h, billed)).map((r) => r.record_type)).toEqual(['expense_entry', 'invoice_line_item']);
    expect((await recordsOf(h, not)).map((r) => r.record_type)).toEqual(['expense_entry']);
    expect([await jobStatus(w.j1), await jobStatus(w.j2)]).toEqual(['closed', 'cancelled']);
  });

  it('G5-78: the CEO enters an archived worker’s rejected cost and report again: the records are the worker’s, sent by the CEO', async () => {
    const { w, t } = await company5(h);
    const cost = await sentExpense(g as never, t.w2, w.j1, {});
    const shift = await endedShift(h, w, 'w2');
    const lines = { stockLines: [{ stockItemId: w.items[0], quantity: '1' }] };
    const sheet = await reportSent(h, g, w, t.w2, lines, shift);
    for (const [kind, id] of [['expenses', cost], ['reports', sheet]] as const) {
      sent(await post(g.gate, t.c1, `/${kind}/${id}/open`), 200);
      sent(await post(g.gate, t.c1, `/${kind}/${id}/reject`, { reason: 'Gate rejection' }), 200);
    }
    await setAccount(w.worker2.userId, 'deactivated');
    // A second rejected cost, entered again once its job is closed.
    const finished = await sentExpense(g as never, t.w1, w.j2, {});
    sent(await post(g.gate, t.c1, `/expenses/${finished}/open`), 200);
    sent(await post(g.gate, t.c1, `/expenses/${finished}/reject`, { reason: 'Gate rejection' }), 200);
    await setAccount(w.worker1.userId, 'deactivated');
    await walkJob(h, w.companyId, w.j2, 'closed', w.ceo.userId);
    const onClosed = expense(w.j2, { dateIncurred: ownDate(), rejectedSubmissionRef: finished });
    sent(await post(g.gate, t.c1, '/me/expenses', onClosed));
    await approved(g, t.c2, 'expenses', onClosed.submissionId as string);
    expect((await recordsOf(h, onClosed.submissionId as string)).map((r) => [r.worker_id, r.submitted_by])).toEqual([[w.worker1.userId, w.ceo.userId]]);
    const costAgain = expense(w.j1, { dateIncurred: ownDate(), rejectedSubmissionRef: cost });
    const sheetAgain = report(shift.shiftId, { ...lines, rejectedSubmissionRef: sheet });
    sent(await post(g.gate, t.c1, '/me/expenses', costAgain));
    sent(await post(g.gate, t.c1, '/me/reports', sheetAgain));
    await approved(g, t.c2, 'expenses', costAgain.submissionId as string);
    await approved(g, t.c2, 'reports', sheetAgain.submissionId as string);
    for (const id of [costAgain.submissionId, sheetAgain.submissionId] as string[]) {
      const records = await recordsOf(h, id);
      expect(records.length).toBe(1);
      expect([records[0]!.worker_id, records[0]!.submitted_by]).toEqual([w.worker2.userId, w.ceo.userId]);
    }
    const told = (await eventsOf(h, w.companyId)).filter((e) => e.source_module === 'financial_normalization' && e.payload.submissionId !== onClosed.submissionId && e.event_type !== 'InvoiceLineItemCreated');
    expect([...new Set(told.map((e) => e.payload.workerId))]).toEqual([w.worker2.userId]);
    await deliver5(h, g, w.companyId);
    const moved = await h.ownerQuery<{ worker_id: string }>(`SELECT worker_id FROM inventory.stock_movements WHERE company_id = $1 AND kind = 'usage'`, [w.companyId]);
    expect(moved.rows).toEqual([{ worker_id: w.worker2.userId }]);
  });
  it.todo('G5-78: `expenseApproved` with `arrivedLate: false` on a closed job faults: proved in financial_normalization/approval-effects.db.test.ts, no seam from the gate');
});

describe('G5-83 direct costs', () => {
  const two = { reason: 'Gate reason one\nGate reason two', description: 'Gate line one\nGate line two' };
  const directCost = async (token: string, jobId: string, more: Record<string, unknown>) => {
    const body = direct(jobId, more);
    sent(await post(g.gate, token, '/direct-costs', body));
    return body.submissionId as string;
  };

  // A record given its adder as worker is refused by the database's `*_matches_source` trigger: it shows as a `500`.
  it('G5-83 (a, b, d): nothing before the CEO approves; then no worker and both lines; the CEO’s own at once; on a closed job too', async () => {
    const { w, t } = await company5(h);
    const asked = await directCost(t.p1, w.j1, { billableToClient: true, ...two });
    expect(await recordsOf(h, asked)).toEqual([]);
    await approved(g, t.c1, 'expenses', asked);
    const records = await recordsOf(h, asked);
    expect(records.map((r) => [r.record_type, r.worker_id, r.submitted_by, r.is_direct])).toEqual([
      ['expense_entry', null, w.pm1.userId, true], ['invoice_line_item', null, w.pm1.userId, true],
    ]);
    expect([records[0]!.cost.direct_reason, records[0]!.cost.description]).toEqual([two.reason, two.description]);

    const own = await directCost(t.c1, w.j1, {});
    expect((await recordsOf(h, own)).map((r) => [r.record_type, r.worker_id])).toEqual([['expense_entry', null]]);

    await walkJob(h, w.companyId, w.j1, 'closed', w.ceo.userId);
    const late = await directCost(t.p1, w.j1, {});
    await approved(g, t.c1, 'expenses', late);
    expect((await recordsOf(h, late)).map((r) => r.record_type)).toEqual(['expense_entry']);
    expect(await jobStatus(w.j1)).toBe('closed');

    const told = (await eventsOf(h, w.companyId)).filter((e) => e.source_module === 'financial_normalization');
    expect([...new Set(told.map((e) => e.event_type))].sort()).toEqual(['ExpenseEntryCreated', 'InvoiceLineItemCreated']);
    expect(told.filter((e) => e.event_type === 'ExpenseEntryCreated').map((e) => e.payload.workerId)).toEqual([null, null, null]);
    expect((await h.ownerQuery(`SELECT 1 FROM inventory.stock_movements WHERE company_id = $1 AND kind = 'usage'`, [w.companyId])).rowCount).toBe(0);
  });
  it('G5-83 (c): a direct cost with a receipt is made only when the CEO opens and approves it', async () => {
    const { w, t } = await company5(h);
    const receipt = file(100);
    const id = await directCost(t.c1, w.j1, { amount: '30.00', receipt });
    expect(await recordsOf(h, id)).toEqual([]);
    const to = sent(await post(g.gate, t.c1, `/me/files/${receipt.fileId}/upload`), 200);
    const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(receipt.byteSize - 3)]);
    expect((await request(g.gate.app).put(to.url).set('Content-Type', 'image/jpeg').set(to.headers ?? {}).send(bytes)).status).toBe(204);
    sent(await post(g.gate, t.c1, `/me/files/${receipt.fileId}/confirm`), 200);
    expect(await recordsOf(h, id)).toEqual([]);
    await approved(g, t.c1, 'expenses', id);
    const records = await recordsOf(h, id);
    expect(records.map((r) => [r.record_type, r.worker_id, r.cost.receipt_file_id])).toEqual([['expense_entry', null, receipt.fileId]]);
  });
  // G5-83's payroll list (no direct cost in it) is covered by g5-46-export.test.ts.
});
