/**
 * Phase 5 gate, part 5.5: two at once, and nothing of another company (spec 9.6: G5-48, 58; 4.13). Every race is held on
 * a record's row, `FOR NO KEY UPDATE`, which a command that does not take it goes past (a foreign key's lock does), and
 * every pair is two different people's.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { holdRowLock, waitForLockWaiters } from '../../support/phase1/race.ts';
import { start } from '../../support/phase2/http.ts';
import { company5, eventsOf, type Tokens } from '../../support/phase5/app.ts';
import { approve, asked } from '../../support/phase5/corrections.ts';
import { get5, data } from '../../support/phase5/figures.ts';
import {
  datedHours, download, exportBody, exportDetail, exportPayroll, payrollGate, sendExport, ukDay, unexported, type PayGate,
} from '../../support/phase5/payroll.ts';
import { correctExported, noExport, payrollRows } from '../../support/phase5/payroll-state.ts';
import type { World } from '../../support/phase5/world.ts';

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

const hours = (w: World, t: Tokens, days: number) =>
  datedHours(h, g, w, t.c1, { startedAt: `${ukDay(days)}T09:00:00Z`, rate: '18.00', gross: '18.00' });
/** Every entry of the company that is in an export, and the number of rows that claim one. */
const claimed = async (companyId: string) =>
  (await h.ownerQuery<{ record_id: string }>('SELECT record_id FROM financial.payroll_record_entries WHERE company_id = $1 ORDER BY 1', [companyId]))
    .rows.map((r) => r.record_id);

/** `first` then `second`, each seen waiting for the record's row before the next, then both let go. */
async function behind(recordId: string, first: () => any, second: () => any): Promise<[any, any]> {
  const held = await holdRowLock(h, 'SELECT 1 FROM financial.records WHERE record_id = $1 FOR NO KEY UPDATE', [recordId]);
  try {
    const one = start(first());
    await waitForLockWaiters(h, 1);
    const two = start(second());
    await waitForLockWaiters(h, 2);
    await held.release();
    return (await Promise.all([one, two])) as [any, any];
  } finally {
    await held.release();
  }
}
const outcome = (res: any) => [res.status, res.body?.error?.code];

/** An entry, a waiting correction of it asked by C2, and the export body as the list shows it now. */
async function waiting(values: 'void' | { workedSeconds: number }) {
  const { w, t } = await company5(h);
  const one = await hours(w, t, -4);
  const { requestId } = await asked(g, t.c2, one.recordId, values);
  const body = await exportBody(g, t.c1, ukDay());
  return { w, t, one, requestId, body };
}

describe('G5-48 two at once', () => {
  it('G5-48: two exports, by two CEOs: every entry once; the second finds them exported', async () => {
    const { w, t } = await company5(h);
    const [a, b] = [await hours(w, t, -4), await hours(w, t, -3)];
    const lowest = [a.recordId, b.recordId].sort()[0]!;
    const one = await exportBody(g, t.c1, ukDay());
    const two = await exportBody(g, t.c2, ukDay());
    const [first, second] = await behind(lowest, () => sendExport(g, t.c1, one), () => sendExport(g, t.c2, two));
    expect([outcome(first), outcome(second)]).toEqual([[201, undefined], [409, 'NOTHING_TO_EXPORT']]);
    expect(await claimed(w.companyId)).toEqual([a.recordId, b.recordId].sort());
    expect((await payrollRows(h, w.companyId)).payroll_exports).toHaveLength(1);
  });

  it('G5-48: a correction approved first: an export with the earlier figures is RECORD_CHANGED, then holds the new value', async () => {
    const { w, t, one, requestId, body } = await waiting({ workedSeconds: 7200 });
    const [approval, exported] = await behind(one.recordId, () => approve(g, t.c1, requestId), () => sendExport(g, t.c2, body));
    expect([outcome(approval), outcome(exported)]).toEqual([[200, undefined], [409, 'RECORD_CHANGED']]);
    expect(await claimed(w.companyId)).toEqual([]);
    const made = await exportPayroll(g, t.c2, ukDay());
    expect([made.entryCount, made.grossValue]).toEqual([1, '36.00']);
  });

  it('G5-48: a void approved first: the entry is not in the export, and alone it is NOTHING_TO_EXPORT', async () => {
    const { w, t, one, requestId, body } = await waiting('void');
    const [approval, exported] = await behind(one.recordId, () => approve(g, t.c1, requestId), () => sendExport(g, t.c2, body));
    expect(outcome(approval)).toEqual([200, undefined]);
    expect(outcome(exported)).toEqual([409, 'NOTHING_TO_EXPORT']);
    await noExport(h, w.companyId, async () => {
      const fresh = await sendExport(g, t.c2, await exportBody(g, t.c2, ukDay(), { entryCount: 0, grossValue: '0.00' }));
      expect(outcome(fresh)).toEqual([409, 'NOTHING_TO_EXPORT']);
    });
  });

  it('G5-48: a void approved between the list and the export, only that entry selected among two', async () => {
    const { w, t, one, requestId } = await waiting('void');
    const two = await hours(w, t, -3);
    const body = await exportBody(g, t.c1, ukDay());
    const [approval, exported] = await behind(one.recordId, () => approve(g, t.c1, requestId), () => sendExport(g, t.c2, body));
    expect([outcome(approval), outcome(exported)]).toEqual([[200, undefined], [409, 'RECORD_CHANGED']]);
    await exportPayroll(g, t.c2, ukDay());
    expect(await claimed(w.companyId)).toEqual([two.recordId]);
  });

  it('G5-48: the export first: an approval that says not exported is RECORD_CHANGED; said again with true it is flagged', async () => {
    const { w, t, one, requestId, body } = await waiting({ workedSeconds: 7200 });
    const [exported, approval] = await behind(one.recordId, () => sendExport(g, t.c2, body), () => approve(g, t.c1, requestId));
    expect([outcome(exported), outcome(approval)]).toEqual([[201, undefined], [409, 'RECORD_CHANGED']]);
    expect((await approve(g, t.c1, requestId, { exported: true })).status).toBe(200);
    expect((await eventsOf(h, w.companyId, 'CorrectionApproved')).map((e) => e.payload.payFlagged)).toEqual([true]);
    const rows = (await exportDetail(g, t.c1, exported.body.data.exportId)).data;
    expect(rows.map((r: any) => [r.grossValue, r.correctedSinceExport])).toEqual([['18.00', true]]);
  });

  it('G5-48: against an approval of hours: the new entry is in this export’s figures or the next, once', async () => {
    const { w, t } = await company5(h);
    const one = await hours(w, t, -4);
    const body = await exportBody(g, t.c1, ukDay());
    // The export is held on its record while the hours are approved.
    const held = await holdRowLock(h, 'SELECT 1 FROM financial.records WHERE record_id = $1 FOR NO KEY UPDATE', [one.recordId]);
    let exported: any;
    let late: any;
    try {
      const sent = start(sendExport(g, t.c1, body));
      await waitForLockWaiters(h, 1);
      // By the other CEO: the export holds its own sender's row.
      late = await hours(w, { ...t, c1: t.c2 }, -3);
      await held.release();
      exported = await sent;
    } finally {
      await held.release();
    }
    // The export had chosen its records: it re-reads those only (4.13), and the late entry waits for the next one.
    expect([outcome(exported), await claimed(w.companyId)]).toEqual([[201, undefined], [one.recordId]]);
    await exportPayroll(g, t.c1, ukDay());
    expect(await claimed(w.companyId)).toEqual([one.recordId, late.recordId].sort());
  });
});

