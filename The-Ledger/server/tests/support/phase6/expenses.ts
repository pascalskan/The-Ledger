/** Expense entries for the sweep's rows (PHASE-6 4.4), written by the owner beside a Phase 5 company. */
import type { Harness } from '../harness.ts';
import type { Books } from '../phase5/books.ts';
import * as p5 from '../phase5/seeds.ts';

export const day = (offset: number): string => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
export const at = (offset: number): string => new Date(Date.now() + offset * 86_400_000).toISOString();

/** A direct cost of the books' CEO, approved at `approvedAt` (left out: now). */
export async function cost(h: Harness, b: Pick<Books, 'w'>, approvedAt?: string): Promise<string> {
  const { companyId, j1, ceo, ceo2 } = b.w;
  return p5.committed(h, async (c) => {
    const id = await p5.pendingExpense(c, { companyId, jobId: j1, submitterId: ceo.userId, billable: false, directReason: 'Gate direct reason' });
    await p5.openSubmission(c, companyId, id, ceo2.userId);
    await p5.approveSubmission(c, companyId, id, ceo2.userId, approvedAt);
    return p5.expenseEntry(c, companyId, id);
  });
}

export const voidCost = (h: Harness, b: Books, recordId: string) =>
  p5.committed(h, (c) => p5.correct(c, { companyId: b.w.companyId, recordId, kind: 'void', requestedBy: b.w.ceo2.userId, approvedBy: b.w.ceo2.userId }));

/** `n` copies of the books' direct cost, all approved at `approvedAt`; keys and triggers off, for volume. */
export async function manyCosts(h: Harness, b: Books, n: number, approvedAt: string): Promise<void> {
  const { companyId } = b.w;
  await p5.committed(h, async (c) => {
    await c.query('SET LOCAL session_replication_role = replica');
    await c.query('CREATE TEMP TABLE gate_ids ON COMMIT DROP AS SELECT gen_random_uuid() AS id FROM generate_series(1, $1::int)', [n]);
    for (const [table, more] of [
      ['records', `'submission_id', gen_random_uuid(), 'approved_at', $3::timestamptz`],
      ['expense_entries', `'receipt_file_id', NULL, 'description', $3::timestamptz::text`],
    ] as const) {
      // generated columns are left to the table
      const { names } = (await c.query<{ names: string }>(
        `SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) AS names FROM information_schema.columns
          WHERE table_schema = 'financial' AND table_name = $1 AND is_generated = 'NEVER'`, [table],
      )).rows[0]!;
      await c.query(
        `INSERT INTO financial.${table} (${names})
         SELECT ${names} FROM (
           SELECT (jsonb_populate_record(t, jsonb_build_object('record_id', i.id, ${more}))).*
             FROM financial.${table} t, gate_ids i WHERE t.company_id = $1 AND t.record_id = $2) AS copy`,
        [companyId, b.direct.recordId, approvedAt],
      );
    }
  });
}

/** Every expense entry of the company, as the records table holds them. */
export const expenseIds = async (h: Harness, companyId: string): Promise<string[]> =>
  (await h.ownerQuery<{ record_id: string }>(`SELECT record_id FROM financial.expense_entries WHERE company_id = $1 ORDER BY record_id`, [companyId]))
    .rows.map((r) => r.record_id);
