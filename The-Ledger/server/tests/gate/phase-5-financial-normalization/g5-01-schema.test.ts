/**
 * G5-01, 02, 03, 05 and 12: what the schema `financial` holds (spec docs/backend/phases/
 * PHASE-5-financial-normalization.md 3 and 9.2). Every list is typed from section 3, not read from the migrations.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { asRole } from '../../support/phase1/db-outcome.ts';
import { asRuntime, broke, byGrant, byTrigger, trial } from '../../support/phase4a/db.ts';
import { columnsOf, insertBare, KINDS, NAMES, seedBooks, TABLES, type Books, type Row } from '../../support/phase5/books.ts';

let h: Harness;
let b: Books;
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  b = await seedBooks(h);
});
afterAll(async () => {
  await h?.close();
});

const rows = async (table: string) => (await h.ownerQuery<{ row: string }>(`SELECT t::text AS row FROM financial.${table} t ORDER BY 1`)).rows.map((r) => r.row);
const everything = async () => Object.fromEntries(await Promise.all(NAMES.map(async (t) => [t, await rows(t)] as const)));

/**
 * The two views Phase 6 adds (PHASE-6 3.4). Until job M2 lands there are none and the worker has no USAGE; after it
 * there are exactly these two, with these columns. Nothing between, and nothing besides.
 */
const VIEWS: Record<string, string> = {
  accounting_expenses: 'company_id record_id job_id currency amount voided sequence correction_id entry_date category approved_at',
  accounting_expense_changes: 'company_id record_id correction_id approved_at',
};

type Query = <R extends Record<string, unknown>>(text: string) => Promise<{ rows: R[] }>;

/** Every way the views and the rights on `financial` differ from the two allowed states. */
async function beyondPhase5(query: Query): Promise<string[]> {
  const problems: string[] = [];
  const relations = (await query<{ name: string; kind: string; columns: string | null }>(
    `SELECT c.relname AS name, c.relkind::text AS kind,
            (SELECT string_agg(a.attname, ' ' ORDER BY a.attname) FROM pg_attribute a
              WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS columns
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'financial' AND c.relkind NOT IN ('i', 'I', 'c', 't')`,
  )).rows;
  const views = relations.filter((r) => r.kind !== 'r');
  for (const view of views) {
    const wanted = VIEWS[view.name];
    if (wanted === undefined || view.kind !== 'v') problems.push(`unexpected relation ${view.name} (${view.kind})`);
    else if (view.columns?.split(' ').sort().join(' ') !== wanted.split(' ').sort().join(' ')) problems.push(`${view.name} has the columns ${view.columns}`);
  }
  const present = views.length > 0;
  if (present && views.length !== Object.keys(VIEWS).length) problems.push(`not both views: ${views.map((v) => v.name).join(', ')}`);

  const schema = (await query<{ usage: boolean; create: boolean }>(
    `SELECT has_schema_privilege('ledger_worker', 'financial', 'USAGE') AS usage,
            has_schema_privilege('ledger_worker', 'financial', 'CREATE') AS "create"`,
  )).rows[0]!;
  if (schema.usage !== present) problems.push(`ledger_worker USAGE is ${schema.usage} with ${views.length} views`);
  if (schema.create) problems.push('ledger_worker may CREATE in financial');

  const held = (await query<{ role: string; name: string; privilege: string }>(
    `SELECT r.role, c.relname AS name, p.privilege
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
            unnest(ARRAY['ledger_app', 'ledger_worker', 'ledger_runtime']) AS r(role),
            unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) AS p(privilege)
      WHERE n.nspname = 'financial' AND c.relkind NOT IN ('i', 'I', 'c', 't', 'S')
        AND (has_table_privilege(r.role, c.oid, p.privilege)
             OR CASE WHEN p.privilege IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
                     THEN has_any_column_privilege(r.role, c.oid, p.privilege) ELSE false END)`,
  )).rows;
  const kindOf = new Map(relations.map((r) => [r.name, r.kind]));
  for (const h of held) {
    // The app's rights on the tables are G5-02's own rows; on a view it may only read.
    if (h.role === 'ledger_app' && kindOf.get(h.name) === 'r') continue;
    if (kindOf.get(h.name) === 'v' && VIEWS[h.name] !== undefined && h.role !== 'ledger_runtime' && h.privilege === 'SELECT') continue;
    problems.push(`${h.role} holds ${h.privilege} on ${h.name}`);
  }
  for (const name of views.map((v) => v.name).filter((n) => VIEWS[n] !== undefined)) {
    for (const role of ['ledger_app', 'ledger_worker']) {
      if (!held.some((h) => h.role === role && h.name === name && h.privilege === 'SELECT')) problems.push(`${role} cannot read ${name}`);
    }
  }
  return problems;
}

