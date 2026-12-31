/**
 * G6-02, roadmap gate 1 (database): the worker reads `financial` only through two views, sees only the company set,
 * and can write nothing there (PHASE-6 3.4). Two companies with every record type, a correction and a charge.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { asRole } from '../../support/phase1/db-outcome.ts';
import { byGrant } from '../../support/phase4a/db.ts';
import { columnsOf, NAMES, seedBooks, type Books } from '../../support/phase5/books.ts';
import * as p5 from '../../support/phase5/seeds.ts';
import { VIEWS } from '../../support/phase6/spec.ts';

let h: Harness;
let a: Books;
let other: Books;
/** A correction of an expense in each company, so that the second view has a row to show and one to leave out. */
let corrected: string;
let othersCorrected: string;
const voidDirect = (b: Books) => p5.committed(h, async (c) =>
  (await p5.correct(c, { companyId: b.w.companyId, recordId: b.direct.recordId, kind: 'void', requestedBy: b.w.ceo2.userId, approvedBy: b.w.ceo2.userId })).correctionId);
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  a = await seedBooks(h);
  other = await seedBooks(h);
  corrected = await voidDirect(a);
  othersCorrected = await voidDirect(other);
});
afterAll(async () => {
  await h?.close();
});

const viewNames = Object.keys(VIEWS);
/** On the real worker connection, in a transaction that is rolled back, with the company as given. */
const asWorker = <T>(company: string | undefined, work: (client: pg.PoolClient) => Promise<T>): Promise<T> =>
  h.pools.worker.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      if (company !== undefined) await client.query(`SELECT set_config('app.company_id', $1, true)`, [company]);
      return await work(client);
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
    }
  });
const read = (company: string | undefined, sql: string) =>
  asWorker(company, async (client) => (await client.query<Record<string, unknown>>(sql)).rows);
const expenses = (b: Books) => [b.expense.recordId, b.direct.recordId].sort();
const othersIds = () => [...expenses(other), other.expense.lineId, other.ts.recordId, other.report.mutations[0], other.report.usage[0], other.correctionId, othersCorrected];

describe('G6-02 no right on any table of `financial`', () => {
  it.each(NAMES)('G6-02: every statement of the worker on financial.%s is refused, and every column of it', async (table) => {
    for (const statement of [
      `SELECT * FROM financial.${table}`, `SELECT 1 FROM financial.${table}`, `SELECT count(*) FROM financial.${table}`,
      `INSERT INTO financial.${table} (company_id) VALUES ('${a.w.companyId}')`,
      `UPDATE financial.${table} SET company_id = company_id`, `DELETE FROM financial.${table}`, `TRUNCATE financial.${table}`,
      `SELECT 1 FROM financial.${table} FOR UPDATE`, `LOCK TABLE financial.${table} IN ACCESS SHARE MODE`,
      ...columnsOf(table).map((c) => `SELECT ${c} FROM financial.${table}`),
    ]) {
      byGrant(await asRole(h, 'ledger_worker', statement), statement);
    }
  });

  it('G6-02: the catalogue agrees: nothing on any relation of `financial` but SELECT on the two views, and no function to run', async () => {
    const held = await h.ownerQuery<{ grant: string }>(
      `SELECT c.relname || ' ' || p AS grant FROM pg_class c,
              unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) AS p
        WHERE c.relnamespace = 'financial'::regnamespace AND c.relkind NOT IN ('i', 'I', 'c', 't', 'S')
          AND (has_table_privilege('ledger_worker', c.oid, p) OR CASE WHEN p IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
               THEN has_any_column_privilege('ledger_worker', c.oid, p) ELSE false END)`,
    );
    expect(held.rows.map((r) => r.grant).sort()).toEqual(viewNames.map((v) => `${v} SELECT`).sort());
    const runs = await h.ownerQuery(
      `SELECT p.proname FROM pg_proc p WHERE p.pronamespace = 'financial'::regnamespace AND has_function_privilege('ledger_worker', p.oid, 'EXECUTE')`,
    );
    expect(runs.rows).toEqual([]);
  });

  it.each(viewNames)('G6-02: nothing is written through financial.%s', async (view) => {
    for (const statement of [
      `INSERT INTO financial.${view} (company_id) VALUES ('${a.w.companyId}')`,
      `UPDATE financial.${view} SET company_id = company_id`, `DELETE FROM financial.${view}`,
    ]) {
      const o = await asRole(h, 'ledger_worker', statement);
      // A view over a join is not writable either way; the grant must not be there for one that becomes writable.
      expect([statement, o.ok, ['42501', '55000', '0A000'].includes(o.code ?? '')]).toEqual([statement, false, true]);
    }
  });

  it('G6-02 (control, the guard removed): with one grant added in a rolled-back transaction the table is read', async () => {
    await h.ownerTransaction(async (client) => {
      await client.query('SAVEPOINT s');
      await client.query('SET LOCAL ROLE ledger_worker');
      await expect(client.query('SELECT amount FROM financial.records')).rejects.toMatchObject({ code: '42501' });
      await client.query('ROLLBACK TO SAVEPOINT s');
      await client.query('GRANT SELECT ON financial.records TO ledger_worker');
      await client.query('SET LOCAL ROLE ledger_worker');
      expect((await client.query('SELECT amount FROM financial.records')).rowCount).toBeGreaterThan(0);
    });
  });
});

