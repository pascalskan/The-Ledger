/**
 * Phase 5 gate, part 5.5: what an export takes and what it refuses (spec 9.6: G5-46, 47, 49, 50, 69, and G5-83's
 * "the payroll list shows no direct cost"; 4.9, 4.14, 6.1 to 6.4).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { approved, company5, eventsOf, recordsOf, type Tokens } from '../../support/phase5/app.ts';
import { asked, correctedByRoute, reject as rejectRequest } from '../../support/phase5/corrections.ts';
import { approvedCost, data, shiftOf } from '../../support/phase5/figures.ts';
import {
  csvFile, datedHours, exportBody, exportDetail, exportPayroll, payrollGate, sendExport, ukDay, unexported, type PayGate,
} from '../../support/phase5/payroll.ts';
import { classify, noExport } from '../../support/phase5/payroll-state.ts';
import type { World } from '../../support/phase5/world.ts';
import { post, sent, tokenFor } from '../../support/phase4/intake.ts';
import { committed, insertTimesheet } from '../../support/phase4/seeds.ts';
import { rateAt } from '../../support/phase3/shifts.ts';
import { reject, type Bench } from '../../support/phase4/review.ts';

let h: Harness;
let g: PayGate;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await payrollGate(h);
});
afterAll(async () => {
  await g?.worker.stop();
  g?.close();
  await h?.close();
});

const on = (days: number, time = '09:00:00') => `${ukDay(days)}T${time}Z`;
const hours = (w: World, t: Tokens, days: number, more: Partial<Parameters<typeof datedHours>[4]> = {}) =>
  datedHours(h, g, w, t.c1, { startedAt: on(days), rate: '18.00', gross: '18.00', ...more });
/** W2's own place. */
const w2 = (w: World) => ({ workerId: w.worker2.userId, assignmentId: w.assignments.w2j1 });
const byPerson = (rows: any[]) =>
  rows.map((r) => [r.worker.userId, r.classification, r.workedSeconds, r.billableSeconds, r.grossValue, r.entryCount]).sort();

describe('G5-46 what an export takes', () => {
  it('G5-46: everything up to the end date, none voided or later; a row per worker and class; the values at export', async () => {
    const { w, t } = await company5(h);
    await classify(h, w.companyId, w.worker1.userId, 'employee', w.ceo.userId);
    await classify(h, w.companyId, w.worker2.userId, 'contractor', w.ceo.userId);
    const before = await hours(w, t, -45);
    const inside = await hours(w, t, -8, { billable: 1800, reason: 'Gate billable reason' });
    const voided = await hours(w, t, -7);
    const adjusted = await hours(w, t, -6);
    const theirs = await hours(w, t, -5, { ...w2(w), rate: '10.00', gross: '10.00' });
    await classify(h, w.companyId, w.worker1.userId, 'contractor', w.ceo.userId);
    const other = await hours(w, t, -4);
    const late = await hours(w, t, -1);
    await correctedByRoute(g, t.c2, t.c1, voided.recordId, 'void');
    await correctedByRoute(g, t.c2, t.c1, adjusted.recordId, { workedSeconds: 7200 });
    const [start, end] = [ukDay(-10), ukDay(-3)];

    // Pay is on worked time, never billable (D-47): the entry billed at half an hour is paid its hour.
    const list = await unexported(g, t.c1, end);
    expect([list.entryCount, list.grossValue, list.pendingRequests, list.hoursAboveShift]).toEqual([5, '100.00', 0, 1]);
    expect(list.rows.map((r) => r.recordId).sort()).toEqual([before, inside, adjusted, theirs, other].map((e) => e.recordId).sort());
    expect(list.rows.find((r) => r.recordId === inside.recordId)).toMatchObject({
      workDate: ukDay(-8), workedSeconds: 3600, billableSeconds: 1800, grossValue: '18.00', classification: 'employee', requestWaiting: false,
      jobId: w.j1, hoursAboveShift: false, worker: { userId: w.worker1.userId, archived: false },
    });
    expect(list.rows.find((r) => r.recordId === adjusted.recordId)).toMatchObject({ workedSeconds: 7200, grossValue: '36.00', hoursAboveShift: true });

    const made = await exportPayroll(g, t.c1, end, { periodStart: start });
    expect(made).toMatchObject({
      periodStart: start, periodEnd: end, entryCount: 5, grossValue: '100.00', pendingRequests: 0, hoursAboveShift: 1,
      createdBy: { userId: w.ceo.userId },
    });
    const rows = byPerson((await exportDetail(g, t.c1, made.exportId)).data);
    expect(rows).toEqual([
      // W1 as an employee: 18.00 before the period, 18.00 (billed 1,800 s) and 36.00 adjusted.
      [w.worker1.userId, 'employee', 14400, 12600, '72.00', 3],
      [w.worker1.userId, 'contractor', 3600, 3600, '18.00', 1],
      [w.worker2.userId, 'contractor', 3600, 3600, '10.00', 1],
    ].sort());
    // What is left: the one after the end date; the voided one never.
    const left = await unexported(g, t.c1, ukDay());
    expect(left.rows.map((r) => r.recordId)).toEqual([late.recordId]);
  });

  it('G5-83: a direct cost is in no payroll list, export or file', async () => {
    const { w, t } = await company5(h);
    await approvedCost(h, g, w, t.c1, { amount: '90.00', billable: true, directReason: 'Gate direct reason', submitterId: w.pm1.userId });
    const empty = await unexported(g, t.c1, ukDay());
    expect([empty.entryCount, empty.grossValue, empty.rows]).toEqual([0, '0.00', []]);
    await hours(w, t, -3);
    const made = await exportPayroll(g, t.c1, ukDay());
    expect([made.entryCount, made.grossValue]).toEqual([1, '18.00']);
    for (const classification of ['employee', 'contractor'] as const) {
      const { res } = await csvFile(g, t.c1, made.exportId, classification);
      expect(res.text).not.toContain('90.00');
    }
  });
});

