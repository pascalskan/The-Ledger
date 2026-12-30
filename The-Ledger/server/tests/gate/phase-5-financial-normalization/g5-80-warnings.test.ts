/** Phase 5 gate, part 5.4: a cost put back beside a second one, and hours above the shift (G5-80, 81; 4.7). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { at } from '../../support/phase4/app.ts';
import { seedShift } from '../../support/phase3/shifts.ts';
import { committed, insertTimesheet } from '../../support/phase4/seeds.ts';
import { approval, approved, company5, gate5, recordsOf, type Gate5, type Tokens } from '../../support/phase5/app.ts';
import { approve, asked, approvedRequest, correctedByRoute, requestDetail } from '../../support/phase5/corrections.ts';
import * as p5 from '../../support/phase5/seeds.ts';
import type { World } from '../../support/phase5/world.ts';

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

interface Cost {
  readonly amount?: string;
  readonly job?: 'j1' | 'j2';
  readonly by?: 'worker1' | 'worker2';
  readonly currency?: string;
  readonly date?: string;
}
/** A billable cost of W1 on J1, £400 on 5 January unless said otherwise, approved by C2; its expense entry. */
async function cost(w: World, t: Tokens, more: Cost = {}) {
  const submissionId = await committed(h, (c) =>
    p5.pendingExpense(c, {
      companyId: w.companyId, jobId: w[more.job ?? 'j1'], submitterId: w[more.by ?? 'worker1'].userId, amount: more.amount ?? '400.00',
      currency: more.currency, dateIncurred: more.date, billable: true,
    }));
  let res = await approval(g, t.c2, 'expenses', submissionId);
  if (res.body?.error?.code === 'RECEIPT_REASON_REQUIRED') res = await approval(g, t.c2, 'expenses', submissionId, { receiptOverrideReason: 'Gate receipt reason' });
  expect([res.status, res.body?.error?.code]).toEqual([200, undefined]);
  return (await recordsOf(h, submissionId)).find((r) => r.record_type === 'expense_entry')!.record_id as string;
}
const voided = (t: Tokens, recordId: string) => correctedByRoute(g, t.c1, t.c1, recordId, 'void');
const putBack = async (t: Tokens, recordId: string) => (await asked(g, t.c1, recordId, { amount: '400.00' })).requestId;
const detail = async (token: string, requestId: string) => (await requestDetail(g, token, requestId)).body.data;
const outcome = (res: any) => [res.status, res.body?.error?.code];

describe('G5-80 a cost put back beside a second one', () => {
  it('G5-80: listed to the CEO alone; approval must name it, and the audit holds the name', async () => {
    const { w, t } = await company5(h);
    const first = await cost(w, t);
    await voided(t, first);
    const second = await cost(w, t, { job: 'j2' });
    const requestId = await putBack(t, first);
    expect((await detail(t.c1, requestId)).costsToConfirm.map((c: any) => c.recordId)).toEqual([second]);
    expect(await detail(t.p1, requestId)).not.toHaveProperty('costsToConfirm');
    const bare = await approve(g, t.c1, requestId);
    expect(outcome(bare)).toEqual([409, 'COST_NOT_CONFIRMED']);
    expect(bare.body.error.details.records).toEqual([{ recordId: second, jobId: w.j2 }]);
    expect(outcome(await approve(g, t.c1, requestId, { confirmedCosts: [randomUUID()] }))).toEqual([400, 'VALIDATION_ERROR']);
    await approvedRequest(g, t.c1, requestId, { confirmedCosts: [second] });
    const audit = await h.ownerQuery(`SELECT * FROM audit.audit_entries WHERE company_id = $1 AND entry_type = 'correction_approved'`, [w.companyId]);
    expect(JSON.stringify(audit.rows)).toContain(second);
  });

  it.each<[string, Cost | 'voided', boolean]>([
    ['the second voided', 'voided', false], ['another worker', { by: 'worker2' }, false], ['another amount', { amount: '399.00' }, false],
    ['another currency', { currency: 'EUR' }, false], ['another date', { date: '2026-01-06' }, false],
  ])('G5-80: %s: nothing to name', async (_label, second) => {
    const { w, t } = await company5(h);
    const first = await cost(w, t);
    await voided(t, first);
    if (second === 'voided') await voided(t, await cost(w, t, { job: 'j2' }));
    else await cost(w, t, { job: 'j2', ...second });
    const requestId = await putBack(t, first);
    expect((await detail(t.c1, requestId)).costsToConfirm).toEqual([]);
    await approvedRequest(g, t.c1, requestId);
  });

  it.each<[string, string, boolean]>([['380.00', '400.00', true], ['400.00', '380.00', false]])(
    'G5-80: a second approved at £%s and corrected to £%s: listed %s', async (from, to, listed) => {
      const { w, t } = await company5(h);
      const first = await cost(w, t);
      await voided(t, first);
      const second = await cost(w, t, { job: 'j2', amount: from });
      await correctedByRoute(g, t.c1, t.c1, second, { amount: to });
      const requestId = await putBack(t, first);
      expect((await detail(t.c1, requestId)).costsToConfirm.map((c: any) => c.recordId)).toEqual(listed ? [second] : []);
      await approvedRequest(g, t.c1, requestId, listed ? { confirmedCosts: [second] } : {});
    });

  it('G5-80: a name on the adjustment of a cost not voided is `400`', async () => {
    const { w, t } = await company5(h);
    const first = await cost(w, t);
    const second = await cost(w, t, { job: 'j2' });
    const requestId = (await asked(g, t.c1, first, { amount: '399.00' })).requestId;
    expect(outcome(await approve(g, t.c1, requestId, { confirmedCosts: [second] }))).toEqual([400, 'VALIDATION_ERROR']);
  });
});

