/**
 * Phase 5 gate, part 5.4: who may ask and decide (spec 9.5: G5-35, 36, 85; 4.3, 4.7, D-36, D-48, D-49). Own records are
 * made through the approve routes; submissions entered again and direct costs are seeded waiting and approved the same
 * way.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { entriesOf } from '../../support/phase2/seed.ts';
import { seedWorkerProfile } from '../../support/phase3/part-1.ts';
import { rateAt } from '../../support/phase3/shifts.ts';
import { moveJob, seedAssignment } from '../../support/phase3/part-2.ts';
import { at } from '../../support/phase4/app.ts';
import { committed } from '../../support/phase4/seeds.ts';
import { seedItem, seedMovement } from '../../support/phase4a/seeds.ts';
import { approved, company5, deliver5, gate5, recordsOf, type Gate5, type Tokens } from '../../support/phase5/app.ts';
import { approve, approvedRequest, ask, askBody, asked, correctedByRoute, reject, type Values } from '../../support/phase5/corrections.ts';
import { approvedCost, approvedHours, approvedUsage, data, shiftOf } from '../../support/phase5/figures.ts';
import { refusedAsk, untouched5 } from '../../support/phase5/g4.ts';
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

const forbidden = async (companyId: string, work: () => PromiseLike<any>, code: 'FORBIDDEN' | 'OWN_RECORD', label = '') =>
  untouched5(h, companyId, async () => {
    const res = await work();
    expect([label, res.status, res.body?.error?.code]).toEqual([label, 403, code]);
    expect(res.body.data).toBeUndefined();
  });

// ---------------------------------------------------------------------------
// G5-35
// ---------------------------------------------------------------------------

describe('G5-35 a manager asks on managed jobs, whatever their state; only a CEO decides', () => {
  it('G5-35: P1 cannot decide; another’s job is not found, open or closed', async () => {
    const { w, t } = await company5(h);
    const id = (await approvedCost(h, g, w, t.c1, { amount: '50.00' })).entry;
    const theirs = (await approvedCost(h, g, w, t.c1, { amount: '60.00', jobId: w.j2 })).entry;
    const { requestId } = await asked(g, t.p1, id, { amount: '40.00' });
    await forbidden(w.companyId, () => approve(g, t.p1, requestId), 'FORBIDDEN', 'approve');
    await forbidden(w.companyId, () => reject(g, t.p1, requestId), 'FORBIDDEN', 'reject');
    for (const state of ['open', 'closed']) {
      if (state === 'closed') {
        for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, w.companyId, w.j2, next, w.ceo.userId);
      }
      await refusedAsk(h, g, w.companyId, t.p1, theirs, { amount: '10.00' }, 404, 'NOT_FOUND', { label: state });
    }
    // The twin: its own manager.
    await asked(g, t.p2, theirs, { amount: '10.00' });
  });

  it.each(['closed', 'cancelled'] as const)('G5-35: on a %s job P1 and C1 ask, P1 never with a rate, and the CEO decides what was asked before and after', async (end) => {
    const { w, t } = await company5(h);
    const before = (await approvedCost(h, g, w, t.c1, { amount: '50.00' })).entry;
    const rejectedBefore = (await approvedCost(h, g, w, t.c1, { amount: '51.00' })).entry;
    const byPm = (await approvedCost(h, g, w, t.c1, { amount: '52.00' })).entry;
    const byCeo = (await approvedCost(h, g, w, t.c1, { amount: '53.00' })).entry;
    const hours = (await approvedHours(h, g, w, t.c1, { shift: await shiftOf(h, w), rate: '18.00', gross: '18.00' })).record.record_id;
    const first = await asked(g, t.p1, before, { amount: '40.00' });
    const second = await asked(g, t.p1, rejectedBefore, 'void');
    if (end === 'closed') for (const next of ['pending_closure', 'closed'] as const) await moveJob(h, w.companyId, w.j1, next, w.ceo.userId);
    else await moveJob(h, w.companyId, w.j1, 'cancelled', w.ceo.userId);
    await refusedAsk(h, g, w.companyId, t.p1, hours, { rate: '19.00' }, 400, 'VALIDATION_ERROR');
    await asked(g, t.p1, hours, { workedSeconds: 1800, billableSeconds: 1800 });
    const after = await asked(g, t.p1, byPm, { amount: '41.00' });
    const own = await asked(g, t.c1, byCeo, 'void');
    for (const request of [first, after, own]) await approvedRequest(g, t.c1, request.requestId);
    expect((await reject(g, t.c1, second.requestId)).status).toBe(200);
    expect((await data(g, t.c1, `/records/${before}`)).currentAmount).toBe('40.00');
  });
});

// ---------------------------------------------------------------------------
// G5-36
// ---------------------------------------------------------------------------

/** C1 or P1 as once a worker on J1: a profile and an assignment, and a shift of their own. */
async function worked(w: World, userId: string) {
  await seedWorkerProfile(h, w.companyId, userId, w.ceo2.userId);
  // Every worker has a rate: a report's approval reads the shift as Operational holds it.
  await rateAt(h, w.companyId, userId, w.ceo2.userId, '18.00', '2020-01-01T00:00:00Z');
  const assignmentId = await seedAssignment(h, w.companyId, w.j1, userId, w.ceo2.userId, { assignedAt: at(w, -30 * 86400) });
  return () => shiftOf(h, w, { workerId: userId, assignmentId });
}
const deactivate = (userId: string) =>
  h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [userId]);