describe('G5-47 what an export refuses', () => {
  const refused = async (w: World, token: string, body: Record<string, unknown>, status: number, code: string) =>
    noExport(h, w.companyId, async () => {
      const res = await sendExport(g, token, body);
      expect([code, res.status, res.body.error?.code, res.body.data]).toEqual([code, status, code, undefined]);
    });

  it('G5-47: nothing to take, a bad period, a manager, and figures that are not the current ones', async () => {
    const { w, t } = await company5(h);
    const none = await exportBody(g, t.c1, ukDay());
    await refused(w, t.c1, none, 409, 'NOTHING_TO_EXPORT');
    await hours(w, t, -3);
    const good = await exportBody(g, t.c1, ukDay());
    await refused(w, t.c1, { ...good, periodStart: ukDay(), periodEnd: ukDay(1) }, 400, 'VALIDATION_ERROR');
    await refused(w, t.c1, { ...good, periodStart: ukDay(-1), periodEnd: ukDay(-2) }, 400, 'VALIDATION_ERROR');
    await refused(w, t.p1, good, 403, 'FORBIDDEN');
    await refused(w, t.c1, { ...good, entryCount: 2 }, 409, 'RECORD_CHANGED');
    await refused(w, t.c1, { ...good, grossValue: '18.01' }, 409, 'RECORD_CHANGED');
    await refused(w, t.c1, { ...good, selectionDigest: 'f'.repeat(String(good.selectionDigest).length) }, 409, 'RECORD_CHANGED');
    // The end date may be today, and the start the same day.
    const made = await sendExport(g, t.c1, { ...good, periodStart: ukDay() });
    expect([made.status, made.body.error?.code]).toEqual([201, undefined]);
  });

  it('G5-47: sent again it is 200 with no password or code; the same id with other dates or figures is ID_IN_USE', async () => {
    const { w, t } = await company5(h);
    await hours(w, t, -3);
    const body = await exportBody(g, t.c1, ukDay(), { periodStart: ukDay(-5) });
    const first = await sendExport(g, t.c1, body);
    expect(first.status).toBe(201);
    await noExport(h, w.companyId, async () => {
      // The same creator, dates, count and total: the digest is not stored and not compared (4.14).
      for (const sent of [body, { ...body, selectionDigest: 'f'.repeat(body.selectionDigest.length) }]) {
        const again = await sendExport(g, t.c1, { ...sent, currentPassword: undefined, code: undefined });
        expect([again.status, again.body.data?.exportId, again.body.data?.entryCount]).toEqual([200, body.exportId, 1]);
      }
    });
    for (const other of [
      { periodStart: ukDay(-4) }, { periodEnd: ukDay(-1) }, { entryCount: 2 }, { grossValue: '19.00' },
    ]) {
      await refused(w, t.c1, { ...body, ...other }, 409, 'ID_IN_USE');
    }
    // Another CEO's export under this id is not a repeat.
    await refused(w, t.c2, body, 409, 'ID_IN_USE');
  });

  it('G5-47: the right count and total of another selection: one voided and another of the same pay approved', async () => {
    const { w, t } = await company5(h);
    const one = await hours(w, t, -4);
    const body = await exportBody(g, t.c1, ukDay());
    await correctedByRoute(g, t.c2, t.c1, one.recordId, 'void');
    await hours(w, t, -3);
    const now = await unexported(g, t.c1, ukDay());
    expect([now.entryCount, now.grossValue]).toEqual([body.entryCount, body.grossValue]);
    await refused(w, t.c1, body, 409, 'RECORD_CHANGED');
  });

  it('G5-47: and one entry’s billable time alone corrected in between', async () => {
    const { w, t } = await company5(h);
    const one = await hours(w, t, -4);
    const body = await exportBody(g, t.c1, ukDay());
    await correctedByRoute(g, t.c2, t.c1, one.recordId, { billableSeconds: 1800 });
    const now = await unexported(g, t.c1, ukDay());
    expect([now.entryCount, now.grossValue]).toEqual([body.entryCount, body.grossValue]);
    await refused(w, t.c1, body, 409, 'RECORD_CHANGED');
    const fresh = await sendExport(g, t.c1, await exportBody(g, t.c1, ukDay()));
    expect(fresh.status).toBe(201);
  });
});