let from = 0;
/** Hours of W1 on a shift of `span` seconds, with these worked and billable, approved; the record. */
async function hours(w: World, t: Tokens, span: number, v: { worked: number; billable?: number; breakMinutes?: number; fraction?: boolean }, start?: number) {
  const begins = start ?? (from += 100_000);
  const startedAt = at(w, begins);
  const endedAt = new Date(new Date(at(w, begins + span)).getTime() + (v.fraction ? 500 : 0)).toISOString();
  const made = {
    companyId: w.companyId, jobId: w.j1, workerId: w.worker1.userId, assignmentId: w.assignments.w1j1, startedAt, endedAt,
    breakMinutes: v.breakMinutes ?? 0,
  };
  const shift = { ...made, shiftId: await seedShift(h, made) };
  const submissionId = await committed(h, (c) =>
    insertTimesheet(c, w, shift, {
      timesheet: { worked_seconds: v.worked, break_minutes: v.breakMinutes ?? 0 },
      pricing: { worked_seconds: v.worked, billable_seconds: v.worked, rate: '18.00', gross_value: ((v.worked * 18) / 3600).toFixed(2) },
    }));
  await approved(g, t.c2, 'timesheets', submissionId,
    v.billable === undefined ? {} : { billableSeconds: v.billable, billableAdjustmentReason: 'Gate billable reason' });
  return { submissionId, recordId: (await recordsOf(h, submissionId))[0]!.record_id as string, begins };
}
/** What a request that states no value shows of the entry as it stands. */
const shown = async (t: Tokens, recordId: string) => detail(t.c1, (await asked(g, t.c1, recordId, {})).requestId);

describe('G5-81 hours above the shift', () => {
  it('G5-81: marked where worked is above start to end, and nowhere else', async () => {
    const { w, t } = await company5(h);
    const long = await hours(w, t, 4 * 3600, { worked: 12 * 3600 });
    const fraction = await hours(w, t, 3600, { worked: 3600, fraction: true });
    const exact = await hours(w, t, 4 * 3600, { worked: 4 * 3600, breakMinutes: 30 });
    const billed = await hours(w, t, 4 * 3600, { worked: 5 * 3600, billable: 3 * 3600 });
    const marks = [];
    for (const entry of [long, fraction, exact, billed]) marks.push((await shown(t, entry.recordId)).hoursAboveShift);
    expect(marks).toEqual([true, false, false, true]);
    const untouched = await hours(w, t, 3600, { worked: 3600 });
    const raising = (await asked(g, t.c1, untouched.recordId, { workedSeconds: 7200 })).requestId;
    expect((await detail(t.c1, raising)).hoursAboveShift).toBe(true);
  });

  it('G5-81: worked time raised on an entry that overlaps another lists it, and names nothing', async () => {
    const { w, t } = await company5(h);
    const first = await hours(w, t, 7200, { worked: 3600 }, 900_000);
    const made = {
      companyId: w.companyId, jobId: w.j2, workerId: w.worker1.userId, assignmentId: w.assignments.w1j2,
      startedAt: at(w, 903_600), endedAt: at(w, 910_800),
    };
    const shift = { ...made, shiftId: await seedShift(h, made) };
    const submissionId = await committed(h, (c) => insertTimesheet(c, w, shift, {
      timesheet: { worked_seconds: 3600 }, pricing: { worked_seconds: 3600, billable_seconds: 3600, rate: '18.00', gross_value: '18.00' },
    }));
    await approved(g, t.c2, 'timesheets', submissionId, { confirmedOverlaps: [first.submissionId] });
    const requestId = (await asked(g, t.c1, first.recordId, { workedSeconds: 7200 })).requestId;
    const view = await detail(t.c1, requestId);
    expect([view.overlapsToConfirm, view.overlaps.map((o: any) => o.submissionId)]).toEqual([false, [submissionId]]);
    await approvedRequest(g, t.c1, requestId);
  });
  // G5-81's marked list and the export's answer are covered by g5-46-export.test.ts.
});