describe('G5-01 the columns of `financial`', () => {
  it('G5-01: the tables are those of section 3, and every column has its name, type and emptiness', async () => {
    const found = await h.ownerQuery<{ table: string; column: string; type: string; nullable: boolean; kind: string }>(
      `SELECT c.relname AS "table", a.attname AS "column", format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable,
              c.relkind::text AS kind
         FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'financial' AND c.relkind IN ('r','p','v','m') AND a.attnum > 0 AND NOT a.attisdropped`,
    );
    // The two Phase 6 views are not tables of section 3; their columns are asked by `beyondPhase5`. Any other view stays.
    const tables = found.rows.filter((r) => !(r.kind === 'v' && VIEWS[r.table] !== undefined));
    expect([...new Set(tables.map((r) => r.table))].sort()).toEqual([...NAMES].sort());
    expect(await beyondPhase5((text) => h.ownerQuery(text))).toEqual([]);
    for (const table of NAMES) {
      const have = new Map(found.rows.filter((r) => r.table === table).map((r) => [r.column, r]));
      expect.soft([...have.keys()].sort(), table).toEqual([...columnsOf(table)].sort());
      for (const spec of TABLES[table]!.split(' ')) {
        const [column, rest] = [spec.slice(0, spec.indexOf(':')), spec.slice(spec.indexOf(':') + 1)];
        const is = have.get(column);
        if (is === undefined) continue;
        const type = rest.replace(/[?~]$/, '');
        if (type !== '*') expect.soft(is.type.replace('timestamp with time zone', 'timestamptz'), `${table}.${column}`).toBe(type);
        if (!rest.endsWith('~')) expect.soft(is.nullable, `${table}.${column} may be empty`).toBe(rest.endsWith('?'));
      }
    }
  });
});

const without = (table: string, ...withheld: string[]) => columnsOf(table).filter((c) => !withheld.includes(c));
/** 3.8. */
const APP_INSERT: Record<string, string[]> = {
  records: without('records', 'status', 'submitted_by', 'is_direct'),
  ...Object.fromEntries(KINDS.map((t) => [t, without(t, 'record_type', 'inclusion_status')])),
  correction_requests: 'company_id request_id record_id kind reason new_quantity new_worked_seconds new_unit_value new_amount new_category new_date_incurred new_description base_sequence requested_by'.split(' '),
  correction_records: without('correction_records', 'delta', 'created_xact'),
  payroll_exports: without('payroll_exports', 'created_at', 'created_xact'),
  payroll_records: columnsOf('payroll_records'),
  payroll_record_entries: columnsOf('payroll_record_entries'),
};
const APP_UPDATE: Record<string, string[]> = { records: ['status'], correction_requests: ['status', 'decided_by', 'decided_at', 'decision_note'] };

async function privileges(role: string, table: string) {
  const found = await h.ownerQuery<{ column: string; s: boolean; i: boolean; u: boolean }>(
    `SELECT a.attname AS column,
            has_column_privilege($1, c.oid, a.attnum, 'SELECT') AS s,
            has_column_privilege($1, c.oid, a.attnum, 'INSERT') AS i,
            has_column_privilege($1, c.oid, a.attnum, 'UPDATE') AS u
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'financial' AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped`,
    [role, table],
  );
  const whole = await h.ownerQuery<{ d: boolean; t: boolean }>(
    `SELECT has_table_privilege($1, $2, 'DELETE') AS d, has_table_privilege($1, $2, 'TRUNCATE') AS t`, [role, `financial.${table}`],
  );
  return { columns: found.rows, ...whole.rows[0]! };
}
const granted = (p: { columns: Array<Record<string, unknown>> }, key: 's' | 'i' | 'u') =>
  p.columns.filter((r) => r[key]).map((r) => r.column as string).sort();

