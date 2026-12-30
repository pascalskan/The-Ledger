/**
 * Phase 5 gate, part 5.3: job totals, the prototype's job, one total for both readers, and the warning when a charge and
 * its cost differ (spec 9.4: G5-29, 30, 82; 9.5: G5-87 as far as it needs no correction command; 1.7, 4.6, 4.7).
 * Every expected figure is worked out by hand. Corrections are seeded by the owner.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { spyOnStatements } from '../../support/phase1/statement-spy.ts';
import { seedWorkerProfile } from '../../support/phase3/part-1.ts';
import { moveJob, seedAssignment } from '../../support/phase3/part-2.ts';
import { decide, seedHeld } from '../../support/phase3/shifts.ts';
import { at } from '../../support/phase4/app.ts';
import { jobIn } from '../../support/phase4/intake.ts';
import { committed } from '../../support/phase4/seeds.ts';
import { seedAsset, seedItem, seedMovement } from '../../support/phase4a/seeds.ts';
import { approved, company5, gate5, type Gate5, type Tokens } from '../../support/phase5/app.ts';
import {
  approvedCost, approvedHours, approvedUsage, corrected, data, get5, idsOf, listed, pages, requested, shiftOf, status,
} from '../../support/phase5/figures.ts';
import * as p5 from '../../support/phase5/seeds.ts';
import type { World } from '../../support/phase5/world.ts';
import { seedUser } from '../../support/users.ts';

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

const item = async (w: World, cost: string) => {
  const id = await seedItem(h, w, { cost, name: `Gate item ${cost}` });
  await seedMovement(h, w as never, { itemId: id, locationId: w.depot, quantity: '100' });
  return id;
};
const asset = async (w: World, rate: string) => (await seedAsset(h, w, { rate })).assetId;

const totalsOf = (g5: Gate5, token: string, jobId: string) => data(g5, token, `/jobs/${jobId}/totals`);
const figures = (jobId: string, more: Record<string, unknown> = {}) => ({
  jobId, currency: 'GBP', labourCost: '0.00', expenseCost: '0.00', materialsCost: '0.00', equipmentCost: '0.00', totalCost: '0.00',
  rechargedExpenses: '0.00', notYetInvoiced: '0.00', margin: null, marginPercent: null, marginUnavailableReason: 'no_invoiced_line',
  otherCurrencies: [], pendingRequests: 0, ...more,
});

// ---------------------------------------------------------------------------
// G5-29
// ---------------------------------------------------------------------------

describe('G5-29 the totals of one job', () => {
  it('G5-29: all five kinds, a direct cost, another currency, corrections and what waits: the same exact figures for C1 and the job’s PM', async () => {
    const { w, t } = await company5(h);
    await approvedHours(h, g, w, t.c1, { shift: await shiftOf(h, w), rate: '18.00', gross: '18.00' });
    const raised = await approvedHours(h, g, w, t.c1, { shift: await shiftOf(h, w), rate: '18.00', gross: '18.00' });
    await corrected(h, w, raised.record.record_id, { new_unit_value: '20.00' });
    // Halves of a penny: 2.5 × 0.0500 and 30 minutes at 0.25 an hour are both 0.125, away from zero 0.13.
    await approvedUsage(h, g, t.c1, await shiftOf(h, w), {
      stock: [{ itemId: await item(w, '3.2500'), quantity: '2' }, { itemId: await item(w, '0.0500'), quantity: '2.5' }],
      equipment: [{ assetId: await asset(w, '12.00'), minutes: 90 }, { assetId: await asset(w, '0.25'), minutes: 30 }],
    });
    await approvedCost(h, g, w, t.c1, { amount: '12.50', billable: true });
    const plain = await approvedCost(h, g, w, t.c1, { amount: '100.00' });
    await approvedCost(h, g, w, t.c2, { amount: '30.00', billable: true, submitterId: w.ceo.userId, directReason: 'Gate direct reason' });
    await approvedCost(h, g, w, t.c1, { amount: '40.00', billable: true, currency: 'EUR' });
    const gone = await approvedCost(h, g, w, t.c1, { amount: '55.55', billable: true });
    // The cost is void; its charge is its own record and stays (D-49).
    await corrected(h, w, gone.entry, 'void');
    await requested(h, w, plain.entry, 'void');
    await committed(h, (c) => p5.pendingExpense(c, { companyId: w.companyId, jobId: w.j1, submitterId: w.worker1.userId, amount: '999.99', billable: true }));
    const wanted = figures(w.j1, {
      labourCost: '38.00', expenseCost: '142.50', materialsCost: '6.63', equipmentCost: '18.13', totalCost: '205.26',
      rechargedExpenses: '98.05', notYetInvoiced: '98.05', otherCurrencies: [{ currency: 'EUR', expenseCost: '40.00', rechargedExpenses: '40.00' }],
      pendingRequests: 1,
    });
    expect(await totalsOf(g, t.c1, w.j1)).toEqual(wanted);
    expect(await totalsOf(g, t.p1, w.j1)).toEqual(wanted);
    expect(await status(g, t.p2, `/jobs/${w.j1}/totals`)).toBe(404);
    // A job with nothing approved, and no such job.
    expect(await totalsOf(g, t.c1, w.j2)).toEqual(figures(w.j2));
    expect(await status(g, t.c1, `/jobs/${randomUUID()}/totals`)).toBe(404);
  });

  it('G5-29: the largest line and a penny add exactly, in decimals', async () => {
    const { w, t } = await company5(h);
    const big = await item(w, '99999999.9999');
    const shift = await shiftOf(h, w, { jobId: w.j2, assignmentId: w.assignments.w1j2 });
    await approvedUsage(h, g, t.c1, shift, { stock: [{ itemId: big, quantity: '999999999.999' }] });
    await approvedCost(h, g, w, t.c1, { amount: '0.01', jobId: w.j2 });
    expect(await totalsOf(g, t.c1, w.j2)).toEqual(figures(w.j2, {
      materialsCost: '99999999999800000.00', expenseCost: '0.01', totalCost: '99999999999800000.01',
    }));
  });
});

// ---------------------------------------------------------------------------
// G5-30
// ---------------------------------------------------------------------------

// The differences from the prototype's `getJobFinancialSummary` (1.7, 10), none of them a figure of this route: no
// labour, materials or equipment revenue from client day rates; no 15% mark-up on the expense (212.75 there, 185.00
// here); no margin until invoicing (D-07).
describe('G5-30 the prototype’s kitchen extraction job', () => {
  it('G5-30: 896.00, 84.00, 1200.00 and 185.00; 2365.00; 185.00 recharged; no margin, with the reason', async () => {
    const { w, t } = await company5(h);
    // Sophie Taylor 32 h and Ben Hughes 24 h at 16.00, as seven days of eight hours.
    for (const [worker, assignmentId, days] of [[w.worker1.userId, w.assignments.w1j1, 4], [w.worker2.userId, w.assignments.w2j1, 3]] as const) {
      for (let i = 0; i < days; i += 1) {
        await approvedHours(h, g, w, t.c1, { shift: await shiftOf(h, w, { hours: 8, workerId: worker, assignmentId }), rate: '16.00', gross: '128.00' });
      }
    }
    // 40 isolating valves at 2.10; the canopy lift 16 h at 420 a day of 8, the van 24 h at 120.
    await approvedUsage(h, g, t.c1, await shiftOf(h, w), {
      stock: [{ itemId: await item(w, '2.1000'), quantity: '40' }],
      equipment: [{ assetId: await asset(w, '52.50'), minutes: 960 }, { assetId: await asset(w, '15.00'), minutes: 1440 }],
    });
    await approvedCost(h, g, w, t.c1, { amount: '185.00', billable: true, description: 'Skip hire - waste removal' });
    const wanted = figures(w.j1, {
      labourCost: '896.00', materialsCost: '84.00', equipmentCost: '1200.00', expenseCost: '185.00', totalCost: '2365.00',
      rechargedExpenses: '185.00', notYetInvoiced: '185.00',
    });
    expect(await totalsOf(g, t.c1, w.j1)).toEqual(wanted);
    expect(await totalsOf(g, t.p1, w.j1)).toEqual(wanted);
  });
});

// ---------------------------------------------------------------------------
// G5-82
// ---------------------------------------------------------------------------

describe('G5-82 one total for the CEO and the job’s PM (D-50)', () => {
  it('G5-82: ordinary, typed and closed by the PM, the PM’s own, late on a closed job and after the job changed hands: always equal, nothing left out', async () => {
    const { w, t } = await company5(h);
    const p1 = w.pm1.userId;
    await seedWorkerProfile(h, w.companyId, p1, w.ceo.userId);
    const own = await seedAssignment(h, w.companyId, w.j1, p1, w.ceo.userId, { assignedAt: at(w, -30 * 86400) });
    const both = async (jobId: string, pm: string, labour: string, label: string) => {
      const ceo = await totalsOf(g, t.c1, jobId);
      expect([label, await totalsOf(g, pm, jobId)]).toEqual([label, ceo]);
      expect([label, ceo.labourCost, ceo.totalCost]).toEqual([label, labour, labour]);
    };
    await both(w.j1, t.p1, '0.00', 'before');
    const steps: ReadonlyArray<readonly [string, string, () => Promise<unknown>]> = [
      ['W1 one hour', '18.00', async () => approvedHours(h, g, w, t.c1, { shift: await shiftOf(h, w), rate: '18.00', gross: '18.00' })],
      ['W2 two hours', '58.00', async () => approvedHours(h, g, w, t.c1, {
        shift: await shiftOf(h, w, { hours: 2, workerId: w.worker2.userId, assignmentId: w.assignments.w2j1 }), rate: '20.00', gross: '40.00',
      })],
      ['typed by P1', '76.00', async () => approvedHours(h, g, w, t.c1, {
        shift: await shiftOf(h, w), rate: '18.00', gross: '18.00', timesheet: { recorded_by: p1 },
      })],
      ['closed by P1', '136.00', async () => approvedHours(h, g, w, t.c1, {
        shift: await shiftOf(h, w, { hours: 3 }), rate: '20.00', gross: '60.00',
        timesheet: { pm_closed: true, pm_closed_by: p1, pm_close_reason: 'Gate close reason' },
      })],
      ['P1’s own hour as a worker', '148.00', async () => approvedHours(h, g, w, t.c1, {
        shift: await shiftOf(h, w, { workerId: p1, assignmentId: own }), rate: '12.00', gross: '12.00',
      })],
    ];
    for (const [label, labour, approve] of steps) {
      await approve();
      await both(w.j1, t.p1, labour, label);
    }

    /** Hours held for a finished job, accepted through Operational's own route. */
    const late = async (jobId: string, assignmentId: string, from: number) => {
      const shiftId = await seedHeld(h, {
        companyId: w.companyId, jobId, assignmentId, workerId: w.worker1.userId, startedAt: at(w, from), endedAt: at(w, from + 3600),
      });
      const res = await decide(g.gate, t.c1, shiftId, 'accept');
      expect([res.status, res.body?.error?.code]).toEqual([200, undefined]);
      const sent = await h.ownerQuery<{ submission_id: string }>(
        'SELECT submission_id FROM review.submissions WHERE company_id = $1 AND shift_id = $2', [w.companyId, shiftId]);
      await approved(g, t.c1, 'timesheets', sent.rows[0]!.submission_id);
    };
    const j4 = await jobIn(h, w as never, 'closed', [w.worker1.userId]);
    await both(j4.jobId, t.p1, '0.00', 'J4 before');
    await late(j4.jobId, j4.assignments[0]!, -2_000_000);
    await both(j4.jobId, t.p1, '18.00', 'J4 late');

    await h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $3, updated_at = now() WHERE company_id = $1 AND job_id = $2', [w.companyId, w.j1, w.pm2.userId]);
    await both(w.j1, t.p2, '148.00', 'J1 with P2');
    expect(await status(g, t.p1, `/jobs/${w.j1}/totals`)).toBe(404);
    for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, w.companyId, w.j1, next, w.ceo.userId);
    await late(w.j1, w.assignments.w1j1, -2_100_000);
    await both(w.j1, t.p2, '166.00', 'J1 closed, late');
  });
  it.todo('G5-82: and after C1 corrects P1’s own entry (waits for part 5.4)');
});

