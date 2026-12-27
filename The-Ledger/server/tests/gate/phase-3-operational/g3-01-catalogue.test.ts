/**
 * G3-01, 02, 06, 09, 92 and 102, the catalogue halves. Spec: docs/backend/phases/PHASE-3-operational.md 9.2, 9.12 and
 * section 3. Everything expected is in support/phase3/schema.ts; no seeded row is needed here. A table, column, key or
 * grant the list does not know is ignored until G4 (11.3); one the list names and the database lacks is red.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { MONEY_COLUMN, MONEY_TABLES, SCHEMA, TABLE_NAMES } from '../../support/phase3/schema.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

interface FoundColumn {
  table: string;
  name: string;
  type: string;
  nullable: boolean;
  fallback: string | null;
  identity: string;
}

/** Every column of every table of the schema, those of a later part included. */
const columns = async (): Promise<FoundColumn[]> =>
  (
    await h.ownerQuery<FoundColumn>(`
      SELECT t.relname AS table, a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable,
             pg_get_expr(d.adbin, d.adrelid) AS fallback, a.attidentity::text AS identity
        FROM pg_attribute a
        JOIN pg_class t ON t.oid = a.attrelid AND t.relkind = 'r'
        JOIN pg_namespace n ON n.oid = t.relnamespace AND n.nspname = 'operational'
        LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attnum > 0 AND NOT a.attisdropped ORDER BY 1, a.attnum`)
  ).rows;

const allTables = async (): Promise<string[]> => [...new Set((await columns()).map((col) => col.table))];

const TABLES_31 = ['clients', 'sites', 'site_contacts', 'worker_profiles', 'pm_profiles', 'worker_rates', 'previous_addresses'];

describe('G3-01 the columns of operational', () => {
  it.each(TABLE_NAMES)('G3-01: operational.%s has the pinned columns, types, nullability and defaults', async (table) => {
    const expected = SCHEMA[table]!.columns;
    const found = (await columns()).filter((col) => col.table === table);
    const names = found.map((col) => col.name);
    const required = Object.keys(expected).filter((n) => !expected[n]!.optional);
    expect(required.filter((n) => !names.includes(n)), 'missing').toEqual([]);
    // The seven tables of part 3.1 are final: no column beyond the pinned ones.
    if (TABLES_31.includes(table)) expect(names.filter((n) => !(n in expected)), 'extra').toEqual([]);
    for (const col of found.filter((x) => x.name in expected)) {
      const want = expected[col.name]!;
      const nullable = want.anyNull ? col.nullable : want.nullable;
      expect([col.name, col.type, col.nullable, col.identity], col.name).toEqual([col.name, want.type, nullable, want.identity ? 'a' : '']);
      if (want.fallback === 'some') expect(col.fallback, col.name).not.toBeNull();
      else if (want.fallback !== undefined) expect([col.name, col.fallback]).toEqual([col.name, want.fallback]);
    }
  });

  it('G3-01: money is in the rate tables only, and no revenue, cost or margin column is anywhere', async () => {
    const found = await columns();
    expect(found.length).toBeGreaterThan(0);
    const money = found.filter((col) => MONEY_COLUMN.test(col.name) || /^(numeric|money)/.test(col.type));
    expect(money.filter((col) => !MONEY_TABLES.includes(col.table)).map((col) => `${col.table}.${col.name}`)).toEqual([]);
    expect(found.filter((col) => /revenue|cost|margin/.test(col.name)).map((col) => col.name)).toEqual([]);
    expect(money.filter((col) => col.table === 'worker_rates').map((col) => col.name)).toEqual(expect.arrayContaining(['rate']));
  });
});

describe('G3-05 keys that name another row', () => {
  it('G3-05: every key to a table of this module or to a person has company_id among its columns', async () => {
    const found = await h.ownerQuery<{ name: string; company: boolean }>(`
      SELECT k.conname AS name,
             EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = k.conrelid AND a.attnum = ANY(k.conkey) AND a.attname = 'company_id') AS company
        FROM pg_constraint k
        JOIN pg_class t ON t.oid = k.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
        JOIN pg_class r ON r.oid = k.confrelid JOIN pg_namespace rn ON rn.oid = r.relnamespace
       WHERE k.contype = 'f' AND n.nspname = 'operational'
         AND (rn.nspname = 'operational' OR (rn.nspname = 'identity' AND r.relname = 'users'))`);
    expect(found.rows.length).toBeGreaterThan(0);
    expect(found.rows.filter((key) => !key.company).map((key) => key.name)).toEqual([]);
  });
});

