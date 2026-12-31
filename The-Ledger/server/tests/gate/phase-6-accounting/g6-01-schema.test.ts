/**
 * G6-01: every column, key, check, grant and view of PHASE-6-accounting-integration.md 3, and DELETE and TRUNCATE.
 * Each list comes from `support/phase6/spec.ts`, typed from the plan. Rights are asked in both directions.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { asRole } from '../../support/phase1/db-outcome.ts';
import { asRuntime, byGrant, trial } from '../../support/phase4a/db.ts';
import { seedBooks, type Books } from '../../support/phase5/books.ts';
import { AMOUNT, seedAttempt, seedRecord, update, type SyncRow } from '../../support/phase6/seeds.ts';
import { COLUMNS, GRANTS, TABLES, TYPES, VIEWS } from '../../support/phase6/spec.ts';

let h: Harness;
let b: Books;
let row: SyncRow;
let attemptId: string;
const ROLES = ['ledger_app', 'ledger_worker', 'ledger_runtime'] as const;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  b = await seedBooks(h);
});
afterAll(async () => {
  await h?.close();
});

const columns = async (schema: string, relation: string) =>
  (await h.ownerQuery<{ name: string; type: string; nullable: boolean; fallback: string | null }>(
    `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable,
            pg_get_expr(d.adbin, d.adrelid) AS fallback
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
      WHERE n.nspname = $1 AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped`,
    [schema, relation],
  )).rows;

describe('G6-01 the tables and columns of `accounting`', () => {
  it('G6-01: the schema holds these six tables and no other relation', async () => {
    const found = await h.ownerQuery<{ name: string }>(
      `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'accounting' AND c.relkind NOT IN ('i', 'I', 'c', 't')`,
    );
    expect(found.rows.map((r) => r.name).sort()).toEqual([...TABLES].sort());
  });

  it.each(Object.keys(COLUMNS))('G6-01: %s has exactly the columns of 3.2, with the stated types', async (table) => {
    const found = await columns('accounting', table);
    expect(found.map((c) => c.name).sort()).toEqual([...COLUMNS[table]!].sort());
    for (const c of found) {
      const stated = TYPES.find(([name]) => name.test(c.name));
      if (stated) expect.soft([c.name, c.type]).toEqual([c.name, stated[1]]);
    }
    expect(found.find((c) => c.name === 'company_id')!.nullable).toBe(false);
  });

  it('G6-01: sweep_state has a company, watermarks and cursors, and nothing else', async () => {
    const names = (await columns('accounting', 'sweep_state')).map((c) => c.name);
    expect(names).toContain('company_id');
    expect(names.filter((n) => n !== 'company_id' && !/watermark|cursor/.test(n))).toEqual([]);
    for (const part of [/recent.*watermark|watermark.*recent/, /recent.*cursor|cursor.*recent/, /full.*cursor|cursor.*full/]) {
      expect([String(part), names.some((n) => part.test(n))]).toEqual([String(part), true]);
    }
  });

  it('G6-01: the defaults of settings are those of T6-1, and a row holds nothing until something says otherwise', async () => {
    const of = async (table: string) => new Map((await columns('accounting', table)).map((c) => [c.name, c.fallback ?? '']));
    const settings = await of('settings');
    expect(settings.get('sync_mode')).toContain("'manual'");
    expect(settings.get('retry_enabled')).toBe('true');
    expect(settings.get('retry_minutes')).toBe('60');
    expect((await of('sync_records')).get('held_state')).toContain("'nothing'");
  });

  it('G6-01: no column can hold a credential, a name, or a text of `financial`', async () => {
    const found = await h.ownerQuery<{ name: string }>(
      `SELECT table_name || '.' || column_name AS name FROM information_schema.columns WHERE table_schema = 'accounting'
          AND column_name ~* 'key|secret|token|password|credential|client_id|name|description|reason|note'
          AND column_name NOT IN ('send_key', 'exclude_reason', 'answer_note')`,
    );
    expect(found.rows).toEqual([]);
  });
});

describe('G6-01 keys and indexes (3.1, 3.5)', () => {
  const uniques = async () => (await h.ownerQuery<{ table: string; columns: string; primary: boolean }>(
    `SELECT c.relname AS "table", x.indisprimary AS primary,
            (SELECT string_agg(pg_get_indexdef(x.indexrelid, k, true), ' ' ORDER BY k) FROM generate_series(1, x.indnkeyatts) k) AS columns
       FROM pg_index x JOIN pg_class c ON c.oid = x.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'accounting' AND x.indisunique`,
  )).rows;

  it('G6-01: every table has a primary key, the company is in every primary and unique key, and in a key to tenant.companies', async () => {
    const keys = await uniques();
    expect(keys.filter((k) => !k.columns.split(' ').includes('company_id'))).toEqual([]);
    expect(TABLES.filter((t) => !keys.some((k) => k.table === t && k.primary))).toEqual([]);
    const tied = await h.ownerQuery<{ table: string }>(
      `SELECT c.relname AS "table" FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
        WHERE k.contype = 'f' AND k.connamespace = 'accounting'::regnamespace AND k.confrelid = 'tenant.companies'::regclass`,
    );
    expect(TABLES.filter((t) => !tied.rows.some((r) => r.table === t))).toEqual([]);
  });

  it('G6-01: one row per record, one per attempt number; record_id is a key into financial.records', async () => {
    const keys = await uniques();
    const has = (table: string, ...wanted: string[]) =>
      keys.some((k) => k.table === table && k.columns.split(' ').sort().join(' ') === [...wanted].sort().join(' '));
    expect(has('sync_records', 'company_id', 'record_id')).toBe(true);
    expect(has('sync_attempts', 'company_id', 'sync_id', 'attempt_no')).toBe(true);
    expect(has('settings', 'company_id')).toBe(true);
    expect(has('providers', 'company_id', 'provider')).toBe(true);
    expect(has('sweep_state', 'company_id')).toBe(true);
    const fk = await h.ownerQuery(
      `SELECT 1 FROM pg_constraint WHERE contype = 'f' AND conrelid = 'accounting.sync_records'::regclass AND confrelid = 'financial.records'::regclass`,
    );
    expect(fk.rows).toHaveLength(1);
  });

  it('G6-01: the indexes of sync_records', async () => {
    const found = (await h.ownerQuery<{ columns: string; predicate: string | null }>(
      `SELECT (SELECT string_agg(pg_get_indexdef(x.indexrelid, k, true), ' ' ORDER BY k) FROM generate_series(1, x.indnkeyatts) k) AS columns,
              pg_get_expr(x.indpred, x.indrelid) AS predicate
         FROM pg_index x WHERE x.indrelid = 'accounting.sync_records'::regclass`,
    )).rows;
    const wanted: Array<[string, string[]]> = [
      ['company_id provider status queued_at sync_id', []],
      ['company_id send_request_id', ['send_request_id IS NOT NULL', 'pending', 'failed']],
      ['company_id queued_at sync_id', ['pending', 'failed', 'excluded_at IS NULL', 'needs_check']],
      ['company_id leased_until', ['syncing']],
      ['company_id created_at sync_id', []],
      ['company_id job_id created_at sync_id', []],
    ];
    const missing = wanted.filter(([cols, where]) => !found.some((f) => f.columns === cols
      && (where.length === 0 ? f.predicate === null : where.every((w) => (f.predicate ?? '').includes(w)))));
    expect(missing).toEqual([]);
  });
});

describe('G6-01 the value rules of 3.2', () => {
  beforeAll(async () => {
    row = await seedRecord(h, b, 'expense');
    attemptId = await seedAttempt(h, row);
    await h.ownerQuery('INSERT INTO accounting.settings (company_id, version, updated_by, updated_at) VALUES ($1, 1, $2, now()) ON CONFLICT DO NOTHING', [row.companyId, row.ceo]);
    await h.ownerQuery(
      `INSERT INTO accounting.providers (company_id, provider, enabled, changed_by, changed_at) VALUES ($1, 'xero', false, $2, now())`, [row.companyId, row.ceo]);
    await h.ownerQuery(
      `INSERT INTO accounting.send_requests (company_id, request_id, provider, requested_by, scope, cutoff, record_count, created_at)
       VALUES ($1, $2, 'xero', $3, 'all', now(), 0, now())`, [row.companyId, randomUUID(), row.ceo]);
  });

  /** The owner with the triggers off, so that only a constraint can answer. Rolled back. */
  const bare = (table: string, set: Record<string, unknown>) => trial(h, async (client) => {
    await client.query(`ALTER TABLE accounting.${table} DISABLE TRIGGER USER`);
    const where: Record<string, unknown> = { company_id: row.companyId };
    if (table === 'sync_records') where.sync_id = row.syncId;
    if (table === 'sync_attempts') where.attempt_id = attemptId;
    const done = await client.query(...update(table, set, where));
    expect(done.rowCount, `${table}: a row to change`).toBeGreaterThan(0);
  });

  const HELD = { held_state: 'present', held_amount: AMOUNT, held_entry_date: '2026-01-05', held_category: 'travel', held_sequence: 0, confirmed_how: 'by_hand' };
  const EXCLUDED = { excluded_at: '2026-01-05', excluded_by: '00000000-0000-4000-8000-000000000001' };
  const BAD: Array<[string, Record<string, unknown>]> = [
    ['settings', { default_provider: 'sage' }], ['settings', { sync_mode: 'hourly' }], ['settings', { retry_minutes: 30 + 1 }],
    ['providers', { provider: 'sage' }],
    ['send_requests', { provider: 'sage' }], ['send_requests', { scope: 'some' }], ['send_requests', { ended_at: '2026-01-05', ended_how: 'timed_out' }],
    ['sync_records', { provider: 'sage' }], ['sync_records', { status: 'sent' }], ['sync_records', { held_state: 'unknown' }],
    // values are set exactly when the state is not `nothing`
    ['sync_records', { held_amount: AMOUNT }],
    ['sync_records', { held_state: 'present' }],
    // confirmed, so that only the amount of a removed entry is wrong
    ['sync_records', { ...HELD, held_state: 'removed', confirmed_by: '00000000-0000-4000-8000-000000000001', confirmed_at: '2026-01-05' }],
    ['sync_records', { ...HELD, confirmed_how: 'guess', confirmed_at: '2026-01-05' }],
    ['sync_records', { ...EXCLUDED, exclude_reason: 'x'.repeat(9) }], ['sync_records', { ...EXCLUDED, exclude_reason: 'x'.repeat(1001) }],
    ['sync_records', { answer_note: 'x'.repeat(9) }], ['sync_records', { answer_note: 'x'.repeat(501) }],
    ['sync_attempts', { provider: 'sage' }], ['sync_attempts', { operation: 'delete' }], ['sync_attempts', { outcome: 'sent', called_at: '2026-01-05' }],
    // each with what its neighbours require, so that only the value is wrong
    ['sync_attempts', { late_outcome: 'sent', outcome: 'refused', called_at: '2026-01-05' }],
    ['sync_attempts', { late_outcome: 'unknown', outcome: 'unknown', called_at: '2026-01-05' }],
    ['sync_attempts', { settled_as: 'yes', settled_by: '00000000-0000-4000-8000-000000000001', settled_at: '2026-01-05', outcome: 'unknown', called_at: '2026-01-05' }],
  ];

  it('G6-01: each value outside section 3 breaks a check (23514)', async () => {
    const wrong: unknown[] = [];
    for (const [table, set] of BAD) {
      const o = await bare(table, set);
      if (o.ok || o.code !== '23514') wrong.push([table, set, o.code ?? 'accepted']);
    }
    expect(wrong).toEqual([]);
  });

  it('G6-01: `confirmed_by` goes exactly with `by_hand`', async () => {
    const held = { ...HELD, confirmed_at: '2026-01-05' };
    expect((await bare('sync_records', { ...held, confirmed_by: null })).code).toBe('23514');
    expect((await bare('sync_records', { ...held, confirmed_how: 'provider', confirmed_by: row.ceo })).code).toBe('23514');
    expect(await bare('sync_records', { ...held, confirmed_by: row.ceo })).toEqual({ ok: true });
  });

  it('G6-01 (control): the listed values are accepted', async () => {
    for (const [table, set] of [
      ['settings', { sync_mode: 'automatic', retry_minutes: 1440, default_provider: 'zoho' }],
      ['providers', { provider: 'freshbooks' }], ['send_requests', { scope: 'records', record_ids: ['00000000-0000-4000-8000-000000000001'], record_count: 1, ended_at: '2026-01-05', ended_how: 'provider_off' }],
      ['sync_records', { status: 'not_needed', exclude_reason: 'x'.repeat(10), answer_note: 'x'.repeat(500), excluded_at: '2026-01-05', excluded_by: row.ceo }],
      ['sync_attempts', { operation: 'void', outcome: 'unknown', called_at: '2026-01-05', settled_as: 'another', settled_by: row.ceo, settled_at: '2026-01-05' }],
    ] as Array<[string, Record<string, unknown>]>) {
      expect([table, set, await bare(table, set)]).toEqual([table, set, { ok: true }]);
    }
  });
});

