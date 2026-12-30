/** Part 5.5's stored rows as text, and helpers of its rows that are not shared with tester 2. */
import { expect } from 'vitest';
import type { Harness } from '../harness.ts';
import { seedWorkerProfile } from '../phase3/part-1.ts';
import type { Gate5 } from './app.ts';
import { approve, asked, type Values } from './corrections.ts';

export async function payrollRows(h: Harness, companyId: string): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const table of ['payroll_exports', 'payroll_records', 'payroll_record_entries']) {
    const found = await h.ownerQuery<{ r: string }>(`SELECT t::text AS r FROM financial.${table} t WHERE company_id = $1 ORDER BY 1`, [companyId]);
    out[table] = found.rows.map((row) => row.r);
  }
  return out;
}

/** The rows, the audit log and the events are as they were before `work`. */
export async function noExport<T>(h: Harness, companyId: string, work: () => Promise<T>): Promise<T> {
  const state = async () => [
    await payrollRows(h, companyId),
    (await h.ownerQuery('SELECT count(*)::int AS n FROM audit.audit_entries WHERE company_id = $1', [companyId])).rows,
    (await h.ownerQuery('SELECT count(*)::int AS n FROM intelligence.event_outbox WHERE company_id = $1', [companyId])).rows,
  ];
  const before = await state();
  const answer = await work();
  expect(await state()).toEqual(before);
  return answer;
}

/** The worker's profile is of this class from now on: what an approval freezes on an entry. */
export async function classify(h: Harness, companyId: string, userId: string, classification: 'employee' | 'contractor', by: string) {
  const changed = await h.ownerQuery(
    'UPDATE operational.worker_profiles SET classification = $3 WHERE company_id = $1 AND user_id = $2 RETURNING user_id',
    [companyId, userId, classification],
  );
  if (changed.rows.length === 0) await seedWorkerProfile(h, companyId, userId, by, classification);
}

/** A correction of an exported entry, asked by one CEO and approved by the other, who says it was exported. */
export async function correctExported(g: Gate5, tokens: { c1: string; c2: string }, recordId: string, values: Values) {
  const { requestId } = await asked(g, tokens.c2, recordId, values);
  const res = await approve(g, tokens.c1, requestId, { exported: true });
  expect([res.status, res.body?.error?.code]).toEqual([200, undefined]);
  return { requestId, answer: res.body.data };
}