/** An expense that `by` entered again for W2, seeded waiting. */
const reenteredCost = (w: World, by: string, amount: string) =>
  committed(h, async (c) => {
    const first = await p5.pendingExpense(c, { companyId: w.companyId, jobId: w.j1, submitterId: w.worker2.userId, amount, billable: true });
    await p5.openSubmission(c, w.companyId, first, w.ceo2.userId);
    await p5.rejectSubmission(c, w.companyId, first, w.ceo2.userId);
    return p5.pendingExpense(c, { companyId: w.companyId, jobId: w.j1, submitterId: by, amount, billable: true, workOf: w.worker2.userId, rejectedRef: first });
  });

interface Own {
  w: World;
  t: Tokens;
  /** C1's own. */
  hours: string; cost: string; costLine: string; stock: string;
  /** Entered again by C1 for W2. */
  again: string; againLine: string; againStock: string;
  /** P1's own timesheet and cost, and what P1 entered again. */
  pmHours: string; pmCost: string; pmLine: string; pmAgain: string; pmAgainLine: string;
}

async function own(): Promise<Own> {
  const { w, t } = await company5(h);
  const item = await seedItem(h, w, { cost: '2.5000', name: 'Gate own item' });
  await seedMovement(h, w as never, { itemId: item, locationId: w.depot, quantity: '100' });
  const c1Shift = await worked(w, w.ceo.userId);
  const p1Shift = await worked(w, w.pm1.userId);
  const hoursOf = async (shift: ReturnType<typeof c1Shift>) =>
    (await approvedHours(h, g, w, t.c2, { shift: await shift, rate: '18.00', gross: '18.00' })).record.record_id as string;
  const hours = await hoursOf(c1Shift());
  const pmHours = await hoursOf(p1Shift());
  const mine = await approvedCost(h, g, w, t.c2, { amount: '21.00', billable: true, submitterId: w.ceo.userId });
  const theirs = await approvedCost(h, g, w, t.c2, { amount: '22.00', billable: true, submitterId: w.pm1.userId });
  const [stock] = await approvedUsage(h, g, t.c2, await c1Shift(), { stock: [{ itemId: item, quantity: '2' }] });
  const againId = await reenteredCost(w, w.ceo.userId, '23.00');
  const pmAgainId = await reenteredCost(w, w.pm1.userId, '24.00');
  // W2's report, rejected, entered again by C1.
  const shift = await shiftOf(h, w, { workerId: w.worker2.userId, assignmentId: w.assignments.w2j1 });
  const reportId = await committed(h, async (c) => {
    const lines = { stock: [{ itemId: item, quantity: '3' }] };
    const first = await p5.pendingReport(c, shift, lines);
    await p5.openSubmission(c, w.companyId, first, w.ceo2.userId);
    await p5.rejectSubmission(c, w.companyId, first, w.ceo2.userId);
    return p5.pendingReport(c, shift, { ...lines, submitterId: w.ceo.userId, workOf: w.worker2.userId, rejectedRef: first });
  });
  await deactivate(w.worker2.userId);
  for (const [kind, id] of [['expenses', againId], ['expenses', pmAgainId], ['reports', reportId]] as const) await approved(g, t.c2, kind, id);
  const of = async (submissionId: string, type: string) =>
    (await recordsOf(h, submissionId)).find((r) => r.record_type === type)!.record_id as string;
  return {
    w, t, hours, pmHours, cost: mine.entry, costLine: mine.line!, pmCost: theirs.entry, pmLine: theirs.line!,
    stock: stock!.record_id, again: await of(againId, 'expense_entry'), againLine: await of(againId, 'invoice_line_item'),
    againStock: await of(reportId, 'inventory_mutation'), pmAgain: await of(pmAgainId, 'expense_entry'), pmAgainLine: await of(pmAgainId, 'invoice_line_item'),
  };
}

