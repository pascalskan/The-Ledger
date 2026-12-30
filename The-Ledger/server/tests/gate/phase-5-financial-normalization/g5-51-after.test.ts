/**
 * Phase 5 gate, part 5.5: a correction after an export (spec 9.6: G5-51, 52, and G5-79's reason-only adjustment of an
 * exported entry; 4.9, 7, 8, D-47, C5-18).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { entriesOf } from '../../support/phase2/seed.ts';
import { hand, rateAt } from '../../support/phase3/shifts.ts';
import { approval, approved, company5, eventsOf, recordsOf, type Tokens } from '../../support/phase5/app.ts';
import { correctedByRoute } from '../../support/phase5/corrections.ts';
import { data } from '../../support/phase5/figures.ts';
import {
  datedHours, exportBody, exportDetail, exportPayroll, payrollGate, sendExport, ukDay, unexported, type PayGate,
} from '../../support/phase5/payroll.ts';
import { classify, correctExported, payrollRows } from '../../support/phase5/payroll-state.ts';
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

const hours = (w: World, t: Tokens, days: number, more: Partial<Parameters<typeof datedHours>[4]> = {}) =>
  datedHours(h, g, w, t.c1, { startedAt: `${ukDay(days)}T09:00:00Z`, rate: '18.00', gross: '18.00', ...more });
const corrections = (token: string, query = '') => data(g, token, `/payroll/corrections${query}`);
const flagged = async (token: string, exportId: string) =>
  (await exportDetail(g, token, exportId)).data.map((r: any) => [r.worker.userId, r.classification, r.correctedSinceExport]).sort();
const required = (companyId: string) => entriesOf(h, companyId, 'payroll_record_correction_required');

describe('G5-51 after an export', () => {
  it('G5-51: void, adjust, reinstate; a second more that moves no penny; billable alone; no row changes and nothing again', async () => {
    const { w, t } = await company5(h);
    await classify(h, w.companyId, w.worker2.userId, 'employee', w.ceo.userId);
    const voided = await hours(w, t, -6);
    const second = await hours(w, t, -5, { workerId: w.worker2.userId, assignmentId: w.assignments.w2j1, rate: '10.00', gross: '10.00' });
    await classify(h, w.companyId, w.worker1.userId, 'contractor', w.ceo.userId);
    const billed = await hours(w, t, -4);
    const made = await exportPayroll(g, t.c1, ukDay());
    expect([made.entryCount, made.grossValue]).toEqual([3, '46.00']);
    const stored = await payrollRows(h, w.companyId);
    expect(await corrections(t.c1)).toEqual([]);
    expect((await flagged(t.c1, made.exportId)).map((r: any) => r[2])).toEqual([false, false, false]);

    const flags = async () => (await eventsOf(h, w.companyId, 'CorrectionApproved')).map((e) => e.payload.payFlagged);
    const row = async (recordId: string) => (await corrections(t.c1)).find((r: any) => r.recordId === recordId);
    const figures = (r: any) => [r.exportedGross, r.currentGross, r.difference, r.exportId];

    // Billable time alone: no flag, no list, no audit entry (D-47).
    await correctExported(g, t, billed.recordId, { billableSeconds: 1800 });
    expect([await flags(), await corrections(t.c1), (await required(w.companyId)).length]).toEqual([[false], [], 0]);

    const gone = await correctExported(g, t, voided.recordId, 'void');
    expect(figures(await row(voided.recordId))).toEqual(['18.00', '0.00', '-18.00', made.exportId]);
    // One second more at 10.00 an hour: 10.0028, the same penny, and flagged all the same.
    await correctExported(g, t, second.recordId, { workedSeconds: 3601 });
    expect(figures(await row(second.recordId))).toEqual(['10.00', '10.00', '0.00', made.exportId]);
    expect(await flags()).toEqual([false, true, true]);
    expect(await row(voided.recordId)).toMatchObject({
      worker: { userId: w.worker1.userId }, jobId: w.j1, workDate: ukDay(-6), jobTitle: expect.any(String), lastCorrectedAt: expect.any(String),
    });
    expect(await flagged(t.c1, made.exportId)).toEqual([
      [w.worker1.userId, 'contractor', false], [w.worker1.userId, 'employee', true], [w.worker2.userId, 'employee', true],
    ].sort());

    const entries = await required(w.companyId);
    expect(entries.map((e) => e.source_object_id)).toEqual([voided.recordId, second.recordId]);
    const payrollRecord = (await exportDetail(g, t.c1, made.exportId)).data
      .find((r: any) => r.worker.userId === w.worker1.userId && r.classification === 'employee').payrollRecordId;
    const text = JSON.stringify([entries[0]!.previous_value, entries[0]!.new_value, entries[0]!.metadata]);
    for (const part of [made.exportId, payrollRecord, '18.00', '0.00']) expect([part, text.includes(part)]).toEqual([part, true]);
    const { rows: about } = await h.ownerQuery(
      `SELECT destination_object_type AS type, destination_object_id AS id FROM audit.audit_entries
        WHERE company_id = $1 AND entry_type = 'payroll_record_correction_required' AND source_object_id = $2`,
      [w.companyId, voided.recordId]);
    expect(about).toEqual([{ type: 'correction_record', id: gone.answer.correction.correctionId }]);

    // Reinstated at the exported figure: the row stays, at 0.00 difference.
    await correctExported(g, t, voided.recordId, { workedSeconds: 3600, billableSeconds: 3600 });
    expect(figures(await row(voided.recordId))).toEqual(['18.00', '18.00', '0.00', made.exportId]);
    // The reinstatement changes worked time from nothing, so it flags too.
    expect([await flags(), (await required(w.companyId)).length]).toEqual([[false, true, true, true], 3]);
    expect((await corrections(t.c1)).map((r: any) => r.recordId).sort()).toEqual([voided.recordId, second.recordId].sort());
    // Narrowed by export and by worker.
    expect((await corrections(t.c1, `?workerId=${w.worker2.userId}`)).map((r: any) => r.recordId)).toEqual([second.recordId]);
    expect(await corrections(t.c1, `?exportId=${randomUUID()}`)).toEqual([]);

    // Nothing is exported twice and no export row changed.
    expect((await unexported(g, t.c1, ukDay())).rows).toEqual([]);
    const again = await sendExport(g, t.c1, await exportBody(g, t.c1, ukDay()));
    expect([again.status, again.body.error?.code]).toEqual([409, 'NOTHING_TO_EXPORT']);
    expect(await payrollRows(h, w.companyId)).toEqual(stored);
  });

  it('G5-51: a rate alone and a worked time alone each flag; G5-79: a reason alone flags and lists nothing', async () => {
    const { w, t } = await company5(h);
    const one = await hours(w, t, -6);
    const two = await hours(w, t, -5);
    const three = await hours(w, t, -4);
    const made = await exportPayroll(g, t.c1, ukDay());
    await correctExported(g, t, one.recordId, {});
    expect([await corrections(t.c1), (await required(w.companyId)).length]).toEqual([[], 0]);
    expect((await flagged(t.c1, made.exportId)).map((r: any) => r[2])).toEqual([false]);
    await correctExported(g, t, two.recordId, { rate: '19.00' });
    await correctExported(g, t, three.recordId, { workedSeconds: 1800, billableSeconds: 1800 });
    expect((await corrections(t.c1)).map((r: any) => [r.recordId, r.difference]).sort())
      .toEqual([[two.recordId, '1.00'], [three.recordId, '-9.00']].sort());
    expect((await eventsOf(h, w.companyId, 'CorrectionApproved')).map((e) => e.payload.payFlagged)).toEqual([false, true, true]);
  });
});

describe('G5-52 an exported entry on the wrong job', () => {
  it('G5-52: voided, entered on the right one and approved naming the first: exported in full, the old one listed', async () => {
    const { w, t } = await company5(h);
    await rateAt(h, w.companyId, w.worker1.userId, w.ceo.userId, '18.00', '2020-01-01T00:00:00Z');
    const old = await hours(w, t, -9);
    const made = await exportPayroll(g, t.c1, ukDay());
    await correctExported(g, t, old.recordId, 'void');
    const shiftId = randomUUID();
    const oldShift = (await h.ownerQuery<{ started_at: Date; ended_at: Date }>(
      'SELECT started_at, ended_at FROM operational.shifts WHERE shift_id = $1', [old.shiftId])).rows[0]!;
    const typed = await hand(g.gate, t.c1, w.j2, {
      shiftId, workerId: w.worker1.userId, startedAt: oldShift.started_at.toISOString(), endedAt: oldShift.ended_at.toISOString(),
      breakMinutes: 0, reason: 'Gate right job',
    });
    expect([typed.status, typed.body?.error?.code]).toEqual([201, undefined]);
    const submissionId = (await h.ownerQuery<{ submission_id: string }>(
      'SELECT submission_id FROM review.submissions WHERE shift_id = $1', [shiftId])).rows[0]!.submission_id;
    const unnamed = await approval(g, t.c1, 'timesheets', submissionId);
    expect([unnamed.status, unnamed.body.error?.code]).toEqual([409, 'OVERLAP_NOT_CONFIRMED']);
    await approved(g, t.c1, 'timesheets', submissionId, {
      confirmedOverlaps: (unnamed.body.error.details.records as Array<{ submissionId: string }>).map((r) => r.submissionId),
    });
    const [entry] = await recordsOf(h, submissionId);
    const list = await unexported(g, t.c1, ukDay());
    expect(list.rows.map((r) => [r.recordId, r.jobId, r.workedSeconds, r.grossValue])).toEqual([[entry!.record_id, w.j2, 3600, '18.00']]);
    const next = await exportPayroll(g, t.c1, ukDay());
    expect([next.entryCount, next.grossValue]).toEqual([1, '18.00']);
    expect((await corrections(t.c1)).map((r: any) => [r.recordId, r.exportId, r.difference])).toEqual([[old.recordId, made.exportId, '-18.00']]);
  });
});