describe('G5-02 the grants of 3.8', () => {
  it.each(NAMES)('G5-02: what each role holds on financial.%s is exactly 3.8', async (table) => {
    const app = await privileges('ledger_app', table);
    expect({ select: granted(app, 's'), insert: granted(app, 'i'), update: granted(app, 'u'), del: app.d, truncate: app.t }).toEqual({
      select: [...columnsOf(table)].sort(), insert: [...APP_INSERT[table]!].sort(), update: [...(APP_UPDATE[table] ?? [])].sort(), del: false, truncate: false,
    });
    for (const role of ['ledger_worker', 'ledger_runtime']) {
      const other = await privileges(role, table);
      expect([role, granted(other, 's'), granted(other, 'i'), granted(other, 'u'), other.d, other.t]).toEqual([role, [], [], [], false, false]);
    }
  });

  it('G5-02: the app has USAGE on the schema, the runtime role none, and the worker only for the two views of Phase 6', async () => {
    const found = await h.ownerQuery<{ app: boolean; runtime: boolean }>(
      `SELECT has_schema_privilege('ledger_app', 'financial', 'USAGE') AS app, has_schema_privilege('ledger_runtime', 'financial', 'USAGE') AS runtime`,
    );
    expect(found.rows[0]).toEqual({ app: true, runtime: false });
    expect(await beyondPhase5((text) => h.ownerQuery(text))).toEqual([]);
  });

  it('G5-02 (control): the state after Phase 6 M2 passes, and anything beyond it is found', async () => {
    const outcome = await trial(h, async (client) => {
      const query: Query = (text) => client.query(text);
      const after = async (statement: string) => {
        await client.query('SAVEPOINT s');
        await client.query(statement);
        const problems = await beyondPhase5(query);
        await client.query('ROLLBACK TO SAVEPOINT s');
        return problems;
      };
      // Stand-ins with the plan's columns, whether or not M2 has landed. All of it is rolled back.
      for (const [name, columns] of Object.entries(VIEWS)) {
        await client.query(`DROP VIEW IF EXISTS financial.${name}`);
        await client.query(`CREATE VIEW financial.${name} AS SELECT ${columns.split(' ').map((c) => `NULL::text AS "${c}"`).join(', ')}`);
        await client.query(`GRANT SELECT ON financial.${name} TO ledger_app, ledger_worker`);
      }
      await client.query('GRANT USAGE ON SCHEMA financial TO ledger_worker');
      expect(await beyondPhase5(query)).toEqual([]);
      for (const statement of [
        'GRANT SELECT ON financial.records TO ledger_worker',
        'GRANT SELECT (amount) ON financial.records TO ledger_worker',
        'GRANT UPDATE ON financial.accounting_expenses TO ledger_worker',
        'GRANT INSERT ON financial.accounting_expense_changes TO ledger_app',
        'GRANT SELECT ON financial.accounting_expenses TO ledger_runtime',
        'CREATE VIEW financial.accounting_third AS SELECT 1 AS one',
        'DROP VIEW financial.accounting_expense_changes',
        'REVOKE USAGE ON SCHEMA financial FROM ledger_worker',
      ]) {
        expect([statement, (await after(statement)).length > 0]).toEqual([statement, true]);
      }
    });
    expect(outcome).toEqual({ ok: true });
  });

  it('G5-02: a withheld column is refused to the app, and every read and insert to the worker and the runtime role', async () => {
    for (const table of NAMES) {
      for (const column of columnsOf(table).filter((c) => !APP_INSERT[table]!.includes(c))) {
        byGrant(await asRole(h, 'ledger_app', `INSERT INTO financial.${table} (${column}) VALUES (DEFAULT)`), `app ${table}.${column}`);
      }
      for (const statement of [`SELECT 1 FROM financial.${table}`, `INSERT INTO financial.${table} (company_id) VALUES ('${b.w.companyId}')`]) {
        byGrant(await asRole(h, 'ledger_worker', statement), `worker ${statement}`);
        byGrant(await asRuntime(h, statement), `runtime ${statement}`);
      }
    }
  });
});

describe('G5-03 nothing is deleted (D-05)', () => {
  it.each(NAMES)('G5-03: DELETE and TRUNCATE of financial.%s are refused to every role, the owner included', async (table) => {
    const before = await everything();
    expect(before[table]!.length, 'a row for the triggers to refuse').toBeGreaterThan(0);
    for (const statement of [`DELETE FROM financial.${table}`, `TRUNCATE financial.${table} CASCADE`]) {
      byGrant(await asRole(h, 'ledger_app', statement), `app ${statement}`);
      byGrant(await asRole(h, 'ledger_worker', statement), `worker ${statement}`);
      byGrant(await asRuntime(h, statement), `runtime ${statement}`);
      const owner = await trial(h, async (client) => {
        // Only this table's own truncate trigger is left, so that a child's cannot answer for it.
        const others = await client.query<{ name: string }>(
          `SELECT format('ALTER TABLE %I.%I DISABLE TRIGGER %I', n.nspname, c.relname, t.tgname) AS name
             FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE NOT t.tgisinternal AND t.tgname LIKE '%\\_no\\_truncate' AND NOT (n.nspname = 'financial' AND c.relname = $1)`, [table],
        );
        for (const other of others.rows) await client.query(other.name);
        await client.query(statement);
      });
      byTrigger(owner, `${table}_no_${statement.startsWith('DELETE') ? 'delete' : 'truncate'}`, `owner ${statement}`);
    }
    expect(await everything()).toEqual(before);
  });
});