describe('G6-01 the grants of 3.4, both directions', () => {
  it.each(TABLES)('G6-01: what each role holds on accounting.%s is exactly 3.4', async (table) => {
    const all = (await columns('accounting', table)).map((c) => c.name).sort();
    for (const role of ROLES) {
      const held = (await h.ownerQuery<{ column: string; s: boolean; i: boolean; u: boolean; r: boolean }>(
        `SELECT a.attname AS column, has_column_privilege($1, a.attrelid, a.attnum, 'SELECT') AS s,
                has_column_privilege($1, a.attrelid, a.attnum, 'INSERT') AS i, has_column_privilege($1, a.attrelid, a.attnum, 'UPDATE') AS u,
                has_column_privilege($1, a.attrelid, a.attnum, 'REFERENCES') AS r
           FROM pg_attribute a WHERE a.attrelid = $2::regclass AND a.attnum > 0 AND NOT a.attisdropped`,
        [role, `accounting.${table}`],
      )).rows;
      const got = (k: 's' | 'i' | 'u' | 'r') => held.filter((c) => c[k]).map((c) => c.column).sort();
      const want = role === 'ledger_runtime' ? undefined : GRANTS[table]![role];
      expect.soft({ role, select: got('s'), insert: got('i'), update: got('u'), references: got('r') }).toEqual({
        role,
        select: want?.select ? all : [],
        insert: want?.insert ? all : [],
        update: want === undefined ? [] : want.update === 'all' ? all : [...want.update].sort(),
        references: [],
      });
      const whole = await h.ownerQuery<{ d: boolean; t: boolean; g: boolean }>(
        `SELECT has_table_privilege($1, $2, 'DELETE') AS d, has_table_privilege($1, $2, 'TRUNCATE') AS t, has_table_privilege($1, $2, 'TRIGGER') AS g`,
        [role, `accounting.${table}`],
      );
      expect.soft([role, whole.rows[0]]).toEqual([role, { d: false, t: false, g: false }]);
    }
  });

  it('G6-01: PUBLIC holds nothing in the schema, its tables, their columns or its functions', async () => {
    const found = await h.ownerQuery(
      `SELECT 'schema' AS object FROM pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a WHERE n.nspname = 'accounting' AND a.grantee = 0
       UNION ALL SELECT c.relname FROM pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
        WHERE c.relnamespace = 'accounting'::regnamespace AND c.relkind <> 'i' AND a.grantee = 0
       UNION ALL SELECT t.attname FROM pg_attribute t JOIN pg_class c ON c.oid = t.attrelid, aclexplode(t.attacl) a
        WHERE c.relnamespace = 'accounting'::regnamespace AND a.grantee = 0
       UNION ALL SELECT p.proname FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        WHERE p.pronamespace = 'accounting'::regnamespace AND p.prorettype = 'trigger'::regtype AND a.grantee = 0`,
    );
    expect(found.rows).toEqual([]);
  });

  it('G6-01: ledger_runtime has no USAGE, and nobody may CREATE', async () => {
    const found = await h.ownerQuery<{ role: string; usage: boolean; create: boolean }>(
      `SELECT r AS role, has_schema_privilege(r, 'accounting', 'USAGE') AS usage, has_schema_privilege(r, 'accounting', 'CREATE') AS "create"
         FROM unnest(ARRAY['ledger_app', 'ledger_worker', 'ledger_runtime']) AS r ORDER BY 1`,
    );
    expect(found.rows).toEqual([
      { role: 'ledger_app', usage: true, create: false }, { role: 'ledger_runtime', usage: false, create: false },
      { role: 'ledger_worker', usage: true, create: false },
    ]);
  });

  it.each(TABLES)('G6-01: DELETE and TRUNCATE of accounting.%s are refused to every role', async (table) => {
    for (const statement of [`DELETE FROM accounting.${table}`, `TRUNCATE accounting.${table} CASCADE`]) {
      byGrant(await asRole(h, 'ledger_app', statement), `app ${statement}`);
      byGrant(await asRole(h, 'ledger_worker', statement), `worker ${statement}`);
      byGrant(await asRuntime(h, statement), `runtime ${statement}`);
    }
  });
});

describe('G6-01 the two views of 3.4', () => {
  it.each(Object.keys(VIEWS))('G6-01: financial.%s has its columns, the barrier, the owner’s rights and the owner', async (view) => {
    const found = await columns('financial', view);
    expect(Object.fromEntries(found.map((c) => [c.name, c.type]))).toEqual(Object.fromEntries(VIEWS[view]!));
    const about = await h.ownerQuery<{ kind: string; options: string[] | null; owned: boolean }>(
      `SELECT c.relkind::text AS kind, c.reloptions AS options,
              c.relowner = (SELECT relowner FROM pg_class WHERE oid = 'financial.records'::regclass) AS owned
         FROM pg_class c WHERE c.oid = to_regclass($1)`, [`financial.${view}`],
    );
    expect(about.rows[0]).toMatchObject({ kind: 'v', owned: true });
    const options = about.rows[0]!.options ?? [];
    expect(options).toContain('security_barrier=true');
    expect(options.filter((o) => /^security_invoker=(true|on|1)/.test(o))).toEqual([]);
  });
});