const onlyCeoMark = async (companyId: string, type: string, recordId: string) => {
  const entries = (await entriesOf(h, companyId, type)).filter((e) => e.source_object_id === recordId);
  expect(entries).toHaveLength(1);
  return JSON.stringify([entries[0]!.new_value, entries[0]!.metadata]).includes('"onlyCeo":true');
};

/** C1 asks, approves; asks, rejects: each 200 on a client charge, with no mark (D-49). */
async function chargeByCeo(o: Own, lineId: string, amounts: readonly [string, string]): Promise<void> {
  const { requestId } = await asked(g, o.t.c1, lineId, { amount: amounts[0] });
  await approvedRequest(g, o.t.c1, requestId);
  const other = await asked(g, o.t.c1, lineId, { amount: amounts[1] });
  expect((await reject(g, o.t.c1, other.requestId)).status).toBe(200);
  expect(await onlyCeoMark(o.w.companyId, 'correction_approved', lineId)).toBe(false);
  const rejections = (await entriesOf(h, o.w.companyId, 'correction_rejected')).filter((e) => e.source_object_id === lineId);
  expect([rejections.length, JSON.stringify(rejections).includes('onlyCeo')]).toEqual([1, false]);
}

describe('G5-36 nobody corrects their own items', () => {
  it('G5-36(i)(iii): with another CEO active C1 and P1 neither ask nor decide on their own, C1 on any charge; C2 succeeds', async () => {
    const o = await own();
    const { w, t } = o;
    // A manager's request waits on one of C1's records: C1 may not decide it.
    const waiting = await asked(g, t.p1, o.cost, { amount: '20.00' });
    await forbidden(w.companyId, () => approve(g, t.c1, waiting.requestId), 'OWN_RECORD', 'approve own');
    await forbidden(w.companyId, () => reject(g, t.c1, waiting.requestId), 'OWN_RECORD', 'reject own');
    const asking = async (token: string, id: string, label: string) => {
      const body = await askBody(g, token, id, 'void');
      await forbidden(w.companyId, () => ask(g, token, id, body), 'OWN_RECORD', label);
    };
    for (const [label, id] of [['hours', o.hours], ['stock', o.stock], ['entered again', o.again], ['report entered again', o.againStock]] as const) {
      await asking(t.c1, id, `C1 ${label}`);
    }
    for (const [label, id] of [['hours', o.pmHours], ['cost', o.pmCost], ['line', o.pmLine], ['entered again', o.pmAgain], ['its line', o.pmAgainLine]] as const) {
      await asking(t.p1, id, `P1 ${label}`);
    }
    // And on what waits on an entry C1 entered again.
    const onAgain = await asked(g, t.p1, o.again, { amount: '19.00' });
    await forbidden(w.companyId, () => approve(g, t.c1, onAgain.requestId), 'OWN_RECORD', 'approve entered again');
    await forbidden(w.companyId, () => reject(g, t.c1, onAgain.requestId), 'OWN_RECORD', 'reject entered again');
    await chargeByCeo(o, o.costLine, ['31.00', '32.00']);
    await chargeByCeo(o, o.againLine, ['33.00', '34.00']);
    await approvedRequest(g, t.c2, waiting.requestId);
    expect((await reject(g, t.c2, onAgain.requestId)).status).toBe(200);
    for (const id of [o.hours, o.stock, o.again, o.againStock]) await correctedByRoute(g, t.c2, t.c2, id, 'void');
  });

  it('G5-36(ii)(iii): the only CEO decides another’s request on what they entered again, marked, and asks on it never', async () => {
    const o = await own();
    const { w, t } = o;
    await deactivate(w.ceo2.userId);
    const own1 = await askBody(g, t.c1, o.again, 'void');
    await forbidden(w.companyId, () => ask(g, t.c1, o.again, own1), 'OWN_RECORD', 'request on the re-entry');
    for (const [label, id] of [['hours', o.hours], ['cost', o.cost], ['stock', o.stock]] as const) {
      const body = await askBody(g, t.c1, id, 'void');
      await forbidden(w.companyId, () => ask(g, t.c1, id, body), 'OWN_RECORD', `C1 ${label}`);
    }
    // The report's record, the job having an active manager throughout.
    const onReport = await asked(g, t.p1, o.againStock, { quantity: '2' });
    await approvedRequest(g, t.c1, onReport.requestId);
    expect(await onlyCeoMark(w.companyId, 'correction_approved', o.againStock)).toBe(true);
    const onEntry = await asked(g, t.p1, o.again, { amount: '19.00' });
    expect((await reject(g, t.c1, onEntry.requestId)).status).toBe(200);
    const rejections = (await entriesOf(h, w.companyId, 'correction_rejected')).filter((e) => e.source_object_id === o.again);
    expect(JSON.stringify(rejections.map((e) => [e.new_value, e.metadata]))).toContain('"onlyCeo":true');
    // Their own record: a manager's request stays waiting.
    const onOwn = await asked(g, t.p1, o.cost, { amount: '20.00' });
    await forbidden(w.companyId, () => approve(g, t.c1, onOwn.requestId), 'OWN_RECORD', 'approve own');
    await forbidden(w.companyId, () => reject(g, t.c1, onOwn.requestId), 'OWN_RECORD', 'reject own');
    await chargeByCeo(o, o.costLine, ['31.00', '32.00']);
    await chargeByCeo(o, o.againLine, ['33.00', '34.00']);
    for (const [label, id] of [['own line', o.pmLine], ['line entered again', o.pmAgainLine]] as const) {
      const body = await askBody(g, t.p1, id, { amount: '9.00' });
      await forbidden(w.companyId, () => ask(g, t.p1, id, body), 'OWN_RECORD', label);
    }
  });
});