describe('G5-49 the work date is the day in the United Kingdom the shift began', () => {
  /** Four starts around the clock changes of 2026 (29 March, 25 October), each with the date it belongs to. */
  const STARTS = [
    ['2026-03-28T23:30:00Z', '2026-03-28'], // 23:30 GMT
    ['2026-03-29T23:30:00Z', '2026-03-30'], // 00:30 BST, the next day in UTC terms still the 29th
    ['2026-10-24T22:30:00Z', '2026-10-24'], // 23:30 BST
    ['2026-10-26T00:30:00Z', '2026-10-26'], // 00:30 GMT
  ] as const;

  it('G5-49: 23:30 and 00:30, in winter and summer: listed, recorded and cut off by that date', async () => {
    const { w, t } = await company5(h);
    const made = [];
    for (const [startedAt] of STARTS) made.push(await datedHours(h, g, w, t.c1, { startedAt, rate: '18.00', gross: '18.00' }));
    const list = await unexported(g, t.c1, ukDay());
    const dates = Object.fromEntries(list.rows.map((r) => [r.recordId, r.workDate]));
    expect(made.map((e) => dates[e.recordId])).toEqual(STARTS.map(([, date]) => date));
    const events = await eventsOf(h, w.companyId, 'PayrollRecordContributed');
    expect(events.map((e) => e.payload.workDate).sort()).toEqual(STARTS.map(([, date]) => date));
    // The end date is that date: the 30 March entry is not in an export up to the 29th.
    for (const [end, count] of [['2026-03-27', 0], ['2026-03-28', 1], ['2026-03-29', 1], ['2026-03-30', 2], ['2026-10-25', 3]] as const) {
      expect([end, (await unexported(g, t.c1, end)).entryCount]).toEqual([end, count]);
    }
    const first = await exportPayroll(g, t.c1, '2026-03-29', { periodStart: '2026-03-01' });
    expect(first.entryCount).toBe(1);
  });
});

