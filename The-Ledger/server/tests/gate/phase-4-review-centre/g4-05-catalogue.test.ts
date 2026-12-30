/**
 * G4-05, G4-07 and G4-09, the catalogue halves. Spec: docs/backend/phases/PHASE-4-review-centre.md 3 and 9.2. Job M1b.
 * Everything expected is in support/phase4/schema.ts. Equality both ways: a table, column, grant or constraint the list
 * does not name is red, so a later part extends the list in the same step as its migration.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { MONEY_COLUMN, MONEY_TABLES, NOT_MONEY, SCHEMA, TABLE_NAMES, UNASSERTED_COLUMNS } from '../../support/phase4/schema.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

const rows = async <T extends Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.ownerQuery<T>(sql, values)).rows;
const sorted = (list: readonly string[]): string[] => [...list].sort();

const tables = async (): Promise<string[]> =>
  (await rows<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'review' AND c.relkind IN ('r', 'p', 'v', 'm') ORDER BY 1`,
  )).map((r) => r.name);

const columns = () =>
  rows<{ table: string; name: string; type: string; nullable: boolean; fallback: string | null }>(
    `SELECT t.relname AS table, a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable,
            pg_get_expr(d.adbin, d.adrelid) AS fallback
       FROM pg_attribute a
       JOIN pg_class t ON t.oid = a.attrelid AND t.relkind = 'r'
       JOIN pg_namespace n ON n.oid = t.relnamespace AND n.nspname = 'review'
       LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attnum > 0 AND NOT a.attisdropped ORDER BY 1, a.attnum`,
  );

describe('G4-05 the columns of review', () => {
  it('G4-05: the tables are exactly the pinned ones', async () => {
    expect(await tables()).toEqual(sorted(TABLE_NAMES));
  });

  it.each(TABLE_NAMES)('G4-05: review.%s has exactly the pinned columns, types, nulls and defaults', async (table) => {
    const found = (await columns()).filter((c) => c.table === table && !UNASSERTED_COLUMNS.includes(c.name));
    const described = Object.fromEntries(found.map((c) => [c.name, { type: c.type, nullable: c.nullable, fallback: c.fallback }]));
    const expected = Object.fromEntries(
      Object.entries(SCHEMA[table]!.columns).map(([name, c]) => [name, { type: c.type, nullable: c.nullable === true, fallback: c.fallback ?? null }]),
    );
    expect(described).toEqual(expected);
  });

  it('G4-05: money is in timesheet_pricing and expense_submissions and nowhere else', async () => {
    const money = (await columns()).filter((c) => MONEY_COLUMN.test(c.name) || /^(numeric|money|double|real)/.test(c.type));
    expect(money.filter((c) => !MONEY_TABLES.includes(c.table) && !NOT_MONEY.includes(`${c.table}.${c.name}`)).map((c) => `${c.table}.${c.name}`)).toEqual([]);
    expect(money.map((c) => c.name)).toEqual(expect.arrayContaining(['rate', 'gross_value', 'amount']));
  });
});

describe('G4-05 what job M2a2 makes and removes (3.11b)', () => {
  it('G4-05: author_id is generated and stored', async () => {
    const found = await rows<{ generated: string }>(
      `SELECT attgenerated::text AS generated FROM pg_attribute WHERE attrelid = to_regclass('review.submissions') AND attname = 'author_id'`,
    );
    expect(found).toEqual([{ generated: 's' }]);
  });

  it('G4-05: the sender index of expenses and the timesheet-only content function are gone; content_written is the trigger\'s', async () => {
    const found = await rows<{ index: string | null; old: number; called: string | null }>(
      `SELECT to_regclass('review.submissions_company_id_job_id_submitter_id_idx')::text AS index,
              (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                WHERE n.nspname = 'review' AND p.proname = 'enforce_timesheet_is_priced') AS old,
              (SELECT p.proname::text FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
                WHERE t.tgrelid = to_regclass('review.submissions') AND t.tgname = 'submissions_content_pair') AS called`,
    );
    expect(found).toEqual([{ index: null, old: 0, called: 'enforce_content_written' }]);
  });
});

describe('G4-07 the grants of 3.10', () => {
  /** Every privilege a role other than the owner holds on a relation or column of `review`, PUBLIC included. */
  const granted = () =>
    rows<{ role: string; table: string; column: string | null; privilege: string }>(
      `SELECT coalesce(r.rolname, 'PUBLIC') AS role, x.name AS table, x.column, x.privilege
         FROM (
           SELECT c.relname AS name, NULL::text AS column, a.privilege_type AS privilege, a.grantee, c.relowner
             FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(c.relacl) a
            WHERE n.nspname = 'review'
           UNION ALL
           SELECT c.relname, t.attname::text, a.privilege_type, a.grantee, c.relowner
             FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute t ON t.attrelid = c.oid, aclexplode(t.attacl) a
            WHERE n.nspname = 'review'
         ) x LEFT JOIN pg_roles r ON r.oid = x.grantee
        WHERE x.grantee <> x.relowner`,
    );

  it.each(TABLE_NAMES)('G4-07: review.%s grants ledger_app SELECT and the listed columns, and no other role anything', async (table) => {
    const found = (await granted()).filter((g) => g.table === table && !UNASSERTED_COLUMNS.includes(g.column ?? ''));
    const said = sorted(found.map((g) => `${g.role} ${g.privilege} ${g.column ?? '*'}`));
    const spec = SCHEMA[table]!;
    expect(said).toEqual(
      sorted([
        'ledger_app SELECT *',
        ...spec.insert.map((c) => `ledger_app INSERT ${c}`),
        ...spec.update.map((c) => `ledger_app UPDATE ${c}`),
      ]),
    );
  });

  it('G4-07: only ledger_app, besides the owner, may use the schema', async () => {
    const found = await rows<{ role: string; usage: boolean; create: boolean }>(
      `SELECT r AS role, has_schema_privilege(r, 'review', 'USAGE') AS usage, has_schema_privilege(r, 'review', 'CREATE') AS create
         FROM unnest(ARRAY['ledger_app', 'ledger_worker', 'ledger_runtime']) r ORDER BY 1`,
    );
    expect(found).toEqual([
      { role: 'ledger_app', usage: true, create: false },
      { role: 'ledger_runtime', usage: false, create: false },
      { role: 'ledger_worker', usage: false, create: false },
    ]);
  });
});