// ---------------------------------------------------------------------------
// G5-05
// ---------------------------------------------------------------------------

const keys = (table: string, ...columns: string[]) => [`${table}_pkey`, ...['company_id', ...columns].map((c) => `${table}_${c}_fkey`)];
const CONSTRAINTS = [
  ...keys('records', 'job_id', 'submission_id', 'worker_id', 'submitted_by', 'approved_by'),
  ...keys('timesheet_entries', 'record_id'), ...keys('expense_entries', 'record_id'),
  ...keys('inventory_mutations', 'record_id', 'stock_item_id', 'location_id'), ...keys('equipment_usage_records', 'record_id', 'asset_id'),
  ...keys('invoice_line_items', 'record_id', 'source_record_id'),
  ...keys('correction_requests', 'record_id', 'requested_by', 'decided_by'),
  ...keys('correction_records', 'request_id', 'record_id', 'job_id', 'approved_by'),
  ...keys('payroll_exports', 'created_by'), ...keys('payroll_records', 'export_id', 'worker_id'),
  ...keys('payroll_record_entries', 'record_id', 'payroll_record_id'),
  'records_line_no_check', 'records_worker_check', 'records_direct_check', 'expense_entries_direct_reason_check',
  'correction_requests_new_category_check', 'correction_requests_new_description_check', 'correction_records_amount_check',
  'correction_records_values_check', 'payroll_records_entry_count_check',
];
const TRIGGERS: Array<[string, string]> = [
  ...NAMES.flatMap((t): Array<[string, string]> => [[t, `${t}_no_delete`], [t, `${t}_no_truncate`]]),
  ...NAMES.filter((t) => t !== 'records' && t !== 'correction_requests').map((t): [string, string] => [t, `${t}_no_update`]),
  ...KINDS.map((t): [string, string] => [t, `${t}_matches_source`]),
  ['records', 'records_approved_only'], ['records', 'records_child_present'], ['records', 'records_status_only'],
  ['payroll_record_entries', 'payroll_record_entries_rules'], ['payroll_record_entries', 'payroll_records_totals'],
  ['payroll_records', 'payroll_records_totals'],
  ['correction_requests', 'correction_requests_rules'], ['correction_records', 'correction_records_match_request'],
  ['correction_requests', 'correction_requests_applied'],
];
/** 3.2 to 3.6 unique keys (marked) and the indexes of 3.10: table, columns in order, and what a predicate names. */
const INDEXES: Array<{ table: string; columns: string; unique?: true; where?: string[] }> = [
  { table: 'records', columns: 'company_id record_id', unique: true },
  { table: 'records', columns: 'company_id submission_id record_type line_no', unique: true },
  { table: 'records', columns: 'company_id record_id record_type', unique: true },
  ...KINDS.map((table) => ({ table, columns: 'company_id record_id', unique: true as const })),
  { table: 'correction_requests', columns: 'company_id request_id', unique: true },
  { table: 'correction_requests', columns: 'company_id record_id', unique: true, where: ['pending'] },
  { table: 'correction_records', columns: 'company_id correction_id', unique: true },
  { table: 'correction_records', columns: 'company_id record_id sequence', unique: true },
  { table: 'correction_records', columns: 'company_id request_id', unique: true },
  { table: 'payroll_exports', columns: 'company_id export_id', unique: true },
  { table: 'payroll_records', columns: 'company_id payroll_record_id', unique: true },
  { table: 'payroll_records', columns: 'company_id export_id worker_id classification', unique: true },
  { table: 'payroll_record_entries', columns: 'company_id record_id', unique: true },
  { table: 'records', columns: 'company_id approved_at record_id' },
  { table: 'records', columns: 'company_id job_id approved_at record_id' },
  { table: 'records', columns: 'company_id worker_id approved_at record_id' },
  { table: 'records', columns: 'company_id approved_at record_id', where: ['normalized', 'expense_entry', 'invoice_line_item'] },
  { table: 'payroll_record_entries', columns: 'company_id payroll_record_id' },
  { table: 'correction_requests', columns: 'company_id status requested_at request_id' },
  { table: 'correction_requests', columns: 'company_id record_id requested_at request_id' },
  { table: 'timesheet_entries', columns: 'company_id work_date record_id' },
  { table: 'payroll_exports', columns: 'company_id created_at export_id' },
  { table: 'correction_records', columns: 'company_id approved_at correction_id' },
];

