/** Phase 5 gate, part 5.5: who may download, the audit entry first, and authority taken away (G5-56, 63; 4.15, UC5-08). */
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { bounded } from '../../support/latch.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start } from '../../support/phase2/http.ts';
import { holdThenCommit, LOCK_GUARD_AND_USER } from '../../support/phase2/seed.ts';
import { company5, failingInsert } from '../../support/phase5/app.ts';
import {
  csvFile, datedHours, download, exportBody, exportPayroll, payrollGate, sendExport, ukDay, type PayGate,
} from '../../support/phase5/payroll.ts';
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

async function ready() {
  const made = await company5(h);
  await datedHours(h, g, made.w, made.t.c2, { startedAt: `${ukDay(-10)}T09:00:00Z`, rate: '10.00', gross: '10.00' });
  return made;
}
const rows = async (companyId: string, sql: string) => (await h.ownerQuery(sql, [companyId])).rowCount;
const exportsOf = (w: World) => rows(w.companyId, 'SELECT 1 FROM financial.payroll_exports WHERE company_id = $1');
const auditOf = async (w: World, type: string) =>
  (await h.ownerQuery<{ new_value: unknown; actor_id: string }>(
    'SELECT new_value, actor_id FROM audit.audit_entries WHERE company_id = $1 AND entry_type = $2 ORDER BY sequence_no', [w.companyId, type])).rows;
const noFile = (res: Response) => {
  expect(res.headers['content-type']).not.toMatch(/csv/);
  expect(res.headers['content-disposition']).toBeUndefined();
  expect(res.text).not.toContain('Export ID');
};

describe('G5-56 downloads', () => {
  it('G5-56: a PM and a worker 403, another company’s CEO 404; C1 twice, two files and two entries; a failed audit, no byte', async () => {
    const { w, t } = await ready();
    const other = await company5(h);
    const made = await exportPayroll(g, t.c1, ukDay(0));
    for (const [token, status] of [[t.p1, 403], [t.w1, 403], [other.t.c1, 404]] as const) {
      const res = await download(g, token, made.exportId, 'employee');
      expect(res.status).toBe(status);
      noFile(res);
    }
    expect(await auditOf(w, 'payroll_export_downloaded')).toEqual([]);
    const files = [await csvFile(g, t.c1, made.exportId, 'employee'), await csvFile(g, t.c1, made.exportId, 'contractor')];
    const count = files[0]!.records.length + files[1]!.records.length;
    expect(count).toBe(1);
    expect(await auditOf(w, 'payroll_export_downloaded')).toEqual(
      ['employee', 'contractor'].map((classification, i) => ({
        actor_id: w.ceo.userId, new_value: { exportId: made.exportId, classification, rowCount: files[i]!.records.length },
      })),
    );
    const restore = await failingInsert(h, 'audit.audit_entries', `NEW.entry_type = 'payroll_export_downloaded'`);
    try {
      const res = await download(g, t.c1, made.exportId, 'employee');
      expect(res.status).toBe(500);
      noFile(res);
    } finally {
      await restore();
    }
    expect(await auditOf(w, 'payroll_export_downloaded')).toHaveLength(2);
  });
});

const CHANGES = {
  demoted: `UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1`,
  deactivated: `UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`,
} as const;

describe('G5-63 (L) authority taken away while the command waits', () => {
  it.each(Object.keys(CHANGES) as Array<keyof typeof CHANGES>)(
    'G5-63 (L): C1 %s after the password was compared: the export is 403, nothing written', async (change) => {
      const { w, t } = await ready();
      const body = await exportBody(g, t.c1, ukDay(0));
      const latch = g.gate.engine.hold();
      let row: Awaited<ReturnType<typeof holdThenCommit>> | undefined;
      let answer: Promise<Response>;
      try {
        answer = start(sendExport(g, t.c1, { ...body }));
        await bounded(latch.reached, undefined, 'the comparison');
        row = await holdThenCommit(h, LOCK_GUARD_AND_USER, [w.ceo.userId]);
        latch.release();
        await waitForLockWaiters(h, 1);
        await row.commit([CHANGES[change], [w.ceo.userId]]);
      } finally {
        latch.release();
        g.gate.engine.clear();
        await row?.release();
      }
      const res = await answer;
      expect([res.status, res.body?.error?.code]).toEqual([403, 'FORBIDDEN']);
      expect([await exportsOf(w), await auditOf(w, 'payroll_exported')]).toEqual([0, []]);
    });

  // Two barriers answer this one: `lockAndConfirm` of the writing unit, and Identity's `confirm` after it, which reads
  // the actor again. Red only with both removed; the row above, which holds the user row, is red without the first.
  it.each(Object.keys(CHANGES) as Array<keyof typeof CHANGES>)(
    'G5-63: C1 %s between the comparison and the write, committed at once: 403, nothing written', async (change) => {
      const { w, t } = await ready();
      const body = await exportBody(g, t.c1, ukDay(0));
      const latch = g.gate.engine.hold();
      let answer: Promise<Response>;
      try {
        answer = start(sendExport(g, t.c1, { ...body }));
        await bounded(latch.reached, undefined, 'the comparison');
        await h.ownerQuery(CHANGES[change], [w.ceo.userId]);
      } finally {
        latch.release();
        g.gate.engine.clear();
      }
      const res = await answer;
      expect([res.status, res.body?.error?.code]).toEqual([403, 'FORBIDDEN']);
      expect([await exportsOf(w), await auditOf(w, 'payroll_exported')]).toEqual([0, []]);
    });

  it.each(Object.keys(CHANGES) as Array<keyof typeof CHANGES>)(
    'G5-63 (L): C1 %s while the download waits: 403, no entry, no byte', async (change) => {
      const { w, t } = await ready();
      const made = await exportPayroll(g, t.c1, ukDay(0));
      const row = await holdThenCommit(h, LOCK_GUARD_AND_USER, [w.ceo.userId]);
      let answer: Promise<Response>;
      try {
        answer = start(download(g, t.c1, made.exportId, 'employee'));
        await waitForLockWaiters(h, 1);
        await row.commit([CHANGES[change], [w.ceo.userId]]);
      } finally {
        await row.release();
      }
      const res = await answer;
      expect([res.status, res.body?.error?.code]).toEqual([403, 'FORBIDDEN']);
      noFile(res);
      expect(await auditOf(w, 'payroll_export_downloaded')).toEqual([]);
    });
});