describe('G6-02 what the views let through', () => {
  it('G6-02: only the company’s expense entries; no time, charge, stock or equipment', async () => {
    const found = await read(a.w.companyId, 'SELECT record_id, company_id FROM financial.accounting_expenses');
    expect(found.map((r) => r.record_id as string).sort()).toEqual(expenses(a));
    expect(new Set(found.map((r) => r.company_id))).toEqual(new Set([a.w.companyId]));
    // The books also hold a correction of a timesheet entry, which is not an expense change.
    const changes = await read(a.w.companyId, 'SELECT record_id, correction_id FROM financial.accounting_expense_changes');
    expect(changes).toEqual([{ record_id: a.direct.recordId, correction_id: corrected }]);
    expect(await read(a.w.companyId, `SELECT voided, sequence, correction_id, amount FROM financial.accounting_expenses WHERE record_id = '${a.direct.recordId}'`))
      .toEqual([{ voided: true, sequence: 1, correction_id: corrected, amount: '0.00' }]);
  });

  it.each(viewNames)('G6-02: financial.%s shows nothing with no company, an empty one or a strange one', async (view) => {
    for (const company of [undefined, '', '00000000-0000-4000-8000-000000000000']) {
      expect([company, await read(company, `SELECT * FROM financial.${view}`)]).toEqual([company, []]);
    }
  });

  it('G6-02: another company’s rows are not reached by asking for them', async () => {
    for (const sql of [
      `SELECT record_id FROM financial.accounting_expenses WHERE company_id = '${other.w.companyId}'`,
      `SELECT record_id FROM financial.accounting_expenses WHERE record_id = '${other.expense.recordId}'`,
      `SELECT record_id FROM financial.accounting_expenses WHERE true OR company_id IS NOT NULL ORDER BY 1`,
    ]) {
      const ids = (await read(a.w.companyId, sql)).map((r) => r.record_id);
      expect(ids.filter((id) => othersIds().includes(id as string))).toEqual([]);
    }
  });

  /** A function of the reader's, cheaper than the view's own condition, that tells of every value it is given. */
  async function leaked(barrier: boolean): Promise<string> {
    return h.ownerTransaction(async (client) => {
      const told: string[] = [];
      const hear = (n: { message?: string }) => void told.push(n.message ?? '');
      client.on('notice', hear);
      try {
        await client.query(`CREATE FUNCTION public.gate_leak(text) RETURNS boolean LANGUAGE plpgsql IMMUTABLE COST 0.0000001
          AS $$ BEGIN RAISE NOTICE 'seen %', $1; RETURN true; END $$`);
        await client.query('GRANT EXECUTE ON FUNCTION public.gate_leak(text) TO ledger_worker');
        if (!barrier) await client.query('ALTER VIEW financial.accounting_expenses SET (security_barrier = false)');
        // Without these an index on the company would fetch no other row whatever the view does.
        for (const scan of ['indexscan', 'indexonlyscan', 'bitmapscan']) await client.query(`SET LOCAL enable_${scan} = off`);
        await client.query('SET LOCAL ROLE ledger_worker');
        await client.query(`SELECT set_config('app.company_id', $1, true)`, [a.w.companyId]);
        await client.query('SELECT 1 FROM financial.accounting_expenses WHERE public.gate_leak(record_id::text)');
        return told.join('\n');
      } finally {
        client.off('notice', hear);
      }
    });
  }

  it('G6-02: a leaky function in a condition is given no row the view leaves out', async () => {
    const told = await leaked(true);
    expect(told).toContain(a.expense.recordId);
    expect(othersIds().filter((id) => told.includes(id))).toEqual([]);
  });

  it('G6-02 (control, the guard removed): without security_barrier the same function sees the other company', async () => {
    const told = await leaked(false);
    expect(told).toContain(other.expense.recordId);
  });

  it('G6-02 (control, the guard removed): a view without the company filter shows the other company', async () => {
    await h.ownerTransaction(async (client) => {
      const names = VIEWS.accounting_expenses!.map(([c]) => c).join(', ');
      const def = (await client.query<{ def: string }>(`SELECT pg_get_viewdef('financial.accounting_expenses') AS def`)).rows[0]!.def;
      const open = def.replace(/\(?\s*[\w.]*company_id = \(?NULLIF\(current_setting\('app\.company_id'::text, true\), ''::text\)\)?::uuid\)?/i, 'true');
      expect(open, 'the filter of 3.4 is in the view').not.toBe(def);
      await client.query(`CREATE OR REPLACE VIEW financial.accounting_expenses WITH (security_barrier = true) AS ${open}`);
      await client.query('SET LOCAL ROLE ledger_worker');
      await client.query(`SELECT set_config('app.company_id', $1, true)`, [a.w.companyId]);
      const found = (await client.query<{ record_id: string }>(`SELECT ${names} FROM financial.accounting_expenses`)).rows.map((r) => r.record_id);
      expect(found).toContain(other.expense.recordId);
    });
  });
});
