/**
 * G3-193 (job A8): a cancellation's long list of losses spans several history entries. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.9 and 8. The Review Centre's side is faked.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { call, unchanged } from '../../support/phase3/api.ts';
import { bench, data, job, type Gate32 } from '../../support/phase3/api-2.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';

const rows = bench();

/** A scheduled job with `count` losses of mixed types. Ids ascend, so that every order of them is the same order. */
async function scene(count: number) {
  const { h, g, w } = await rows.open();
  const { jobId } = await job(h, w, { status: 'scheduled' });
  const ids = Array.from({ length: count }, () => randomUUID()).sort();
  const types = ['timesheet', 'report', 'expense'] as const;
  g.reviewer.losses.set(jobId, ids.map((submissionId, i) => ({ submissionId, type: types[i % 3]! })));
  const cancel = (gate: Gate32) => call(gate, 'post', `/jobs/${jobId}/cancel`, w.tokens.ceo, { reason: 'Gate reason', acknowledgedLosses: ids });
  return { h, g, w, jobId, ids, cancel };
}

const slices = (ids: readonly string[]) => Array.from({ length: Math.ceil(ids.length / 500) }, (_, i) => ids.slice(i * 500, (i + 1) * 500));

describe('G3-193 a cancellation with many losses', () => {
  it.each([500, 501, 1700, 5000])('G3-193: %i losses: the first 500 and the total in job_cancelled, the rest in parts from 2', async (count) => {
    const { h, g, w, jobId, ids, cancel } = await scene(count);
    expect(data(await cancel(g)).status).toBe('cancelled');

    const [first, ...rest] = slices(ids);
    const cancelled = await auditEntries(h, w.companyId, { type: 'job_cancelled', sourceObjectId: jobId });
    expect(cancelled.length).toBe(1);
    const value = cancelled[0]!.new_value as { acknowledgedLosses: string[]; acknowledgedTotal: number };
    expect(value.acknowledgedTotal).toBe(count);
    expect(value.acknowledgedLosses).toEqual(first);

    const parts = (await auditEntries(h, w.companyId, { type: 'job_acknowledged_items' })).filter((e) => e.job_id === jobId);
    expect(parts.map((e) => e.new_value)).toEqual(rest.map((items, i) => ({ of: 'job_cancelled', part: i + 2, items })));
    for (const e of parts) {
      expect([e.source_object_id, e.job_id, e.previous_value, e.actor_id]).toEqual([jobId, jobId, null, w.ceo.userId]);
    }
    expect((await recordedEvents(h, w.companyId, { type: 'JobCancelled', sourceObjectId: jobId })).length).toBe(1);
  });

  it('G3-193: the audit append of a later part fails: nothing is written', async () => {
    const { h, g, w, cancel } = await scene(1700);
    await h.ownerQuery(`ALTER TABLE audit.audit_entries ADD CONSTRAINT gate_forced_failure CHECK
      (company_id <> '${w.companyId}'::uuid OR entry_type <> 'job_acknowledged_items' OR new_value->>'part' <> '3') NOT VALID`);
    try {
      await unchanged(h, [w.companyId], async () => expect((await cancel(g)).status).toBe(500));
    } finally {
      await h.ownerQuery('ALTER TABLE audit.audit_entries DROP CONSTRAINT gate_forced_failure');
    }
    // The control: the same request, unbroken, cancels, and does write a third part.
    expect(data(await cancel(g)).status).toBe('cancelled');
    const parts = (await auditEntries(h, w.companyId, { type: 'job_acknowledged_items' })).map((e) => (e.new_value as { part: number }).part);
    expect(parts).toContain(3);
  });
});
