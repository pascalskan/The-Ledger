/**
 * Rows of `accounting`, written as the owner with the plan's column names (PHASE-6 3.2). `prior` is the one column whose
 * form the plan does not state: it is taken as jsonb keyed by the column names, and `priorOf` is its only maker.
 */
import { randomUUID } from 'node:crypto';
import type { Harness } from '../harness.ts';
import { insert } from '../phase4a/seeds.ts';
import type { Books } from '../phase5/books.ts';

export const HELD_COLUMNS = ['held_state', 'held_amount', 'held_entry_date', 'held_category', 'held_sequence', 'held_attempt_id',
  'external_id', 'confirmed_how', 'confirmed_by', 'confirmed_at'] as const;
export type Held = Partial<Record<(typeof HELD_COLUMNS)[number], unknown>>;
export const NOTHING: Held = Object.fromEntries(HELD_COLUMNS.map((c) => [c, c === 'held_state' ? 'nothing' : null]));
export const priorOf = (held: Held = NOTHING): string => JSON.stringify({ ...NOTHING, ...held });

export const AMOUNT = '40.00';
export const DAY = '2026-01-05';
export const CATEGORY = 'travel';

export interface SyncRow { companyId: string; syncId: string; recordId: string; jobId: string; reference: string; ceo: string }

/** A waiting row that holds nothing, for one of the books' two expense entries. */
export async function seedRecord(h: Harness, b: Books, which: 'expense' | 'direct', over: Record<string, unknown> = {}): Promise<SyncRow> {
  const recordId = b[which].recordId;
  const row: SyncRow = { companyId: b.w.companyId, syncId: randomUUID(), recordId, jobId: b.w.j1, reference: `ledger:${recordId}`, ceo: b.w.ceo.userId };
  await insert(h, 'accounting.sync_records', {
    company_id: row.companyId, sync_id: row.syncId, record_id: recordId, job_id: row.jobId, approved_on: DAY, reference: row.reference,
    provider: 'simulated', status: 'pending', current_sequence: 0, current_amount: AMOUNT, currency: 'EUR', current_voided: false,
    current_entry_date: DAY, current_category: CATEGORY, held_state: 'nothing', queued_at: new Date().toISOString(), attempt_count: 0,
    needs_check: false, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...over,
  });
  return row;
}

export const attemptRow = (r: SyncRow, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  company_id: r.companyId, attempt_id: randomUUID(), sync_id: r.syncId, attempt_no: 1, provider: 'simulated', reference: r.reference,
  operation: 'create', send_key: randomUUID(), amount: AMOUNT, currency: 'EUR', entry_date: DAY, category: CATEGORY, job_id: r.jobId,
  sequence: 0, follows_correction: false, simulated: (over.provider ?? 'simulated') === 'simulated', created_at: new Date().toISOString(), prior: priorOf(),
  // 3.3: every answered send but `not_made` was called
  ...(over.outcome && over.outcome !== 'not_made' ? { called_at: new Date().toISOString() } : {}), ...over,
});
export async function seedAttempt(h: Harness, r: SyncRow, over: Record<string, unknown> = {}): Promise<string> {
  const row = attemptRow(r, over);
  await insert(h, 'accounting.sync_attempts', row);
  return row.attempt_id as string;
}

/** What an accepted attempt makes the books hold (3.3). */
export const heldFrom = (attemptId: string, externalId: string | null = 'ext-1', over: Held = {}): Held => ({
  held_state: 'present', held_amount: AMOUNT, held_entry_date: DAY, held_category: CATEGORY, held_sequence: 0,
  held_attempt_id: attemptId, external_id: externalId, confirmed_how: 'provider', confirmed_by: null,
  confirmed_at: '2026-01-06T00:00:00.000Z', ...over,
});

export function update(table: string, set: Record<string, unknown>, where: Record<string, unknown>): [string, unknown[]] {
  const values: unknown[] = [];
  const bind = (v: unknown) => `$${values.push(v)}`;
  const assigned = Object.entries(set).map(([k, v]) => `${k} = ${bind(v)}`).join(', ');
  const filter = Object.entries(where).map(([k, v]) => `${k} = ${bind(v)}`).join(' AND ');
  return [`UPDATE accounting.${table} SET ${assigned} WHERE ${filter}`, values];
}