// ---------------------------------------------------------------------------
// G5-87
// ---------------------------------------------------------------------------

describe('G5-87 the warning when a cost and its charge differ (D-49)', () => {
  const pair = (entry: string, line: string, cost: string, charge: string, chargeDiffers: boolean) => ({
    expenseRecordId: entry, expenseAmount: cost, lineRecordId: line, chargeAmount: charge, chargeDiffers,
  });

  /** Both records say the same; the filter lists exactly the records whose flag is true, once each, to all who may. */
  async function holds(t: Tokens, jobId: string, entry: string, line: string, cost: string, charge: string, flag: boolean, label: string) {
    for (const [who, token] of [['c1', t.c1], ['p1', t.p1]] as const) {
      for (const id of [entry, line]) {
        expect([label, who, (await data(g, token, `/records/${id}`)).charge]).toEqual([label, who, pair(entry, line, cost, charge, flag)]);
      }
    }
    const wanted = flag ? [entry, line].sort() : [];
    for (const [who, token, query] of [['c1', t.c1, ''], ['c1 job', t.c1, `&jobId=${jobId}`], ['p1', t.p1, ''], ['p1 job', t.p1, `&jobId=${jobId}`]] as const) {
      expect([label, who, idsOf(await listed(g, token, `/records?chargeDiffers=true${query}`))]).toEqual([label, who, wanted]);
    }
    expect([label, idsOf((await pages(g, t.c1, '/records?chargeDiffers=true', 1)).flat())]).toEqual([label, wanted]);
    expect([label, idsOf(await listed(g, t.c1, '/records?chargeDiffers=true&type=invoice_line_item'))]).toEqual([label, flag ? [line] : []]);
    expect([label, await listed(g, t.p2, '/records?chargeDiffers=true')]).toEqual([label, []]);
    expect([label, await status(g, t.p2, `/records?chargeDiffers=true&jobId=${jobId}`)]).toEqual([label, 404]);
  }

  it('G5-87: the entry voided, then its line too', async () => {
    const { w, t } = await company5(h);
    const made = await approvedCost(h, g, w, t.c1, { amount: '100.00', billable: true });
    const [entry, line] = [made.entry, made.line!];
    const unbilled = (await approvedCost(h, g, w, t.c1, { amount: '60.00' })).entry;
    await holds(t, w.j1, entry, line, '100.00', '100.00', false, 'at first');
    expect((await data(g, t.c1, `/records/${unbilled}`)).charge).toBeNull();
    await corrected(h, w, entry, 'void');
    await holds(t, w.j1, entry, line, '0.00', '100.00', true, 'the entry voided');
    expect((await totalsOf(g, t.c1, w.j1)).rechargedExpenses).toBe('100.00');
    await corrected(h, w, line, 'void');
    await holds(t, w.j1, entry, line, '0.00', '0.00', false, 'both voided');
    await corrected(h, w, unbilled, 'void');
    expect((await data(g, t.c1, `/records/${unbilled}`)).charge).toBeNull();
  });

  it('G5-87: the line’s amount changed to differ and back; a change of text alone says nothing', async () => {
    const { w, t } = await company5(h);
    const made = await approvedCost(h, g, w, t.c1, { amount: '100.00', billable: true });
    const [entry, line] = [made.entry, made.line!];
    await corrected(h, w, line, { new_amount: '80.00' });
    await holds(t, w.j1, entry, line, '100.00', '80.00', true, 'the line lowered');
    await corrected(h, w, line, { new_amount: '100.00' }, 1);
    await holds(t, w.j1, entry, line, '100.00', '100.00', false, 'and back');
    // A second billable cost, not voided, whose text alone changes.
    const second = await approvedCost(h, g, w, t.c1, { amount: '70.00', billable: true });
    await corrected(h, w, second.entry, { new_description: 'Gate changed text' });
    for (const id of [second.entry, second.line!]) expect((await data(g, t.c1, `/records/${id}`)).charge.chargeDiffers).toBe(false);
    await holds(t, w.j1, entry, line, '100.00', '100.00', false, 'text alone on another');
  });

  it('G5-87: a cost voided on the wrong job and sent again: both jobs mark it to the client until the first charge is voided', async () => {
    const { w, t } = await company5(h);
    const first = await approvedCost(h, g, w, t.c1, { amount: '400.00', billable: true });
    await corrected(h, w, first.entry, 'void');
    const again = await approvedCost(h, g, w, t.c1, { amount: '400.00', billable: true, jobId: w.j2 });
    await holds(t, w.j1, first.entry, first.line!, '0.00', '400.00', true, 'sent again');
    expect((await totalsOf(g, t.c1, w.j1)).rechargedExpenses).toBe('400.00');
    expect((await totalsOf(g, t.c1, w.j2)).rechargedExpenses).toBe('400.00');
    expect((await data(g, t.c1, `/records/${again.entry}`)).charge.chargeDiffers).toBe(false);
    await corrected(h, w, first.line!, 'void');
    await holds(t, w.j1, first.entry, first.line!, '0.00', '0.00', false, 'the first charge voided');
    expect((await totalsOf(g, t.c1, w.j1)).rechargedExpenses).toBe('0.00');
  });

  it('G5-87: the filter sends as many statements for 50 rows as for 2, and another company sees nothing', async () => {
    const { w, t } = await company5(h);
    const other = await company5(h);
    /** `n` billable costs of `n` people on one job, each voided. */
    const differing = async (jobId: string, n: number) => {
      const people: string[] = [];
      for (let i = 0; i < n; i += 1) people.push((await seedUser(h, { companyId: w.companyId, role: 'worker' })).userId);
      await committed(h, async (c) => {
        for (const submitterId of people) {
          const id = await p5.pendingExpense(c, { companyId: w.companyId, jobId, submitterId, billable: true });
          await p5.openSubmission(c, w.companyId, id, w.ceo.userId);
          await p5.approveSubmission(c, w.companyId, id, w.ceo.userId);
          const entry = await p5.expenseEntry(c, w.companyId, id);
          await p5.invoiceLine(c, w.companyId, id, entry);
          await p5.correct(c, { companyId: w.companyId, recordId: entry, kind: 'void', requestedBy: w.ceo.userId, approvedBy: w.ceo.userId });
        }
      });
    };
    await differing(w.j1, 1);
    await differing(w.j2, 25);
    const counted = async (token: string, jobId: string) => {
      const spy = spyOnStatements();
      try {
        const res = await get5(g, token, `/records?chargeDiffers=true&limit=100&jobId=${jobId}`);
        return [res.body.data.length, spy.statements.length];
      } finally {
        spy.restore();
      }
    };
    for (const [token1, token25] of [[t.c1, t.c1], [t.p1, t.p2]] as const) {
      const [small, large] = [await counted(token1, w.j1), await counted(token25, w.j2)];
      expect([small[0], large[0]]).toEqual([2, 50]);
      expect(large[1]).toBe(small[1]);
    }
    expect(await listed(g, other.t.c1, '/records?chargeDiffers=true')).toEqual([]);
  });
  it.todo('G5-87: the request detail (`chargeAfter`, `chargeStands`) and the approval’s answer (wait for part 5.4)');
});