describe('G5-05 constraints, triggers and indexes of section 3', () => {
  it('G5-05: every constraint and trigger is there by name, and every index by its columns', async () => {
    const constraints = await h.ownerQuery<{ name: string }>(
      `SELECT c.conname AS name FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = 'financial'`,
    );
    const have = constraints.rows.map((r) => r.name);
    expect(CONSTRAINTS.filter((n) => !have.includes(n))).toEqual([]);
    const triggers = await h.ownerQuery<{ name: string }>(
      `SELECT c.relname || '.' || t.tgname AS name FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'financial' AND NOT t.tgisinternal`,
    );
    const fired = triggers.rows.map((r) => r.name);
    expect(TRIGGERS.map(([t, n]) => `${t}.${n}`).filter((n) => !fired.includes(n))).toEqual([]);
    const indexes = await h.ownerQuery<{ table: string; unique: boolean; columns: string; predicate: string | null }>(
      `SELECT c.relname AS "table", x.indisunique AS unique, pg_get_expr(x.indpred, x.indrelid) AS predicate,
              (SELECT string_agg(pg_get_indexdef(x.indexrelid, k, true), ' ' ORDER BY k) FROM generate_series(1, x.indnkeyatts) k) AS columns
         FROM pg_index x JOIN pg_class c ON c.oid = x.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'financial'`,
    );
    const missing = INDEXES.filter((want) => !indexes.rows.some((r) =>
      r.table === want.table && r.columns.replaceAll(' DESC', '').replaceAll('"', '') === want.columns && (!want.unique || r.unique)
      && (want.where === undefined ? r.predicate === null : want.where.every((w) => (r.predicate ?? '').includes(w))),
    ));
    expect(missing).toEqual([]);
  });

  const bad = (table: string, change: Row) => trial(h, (client) => insertBare(client, b, table, change));

  const NAMED: Array<[string, string, Row]> = [
    ['records', 'records_line_no_check', { record_type: 'expense_entry', line_no: 1 }],
    ['records', 'records_line_no_check', { line_no: 0 }],
    ['records', 'records_worker_check', { worker_id: null }],
    ['records', 'records_direct_check', { is_direct: true, worker_id: null }],
    ['expense_entries', 'expense_entries_direct_reason_check', { direct_reason: '' }],
    ['expense_entries', 'expense_entries_direct_reason_check', { direct_reason: 'x'.repeat(1001) }],
    ['correction_requests', 'correction_requests_new_category_check', { kind: 'adjustment', new_category: 'toys' }],
    ['correction_requests', 'correction_requests_new_description_check', { kind: 'adjustment', new_description: 'x'.repeat(501) }],
    ['correction_records', 'correction_records_amount_check', { corrected_amount: '-1' }],
    ['correction_records', 'correction_records_amount_check', { previous_amount: '-1' }],
    ['correction_records', 'correction_records_values_check', { corrected_quantity: '-1' }],
    ['correction_records', 'correction_records_values_check', { corrected_quantity: '2', corrected_worked_seconds: 1 }],
    ['correction_records', 'correction_records_values_check', { kind: 'adjustment', corrected_quantity: '0', corrected_amount: '1' }],
    ['correction_records', 'correction_records_values_check', { kind: 'adjustment', corrected_amount: '0' }],
    ['correction_records', 'correction_records_values_check', { kind: 'adjustment', corrected_quantity: '1', corrected_worked_seconds: 1, corrected_unit_value: '0', corrected_amount: '1' }],
    ['payroll_records', 'payroll_records_entry_count_check', { entry_count: 0 }],
  ];
  /** Rules section 3 states without a name: the constraint is a check of the table. */
  const UNNAMED: Array<[string, Row]> = [
    ['records', { record_type: 'payroll_record' }], ['records', { amount: '-0.01' }], ['records', { currency: 'gbp' }], ['records', { status: 'synced' }],
    ['timesheet_entries', { classification: 'subcontractor' }],
    ['inventory_mutations', { quantity: '0' }],
    ['correction_requests', { kind: 'reversal' }], ['correction_requests', { reason: 'x'.repeat(9) }], ['correction_requests', { reason: 'x'.repeat(1001) }],
    ['correction_requests', { status: 'pending_approval' }], ['correction_requests', { status: 'approved' }],
    ['correction_requests', { status: 'rejected', decided_by: null, decided_at: null }],
    ['payroll_exports', { period_end: '2025-12-31' }],
  ];

  it('G5-05: each named check breaks with 23514 and its name', async () => {
    for (const [table, name, change] of NAMED) broke(await bad(table, change), '23514', name, `${name} ${JSON.stringify(change)}`);
  });

  it('G5-05: the rules stated without a name are checks too', async () => {
    for (const [table, change] of UNNAMED) {
      const o = await bad(table, change);
      expect([table, change, o.code, new RegExp(`^${table}_\\w+_check$`).test(o.constraint ?? '')]).toEqual([table, change, '23514', true]);
    }
  });

  /** The unique key of these columns, by whatever name. */
  const keyName = async (table: string, columns: string) =>
    (await h.ownerQuery<{ name: string }>(
      `SELECT i.relname AS name FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid
        WHERE x.indrelid = $1::regclass AND x.indisunique AND x.indpred IS NULL AND pg_get_indexdef(x.indexrelid) LIKE $2`,
      [`financial.${table}`, `%(${columns})%`],
    )).rows[0]?.name ?? `no unique key of ${table} (${columns})`;
  const twice = (table: string, first: Row, second: Row) =>
    trial(h, async (client) => {
      await insertBare(client, b, table, first);
      await insertBare(client, b, table, second);
    });

  it('G5-05: a second line of a submission, a second record of a sequence and a second row of a worker and class break their keys', async () => {
    broke(await twice('records', {}, {}), '23505', await keyName('records', 'company_id, submission_id, record_type, line_no'));
    expect(await twice('records', {}, { line_no: 10 })).toEqual({ ok: true });

    const [one, two] = [randomUUID(), randomUUID()];
    const sequences = (sequence: number) =>
      trial(h, async (client) => {
        await insertBare(client, b, 'correction_requests', { request_id: one });
        await insertBare(client, b, 'correction_requests', { request_id: two, record_id: b.ts.recordId });
        await insertBare(client, b, 'correction_records', { request_id: one });
        await insertBare(client, b, 'correction_records', { request_id: two, sequence });
      });
    broke(await sequences(7), '23505', await keyName('correction_records', 'company_id, record_id, sequence'));
    expect(await sequences(8)).toEqual({ ok: true });

    broke(await twice('payroll_records', {}, {}), '23505', await keyName('payroll_records', 'company_id, export_id, worker_id, classification'));
    expect(await twice('payroll_records', {}, { classification: 'contractor' })).toEqual({ ok: true });
  });

  it('G5-05: each of the eight expense categories is taken (EXPENSE_DOMAIN)', async () => {
    for (const new_category of ['travel', 'accommodation', 'materials', 'tools_equipment', 'subcontractor', 'meals_subsistence', 'communication', 'other']) {
      expect([new_category, await bad('correction_requests', { kind: 'adjustment', new_category })]).toEqual([new_category, { ok: true }]);
    }
  });

  it('G5-05: the template rows themselves are accepted', async () => {
    for (const table of NAMES.filter((t) => t !== 'payroll_record_entries')) {
      expect([table, await bad(table, {})]).toEqual([table, { ok: true }]);
    }
  });
});

describe('G5-12 the functions of `financial`', () => {
  it('G5-12: none is executable by PUBLIC, each is the invoker’s, with a fixed search_path, and none calls set_config', async () => {
    const found = await h.ownerQuery<{ name: string; public: boolean; definer: boolean; path: boolean; config: boolean }>(
      `SELECT p.proname AS name, p.prosecdef AS definer, p.prosrc ILIKE '%set_config%' AS config,
              coalesce((SELECT bool_or(x LIKE 'search_path=%') FROM unnest(p.proconfig) x), false) AS path,
              (p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')) AS public
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'financial'`,
    );
    expect(found.rows.length).toBeGreaterThan(0);
    expect(found.rows.filter((r) => r.public || r.definer || !r.path || r.config)).toEqual([]);
  });
});