describe('G4-09 constraints, indexes and triggers by name', () => {
  const constraints = (table: string) =>
    rows<{ name: string; type: string; columns: string | null; ref: string | null; refColumns: string | null; action: string }>(
      `SELECT k.conname AS name, k.contype AS type, k.confdeltype::text AS action,
              (SELECT string_agg(a.attname, ', ' ORDER BY u.ord) FROM unnest(k.conkey) WITH ORDINALITY u(num, ord)
                 JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = u.num) AS columns,
              (SELECT n.nspname || '.' || c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.oid = k.confrelid) AS ref,
              (SELECT string_agg(a.attname, ', ' ORDER BY u.ord) FROM unnest(k.confkey) WITH ORDINALITY u(num, ord)
                 JOIN pg_attribute a ON a.attrelid = k.confrelid AND a.attnum = u.num) AS "refColumns"
         FROM pg_constraint k WHERE k.conrelid = to_regclass('review.' || $1::text) AND k.contype IN ('p', 'u', 'f', 'c', 'x')`,
      [table],
    );

  it.each(TABLE_NAMES)('G4-09: review.%s has its keys and checks, and no other', async (table) => {
    const spec = SCHEMA[table]!;
    const found = await constraints(table);
    const uniques = Object.fromEntries(found.filter((k) => k.type === 'p' || k.type === 'u').map((k) => [k.name, k.columns]));
    expect(uniques).toEqual(spec.uniques);
    const foreign = Object.fromEntries(found.filter((k) => k.type === 'f').map((k) => [k.name, [k.columns, k.ref, k.refColumns]]));
    // Phase 4a adds a key from each report line to its item or asset (its §3.11): at least these.
    if (['report_stock_lines', 'report_equipment_lines'].includes(table)) expect(foreign).toMatchObject(spec.foreign);
    else expect(foreign).toEqual(spec.foreign);
    // Nothing is hard deleted, so no key cascades.
    expect(found.filter((k) => k.type === 'f' && !['r', 'a'].includes(k.action)).map((k) => k.name)).toEqual([]);
    expect(sorted(found.filter((k) => k.type === 'c').map((k) => k.name))).toEqual(sorted(spec.checks));
  });

  it.each(TABLE_NAMES)('G4-09: review.%s has the indexes of 3.12, with their predicates', async (table) => {
    const found = await rows<{ name: string; columns: string; unique: boolean; predicate: string | null }>(
      `SELECT i.relname AS name, x.indisunique AS unique, pg_get_expr(x.indpred, x.indrelid) AS predicate,
              (SELECT string_agg(a.attname, ', ' ORDER BY k.ord) FROM unnest(x.indkey::int2[]) WITH ORDINALITY AS k(num, ord)
                 JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = k.num) AS columns
         FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid
        WHERE x.indrelid = to_regclass('review.' || $1::text) AND x.indisvalid`,
      [table],
    );
    expect(found.length).toBeGreaterThan(0);
    const missing = SCHEMA[table]!.indexes.filter(
      (want) =>
        !found.some(
          (r) =>
            (want.name === undefined || r.name === want.name) && r.columns === want.columns && (!want.unique || r.unique) &&
            (want.where === undefined ? r.predicate === null : r.predicate !== null && want.where.every((part) => part.test(r.predicate!))),
        ),
    );
    expect(missing.map((m) => m.name ?? `${m.columns} ${m.where ?? ''}`)).toEqual([]);
    // A further unique index would refuse rows that the specification accepts.
    const unique = [...Object.keys(SCHEMA[table]!.uniques), ...SCHEMA[table]!.indexes.filter((i) => i.unique).map((i) => i.name!)];
    expect(sorted(found.filter((r) => r.unique).map((r) => r.name))).toEqual(sorted(unique));
  });

  it.each(TABLE_NAMES)('G4-09: review.%s has its triggers, enabled, with safe functions', async (table) => {
    const found = await rows<{ name: string; enabled: string; definer: boolean; open: boolean; config: string[] | null }>(
      `SELECT t.tgname AS name, t.tgenabled::text AS enabled, p.prosecdef AS definer, p.proconfig AS config,
              EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0) AS open
         FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
        WHERE t.tgrelid = to_regclass('review.' || $1::text) AND NOT t.tgisinternal`,
      [table],
    );
    expect(sorted(found.map((t) => t.name))).toEqual(sorted(SCHEMA[table]!.triggers));
    for (const t of found) {
      expect([t.name, ['O', 'A'].includes(t.enabled), t.definer, t.open, t.config]).toEqual([t.name, true, false, false, ['search_path=pg_catalog']]);
    }
  });
});
