/** Phase 5 gate, part 5.5: the exports around an acceptance of hours that arrived late (G5-74, D-27). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { walkJob } from '../../support/phase3/part-2.ts';
import { seedHeld } from '../../support/phase3/shifts.ts';
import { call } from '../../support/phase3/api.ts';
import { at } from '../../support/phase4/app.ts';
import { sent } from '../../support/phase4/intake.ts';
import { company5 } from '../../support/phase5/app.ts';
import {
  csvFile, datedHours, exportDetail, exportPayroll, payrollGate, ukDay, type PayGate,
} from '../../support/phase5/payroll.ts';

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

describe('G5-74 an export before and after an acceptance', () => {
  it('G5-74: the second takes only the late entry; the first and its file are unchanged', async () => {
    const { w, t } = await company5(h);
    const early = await datedHours(h, g, w, t.c2, {
      startedAt: `${ukDay(-9)}T09:00:00Z`, rate: '10.00', gross: '10.00', jobId: w.j2, assignmentId: w.assignments.w1j2,
    });
    await walkJob(h, w.companyId, w.j1, 'closed', w.ceo.userId);
    const shiftId = await seedHeld(h, {
      companyId: w.companyId, jobId: w.j1, workerId: w.worker1.userId, assignmentId: w.assignments.w1j1,
      startedAt: at(w, -90_000), endedAt: at(w, -86_400),
    });
    const periodEnd = ukDay(0);
    const first = await exportPayroll(g, t.c1, periodEnd);
    const shown = async () => ({
      detail: await exportDetail(g, t.c1, first.exportId),
      files: await Promise.all((['employee', 'contractor'] as const).map(async (c) =>
        (await csvFile(g, t.c1, first.exportId, c)).records.map(({ 'Generated At': _, ...record }) => record))),
    });
    const before = await shown();

    sent(await call(g.gate, 'post', `/held-hours/${shiftId}/accept`, t.c1, { reason: 'Gate accepted' }), 200);
    const second = await exportPayroll(g, t.c1, periodEnd);
    const entries = async (exportId: string) =>
      (await h.ownerQuery<{ record_id: string }>(
        `SELECT e.record_id FROM financial.payroll_record_entries e JOIN financial.payroll_records p USING (company_id, payroll_record_id)
          WHERE p.company_id = $1 AND p.export_id = $2`, [w.companyId, exportId])).rows.map((r) => r.record_id);
    const late = (await h.ownerQuery<{ record_id: string }>(
      'SELECT record_id FROM financial.timesheet_entries WHERE company_id = $1 AND shift_id = $2', [w.companyId, shiftId])).rows[0]!.record_id;
    expect([await entries(first.exportId), await entries(second.exportId)]).toEqual([[early.recordId], [late]]);
    expect([second.entryCount, second.grossValue]).toEqual([1, '18.00']);
    expect(await shown()).toEqual(before);
  });
});