describe('G3-06 the company key', () => {
  it('G3-06: every table has one single-column key on company_id to tenant.companies, ON DELETE RESTRICT, and company_id NOT NULL', async () => {
    const tables = await allTables();
    expect(tables).toEqual(expect.arrayContaining([...TABLE_NAMES]));
    for (const table of tables) {
      const keys = await h.ownerQuery<{ def: string }>(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
          WHERE conrelid = to_regclass('operational.' || $1::text) AND contype = 'f' AND array_length(conkey, 1) = 1`,
        [table],
      );
      expect([table, keys.rows.map((r) => r.def)]).toEqual([
        table,
        ['FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT'],
      ]);
      const col = (await columns()).find((x) => x.table === table && x.name === 'company_id');
      expect([table, col?.type, col?.nullable]).toEqual([table, 'uuid', false]);
    }
  });
});

describe('G3-92 keys, checks, indexes and triggers by name', () => {
  it.each(TABLE_NAMES)('G3-92: operational.%s has its keys and CHECKs of 3.12 under their names', async (table) => {
    const want = SCHEMA[table]!;
    const found = await h.ownerQuery<{ name: string; type: string; def: string; action: string }>(
      `SELECT conname AS name, contype AS type, pg_get_constraintdef(oid) AS def, confdeltype::text AS action
         FROM pg_constraint WHERE conrelid = to_regclass('operational.' || $1::text) AND contype IN ('p', 'u', 'f', 'c', 'x')`,
      [table],
    );
    const keys = found.rows.filter((r) => r.type !== 'c');
    expect(Object.keys(want.keys).filter((n) => !keys.some((k) => k.name === n)), 'missing').toEqual([]);
    for (const key of keys.filter((k) => k.name in want.keys)) {
      const def = key.def.replace(/ ON DELETE (RESTRICT|NO ACTION)/, '');
      expect([key.name, [want.keys[key.name]].flat()]).toEqual([key.name, expect.arrayContaining([def])]);
      // No cascade: nothing is hard deleted (3.1 item 1).
      if (key.type === 'f') expect([key.name, ['r', 'a'].includes(key.action)]).toEqual([key.name, true]);
    }
    const checks = found.rows.filter((r) => r.type === 'c').map((r) => r.name);
    expect(want.checks.filter((n) => !checks.includes(n)), 'missing').toEqual([]);
    expect(checks.filter((n) => !n.startsWith(`${table}_`) || !n.endsWith('_check'))).toEqual([]);
  });

  it.each(TABLE_NAMES)('G3-92: operational.%s has the indexes of section 3', async (table) => {
    const found = await h.ownerQuery<{ columns: string; predicate: string | null }>(
      `SELECT pg_get_expr(x.indpred, x.indrelid) AS predicate,
              (SELECT string_agg(a.attname, ', ' ORDER BY k.ord) FROM unnest(x.indkey::int2[]) WITH ORDINALITY AS k(num, ord)
                 JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = k.num) AS columns
         FROM pg_index x WHERE x.indrelid = to_regclass('operational.' || $1::text) AND x.indisvalid`,
      [table],
    );
    expect(found.rows.length).toBeGreaterThan(0);
    const whole = found.rows.filter((r) => r.predicate === null).map((r) => r.columns);
    expect(SCHEMA[table]!.indexes.filter((i) => !whole.includes(i)), 'missing').toEqual([]);
  });

  it.each(TABLE_NAMES.filter((t) => SCHEMA[t]!.partial !== undefined))('G3-92: operational.%s has the partial indexes of 3.12 and 3.13', async (table) => {
    const found = await h.ownerQuery<{ name: string; columns: string; unique: boolean; predicate: string }>(
      `SELECT i.relname AS name, x.indisunique AS unique, pg_get_expr(x.indpred, x.indrelid) AS predicate,
              (SELECT string_agg(a.attname, ', ' ORDER BY k.ord) FROM unnest(x.indkey::int2[]) WITH ORDINALITY AS k(num, ord)
                 JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = k.num) AS columns
         FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid
        WHERE x.indrelid = to_regclass('operational.' || $1::text) AND x.indisvalid AND x.indpred IS NOT NULL`,
      [table],
    );
    const missing = SCHEMA[table]!.partial!.filter(
      (want) =>
        !found.rows.some(
          (r) =>
            (want.name === undefined || r.name === want.name) && r.columns === want.columns && r.unique === want.unique &&
            want.where.every((part) => part.test(r.predicate)),
        ),
    );
    expect(missing.map((m) => m.name ?? m.columns)).toEqual([]);
  });

  it.each(TABLE_NAMES)('G3-92: operational.%s has its triggers, enabled, on their events', async (table) => {
    const found = await h.ownerQuery<{ name: string; bits: number; enabled: string }>(
      `SELECT tgname AS name, tgtype::int AS bits, tgenabled::text AS enabled FROM pg_trigger
        WHERE tgrelid = to_regclass('operational.' || $1::text) AND NOT tgisinternal`,
      [table],
    );
    const BIT = { DELETE: 8, UPDATE: 16, TRUNCATE: 32 } as const;
    for (const [name, event] of Object.entries(SCHEMA[table]!.triggers)) {
      const trigger = found.rows.find((r) => r.name === name);
      expect([name, trigger === undefined ? 'missing' : 'present']).toEqual([name, 'present']);
      expect([name, (trigger!.bits & BIT[event]) !== 0, ['O', 'A'].includes(trigger!.enabled)]).toEqual([name, true, true]);
    }
  });
});

describe('G3-09 functions', () => {
  it('G3-09: no function of operational, and none behind its triggers, is SECURITY DEFINER, open to PUBLIC or changes settings', async () => {
    const functions = await h.ownerQuery<{ name: string; definer: boolean; open: boolean; source: string; config: string[] | null; trigger: boolean }>(`
      SELECT p.proname AS name, p.prosecdef AS definer, p.prosrc AS source, p.proconfig AS config,
             EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0) AS open,
             EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace s ON s.oid = c.relnamespace
                      WHERE t.tgfoid = p.oid AND s.nspname = 'operational' AND NOT t.tgisinternal) AS trigger
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'operational'
          OR p.oid IN (SELECT t.tgfoid FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace s ON s.oid = c.relnamespace
                        WHERE s.nspname = 'operational' AND NOT t.tgisinternal)`);
    expect(functions.rows.length).toBeGreaterThan(0);
    for (const f of functions.rows) {
      const source = f.source.replace(/--.*$/gm, '');
      // `UPDATE ... SET` is not the SET command: only one that starts a statement counts.
      const calls = /\bset_config\s*\(/i.test(source) || /(?:^|;|\bBEGIN\b|\bTHEN\b|\bELSE\b|\bLOOP\b)\s*SET\s/i.test(source);
      expect([f.name, f.definer, f.open, calls]).toEqual([f.name, false, false, false]);
      // 3.12: a trigger's function has a fixed search_path.
      if (f.trigger) expect([f.name, (f.config ?? []).some((s) => s.startsWith('search_path='))]).toEqual([f.name, true]);
    }
  });
});

describe('G3-102 grants are exactly 3.10', () => {
  type Privilege = 'SELECT' | 'INSERT' | 'UPDATE';

  const has = async (role: string, table: string, column: string, privilege: Privilege): Promise<boolean> =>
    (await h.ownerQuery<{ ok: boolean }>(`SELECT has_column_privilege($1, 'operational.' || $2::text, $3::text, $4) AS ok`, [role, table, column, privilege]))
      .rows[0]!.ok;

  it.each(TABLE_NAMES)('G3-102: ledger_app reads operational.%s, and inserts and updates exactly the listed columns', async (table) => {
    const want = SCHEMA[table]!;
    const names = (await columns()).filter((col) => col.table === table && col.name in want.columns).map((col) => col.name);
    const got: Record<Privilege, string[]> = { SELECT: [], INSERT: [], UPDATE: [] };
    for (const name of names) for (const p of ['SELECT', 'INSERT', 'UPDATE'] as const) if (await has('ledger_app', table, name, p)) got[p].push(name);
    expect(got.SELECT.sort()).toEqual([...names].sort());
    expect(got.INSERT.sort()).toEqual([...want.insert].sort());
    expect(got.UPDATE.sort()).toEqual([...want.update].sort());
  });

  it('G3-102: ledger_app holds no DELETE, TRUNCATE, REFERENCES or TRIGGER, and no table-wide INSERT or UPDATE', async () => {
    expect(await allTables()).toEqual(expect.arrayContaining([...TABLE_NAMES]));
    for (const table of TABLE_NAMES) {
      const found = await h.ownerQuery<{ held: string[] }>(
        `SELECT coalesce(array_agg(p) FILTER (WHERE has_table_privilege('ledger_app', 'operational.' || $1::text, p)), '{}') AS held
           FROM unnest(ARRAY['DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'INSERT', 'UPDATE']) AS p`,
        [table],
      );
      expect([table, found.rows[0]!.held]).toEqual([table, []]);
    }
  });

  it('G3-102: ledger_worker and ledger_runtime get nothing in operational, not even the schema', async () => {
    for (const role of ['ledger_worker', 'ledger_runtime']) {
      const schema = await h.ownerQuery<{ usage: boolean; create: boolean }>(
        `SELECT has_schema_privilege($1, 'operational', 'USAGE') AS usage, has_schema_privilege($1, 'operational', 'CREATE') AS create`,
        [role],
      );
      expect([role, schema.rows[0]]).toEqual([role, { usage: false, create: false }]);
      for (const table of await allTables()) {
        const found = await h.ownerQuery<{ any: boolean }>(
          `SELECT has_table_privilege($1, 'operational.' || $2::text, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
               OR has_any_column_privilege($1, 'operational.' || $2::text, 'SELECT, INSERT, UPDATE, REFERENCES') AS any`,
          [role, table],
        );
        expect([role, table, found.rows[0]!.any]).toEqual([role, table, false]);
      }
      const sequences = await h.ownerQuery<{ name: string }>(
        `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'operational' AND CASE WHEN c.relkind = 'S' THEN has_sequence_privilege($1, c.oid, 'USAGE, SELECT, UPDATE') END`,
        [role],
      );
      expect([role, sequences.rows]).toEqual([role, []]);
    }
  });
});

describe('G3 schema rows that grow', () => {
  it.todo('G3-01 (waits for 3.3, 3.4): the tables of those parts');
});