// ---------------------------------------------------------------------------
// G5-85
// ---------------------------------------------------------------------------

describe('G5-85 corrections of a direct cost (D-48)', () => {
  /** A billable direct cost added by `by`, approved by C2 or C1. */
  const direct = (w: World, approver: string, by: string, amount: string, jobId?: string) =>
    approvedCost(h, g, w, approver, { amount, billable: true, submitterId: by, directReason: 'Gate direct reason', jobId });
  const noRequest = async (companyId: string, token: string, id: string, values: Values = 'void') => {
    const body = await askBody(g, token, id, values);
    await forbidden(companyId, () => ask(g, token, id, body), 'OWN_RECORD');
  };

  it('G5-85(i)(ii): who added it never asks on the entry, decides another’s request only as the only CEO; the charge is the CEO’s', async () => {
    const { w, t } = await company5(h);
    const cost = await direct(w, t.c2, w.ceo.userId, '300.00');
    await noRequest(w.companyId, t.c1, cost.entry);
    await correctedByRoute(g, t.c1, t.c1, cost.line!, { amount: '330.00' });
    const first = await asked(g, t.p1, cost.entry, { amount: '290.00' });
    await forbidden(w.companyId, () => approve(g, t.c1, first.requestId), 'OWN_RECORD', 'approve with C2 active');
    await approvedRequest(g, t.c2, first.requestId);
    await correctedByRoute(g, t.c2, t.c2, cost.entry, { amount: '280.00' });
    const other = await direct(w, t.c2, w.ceo.userId, '301.00');
    await deactivate(w.ceo2.userId);
    await noRequest(w.companyId, t.c1, cost.entry);
    await correctedByRoute(g, t.c1, t.c1, cost.line!, { amount: '331.00' });
    const second = await asked(g, t.p1, cost.entry, { amount: '270.00' });
    await approvedRequest(g, t.c1, second.requestId);
    const third = await asked(g, t.p1, other.entry, { amount: '299.00' });
    expect((await reject(g, t.c1, third.requestId)).status).toBe(200);
    const marked = (await entriesOf(h, w.companyId, 'correction_approved')).filter((e) => e.source_object_id === cost.entry)
      .map((e) => JSON.stringify([e.new_value, e.metadata]).includes('"onlyCeo":true'));
    expect(marked.filter(Boolean)).toHaveLength(1);
    const rejected = (await entriesOf(h, w.companyId, 'correction_rejected')).filter((e) => e.source_object_id === other.entry);
    expect(JSON.stringify(rejected.map((e) => [e.new_value, e.metadata]))).toContain('"onlyCeo":true');
    const lines = (await entriesOf(h, w.companyId, 'correction_approved')).filter((e) => e.source_object_id === cost.line);
    expect(JSON.stringify(lines)).not.toContain('onlyCeo');
  });

  it('G5-85(iii): a manager who added one asks on neither record; the CEO does', async () => {
    const { w, t } = await company5(h);
    const cost = await direct(w, t.c1, w.pm1.userId, '302.00');
    await noRequest(w.companyId, t.p1, cost.entry);
    await noRequest(w.companyId, t.p1, cost.line!);
    await correctedByRoute(g, t.c1, t.c1, cost.entry, { amount: '303.00' });
    await correctedByRoute(g, t.c1, t.c1, cost.line!, { amount: '304.00' });
  });

  it('G5-85(iv): reinstating a direct cost asks about another direct cost like it, never a worker’s, and the other way round', async () => {
    const { w, t } = await company5(h);
    const first = await direct(w, t.c1, w.pm1.userId, '250.00');
    await correctedByRoute(g, t.c1, t.c1, first.entry, 'void');
    const again = await direct(w, t.c1, w.pm2.userId, '250.00', w.j2);
    const workers = (await approvedCost(h, g, w, t.c1, { amount: '250.00', billable: true })).entry;
    const { requestId } = await asked(g, t.c1, first.entry, { amount: '250.00' });
    const details = await untouched5(h, w.companyId, async () => {
      const res = await approve(g, t.c1, requestId);
      expect([res.status, res.body.error?.code]).toEqual([409, 'COST_NOT_CONFIRMED']);
      return res.body.error.details;
    });
    expect(details).toEqual({ records: [{ recordId: again.entry, jobId: w.j2 }] });
    await approvedRequest(g, t.c1, requestId, { confirmedCosts: [again.entry] });
    await correctedByRoute(g, t.c1, t.c1, workers, 'void');
    // No direct cost is like a worker's.
    await correctedByRoute(g, t.c1, t.c1, workers, { amount: '250.00' });
  });

  it('G5-85(v): after voids of direct costs the real worker leaves no dead letter and no movement', async () => {
    const { w, t } = await company5(h);
    const cost = await direct(w, t.c1, w.pm1.userId, '77.00');
    await correctedByRoute(g, t.c1, t.c1, cost.entry, 'void');
    await correctedByRoute(g, t.c1, t.c1, cost.line!, 'void');
    const movements = () => h.ownerQuery('SELECT movement_id FROM inventory.stock_movements WHERE company_id = $1 ORDER BY 1', [w.companyId]);
    const before = (await movements()).rows;
    await deliver5(h, g, w.companyId);
    const states = await h.ownerQuery<{ status: string }>('SELECT DISTINCT status FROM intelligence.event_outbox WHERE company_id = $1', [w.companyId]);
    expect(states.rows).toEqual([{ status: 'delivered' }]);
    expect((await movements()).rows).toEqual(before);
  });
});