describe('G5-50 an entry with a correction waiting', () => {
  it('G5-50: counted in the list and in the answer, marked on its row, exported at present values', async () => {
    const { w, t } = await company5(h);
    const one = await hours(w, t, -4);
    const two = await hours(w, t, -3, w2(w));
    await asked(g, t.p1, one.recordId, { workedSeconds: 7200 });
    const gone = await asked(g, t.p1, two.recordId, 'void');
    await rejectRequest(g, t.c1, gone.requestId);
    const list = await unexported(g, t.c1, ukDay());
    expect([list.pendingRequests, list.grossValue]).toEqual([1, '36.00']);
    expect(list.rows.map((r) => [r.recordId, r.requestWaiting]).sort()).toEqual([[one.recordId, true], [two.recordId, false]].sort());
    const made = await exportPayroll(g, t.c1, ukDay());
    expect([made.pendingRequests, made.entryCount, made.grossValue]).toEqual([1, 2, '36.00']);
    const detail = (await exportDetail(g, t.c1, made.exportId)).data;
    expect(detail.map((r: any) => [r.worker.userId, r.requestWaiting, r.workedSeconds]).sort()).toEqual(
      [[w.worker1.userId, true, 3600], [w.worker2.userId, false, 3600]].sort());
    const listed = (await data(g, t.c1, '/payroll/exports')) as any[];
    expect(listed.map((e) => [e.exportId, e.pendingRequests, e.entryCount])).toEqual([[made.exportId, 1, 2]]);
  });
});

describe('G5-69 an archived person’s approved hours are paid (D-23)', () => {
  const account = (userId: string, status: 'active' | 'invited' | 'deactivated') =>
    h.ownerQuery(
      `UPDATE identity.users SET status = $2::text, deactivated_at = CASE WHEN $2::text = 'deactivated' THEN now() END WHERE user_id = $1`,
      [userId, status],
    );

  it('G5-69: listed and exported while archived; a reactivation makes nothing payable again; a corrected rejection goes next', async () => {
    const { w, t } = await company5(h);
    const app = g as unknown as Bench;
    await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, '18.00', '2020-01-01T00:00:00Z');
    const kept = await hours(w, t, -6);
    const shift = await shiftOf(h, w);
    const refusedId = await committed(h, (c) => insertTimesheet(c, w, shift));
    sent(await reject(app, t.c1, 'timesheets', refusedId), 200);
    const labour = async () => (await data(g, t.c1, `/jobs/${w.j1}/totals`)).labourCost;

    await account(w.worker1.userId, 'deactivated');
    const list = await unexported(g, t.c1, ukDay());
    expect(list.rows.map((r) => [r.recordId, r.worker.userId, r.worker.archived])).toEqual([[kept.recordId, w.worker1.userId, true]]);
    expect(await labour()).toBe('18.00');
    const first = await exportPayroll(g, t.c1, ukDay());
    const file = async () => (await csvFile(g, t.c1, first.exportId, 'employee')).records.map(({ 'Generated At': _at, ...row }) => row);
    const before = await file();
    expect(before.map((r) => [r['Worker ID'], r['Worker Name'], r['Total Hours'], r['Labour Cost (GBP)']]))
      .toEqual([[w.worker1.userId, w.worker1.displayName, '1.00', '18.00']]);

    // Reactivation is by invitation, then the account is active again.
    await account(w.worker1.userId, 'invited');
    await account(w.worker1.userId, 'active');
    await h.ownerQuery('UPDATE identity.user_roles SET role = $2 WHERE user_id = $1', [w.worker1.userId, 'pm']);
    expect(await labour()).toBe('18.00');
    const empty = await exportBody(g, t.c1, ukDay(), { entryCount: 0, grossValue: '0.00' });
    const again = await sendExport(g, t.c1, empty);
    expect([again.status, again.body.error?.code]).toEqual([409, 'NOTHING_TO_EXPORT']);

    const body = {
      submissionId: randomUUID(), shiftId: shift.shiftId, rejectedSubmissionRef: refusedId, workedSeconds: 3600, breakMinutes: 0,
      offlineQueued: false,
    };
    // A manager corrects their own rejected timesheet by the route they use for their own items, signed in anew.
    const asManager = await tokenFor(h, { ...w.worker1, role: 'pm' });
    sent(await post(g.gate, asManager, '/me/timesheets', body));
    await approved(g, t.c1, 'timesheets', body.submissionId);
    const corrected = await recordsOf(h, body.submissionId);
    const third = await exportPayroll(g, t.c1, ukDay());
    expect([third.entryCount, third.grossValue]).toEqual([1, '18.00']);
    const rows = (await exportDetail(g, t.c1, third.exportId)).data;
    expect(rows.map((r: any) => [r.worker.userId, r.worker.archived, r.entryCount])).toEqual([[w.worker1.userId, false, 1]]);
    expect(corrected).toHaveLength(1);
    expect(await file()).toEqual(before);
  });
});
