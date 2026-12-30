/** Phase 5 gate, part 5.4: the worker may not read what the audit log says, which holds prices and pay (11.3). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { asRole } from '../../support/phase1/db-outcome.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

describe('Phase 5 11.3: the audit log and the worker', () => {
  it('11.3: the worker is refused every column but `audit_id` (`42501`), and the app reads every column', async () => {
    const found = await h.ownerQuery<{ attname: string }>(
      `SELECT attname FROM pg_attribute WHERE attrelid = 'audit.audit_entries'::regclass AND attnum > 0 AND NOT attisdropped`,
    );
    const columns = found.rows.map((row) => row.attname);
    expect(columns).toContain('new_value');
    for (const column of columns.filter((name) => name !== 'audit_id')) {
      expect(await asRole(h, 'ledger_worker', `SELECT ${column} FROM audit.audit_entries LIMIT 1`), column).toMatchObject({ ok: false, code: '42501' });
      expect((await asRole(h, 'ledger_app', `SELECT ${column} FROM audit.audit_entries LIMIT 1`)).ok, column).toBe(true);
    }
    expect(await asRole(h, 'ledger_worker', 'SELECT * FROM audit.audit_entries LIMIT 1'), 'every column').toMatchObject({ ok: false, code: '42501' });
    // A row that reads nothing but `audit_id` cannot filter on another column either.
    expect(await asRole(h, 'ledger_worker', 'SELECT audit_id FROM audit.audit_entries WHERE company_id IS NOT NULL'), 'a filter').toMatchObject({ ok: false, code: '42501' });
    expect((await asRole(h, 'ledger_worker', 'SELECT audit_id FROM audit.audit_entries LIMIT 1')).ok).toBe(true);
  });
});