describe('G5-61 the payroll routes with good input', () => {
  it('G5-61: each refuses a manager and writes nothing; the CEO is answered', async () => {
    const { w, t } = await company5(h);
    await hours(w, t, -4);
    const made = await exportPayroll(g, t.c1, ukDay(-2));
    await hours(w, t, -1);
    const body = await exportBody(g, t.c1, ukDay());
    const reads = [
      `/payroll/unexported?periodEnd=${ukDay()}`, '/payroll/exports', `/payroll/exports/${made.exportId}`,
      `/payroll/exports/${made.exportId}/file?classification=employee`, '/payroll/corrections',
    ];
    await noExport(h, w.companyId, async () => {
      for (const res of [await sendExport(g, t.p1, body), ...(await Promise.all(reads.map((path) => get5(g, t.p1, path))))]) {
        expect([res.status, res.body?.error?.code, res.body?.data]).toEqual([403, 'FORBIDDEN', undefined]);
      }
    });
    for (const path of reads) expect([path, (await get5(g, t.c2, path)).status]).toEqual([path, 200]);
    expect((await sendExport(g, t.c1, body)).status).toBe(201);
  });
});

describe('G5-58 nothing of another company', () => {
  it('G5-58: not in the list, the exports, one export, the corrections after export or the file', async () => {
    const a = await company5(h);
    const b = await company5(h);
    const theirs = await hours(b.w, b.t, -4);
    const still = await hours(b.w, b.t, -1);
    const made = await exportPayroll(g, b.t.c1, ukDay(-3));
    await correctExported(g, b.t, theirs.recordId, 'void');
    expect((await unexported(g, b.t.c1, ukDay())).rows.map((r) => r.recordId)).toEqual([still.recordId]);
    expect((await data(g, b.t.c1, '/payroll/corrections')).map((r: any) => r.recordId)).toEqual([theirs.recordId]);

    const none = await unexported(g, a.t.c1, ukDay());
    expect([none.entryCount, none.grossValue, none.rows]).toEqual([0, '0.00', []]);
    expect(await data(g, a.t.c1, '/payroll/exports')).toEqual([]);
    expect(await data(g, a.t.c1, '/payroll/corrections')).toEqual([]);
    expect(await data(g, a.t.c1, `/payroll/corrections?exportId=${made.exportId}`)).toEqual([]);
    expect((await get5(g, a.t.c1, `/payroll/exports/${made.exportId}`)).status).toBe(404);
    for (const classification of ['employee', 'contractor'] as const) {
      expect((await download(g, a.t.c1, made.exportId, classification)).status).toBe(404);
    }
    // Their id as an export of ours is ours: nothing of theirs is answered or written over.
    await hours(a.w, a.t, -4);
    const mine = await sendExport(g, a.t.c1, await exportBody(g, a.t.c1, ukDay(), { exportId: made.exportId }));
    expect([mine.status, mine.body.data?.entryCount]).toEqual([201, 1]);
    expect((await payrollRows(h, b.w.companyId)).payroll_exports).toHaveLength(1);
  });
});
