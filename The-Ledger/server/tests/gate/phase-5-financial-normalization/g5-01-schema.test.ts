/**
 * G5-01, 02, 03, 05 and 12: what the schema `financial` holds (spec docs/backend/phases/
 * PHASE-5-financial-normalization.md 3 and 9.2). Every list is typed from section 3, not read from the migrations.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { asRole } from '../../support/phase1/db-outcome.ts';
import { asRuntime, broke, byGrant, byTrigger, trial } from '../../support/phase4a/db.ts';
import { insert } from '../../support/phase4a/seeds.ts';
import { columnsOf, KINDS, NAMES, seedBooks, TABLES, type Books } from '../../support/phase5/books.ts';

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

describe('G5-01 the columns of `financial`', () => {
  it('G5-01: the tables are those of section 3, and every column has its name, type and emptiness', async () => {
    const found = await h.ownerQuery<{ table: string; column: string; type: string; nullable: boolean }>(
      `SELECT c.relname AS "table", a.attname AS "column", format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable
         FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'financial' AND c.relkind IN ('r','p','v','m') AND a.attnum > 0 AND NOT a.attisdropped`,
    );
    expect([...new Set(found.rows.map((r) => r.table))].sort()).toEqual([...NAMES].sort());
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

  it('G5-02: only the app has USAGE on the schema', async () => {
    const found = await h.ownerQuery<{ app: boolean; worker: boolean; runtime: boolean }>(
      `SELECT has_schema_privilege('ledger_app', 'financial', 'USAGE') AS app, has_schema_privilege('ledger_worker', 'financial', 'USAGE') AS worker,
              has_schema_privilege('ledger_runtime', 'financial', 'USAGE') AS runtime`,
    );
    expect(found.rows[0]).toEqual({ app: true, worker: false, runtime: false });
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
  ['payroll_record_entries', 'payroll_record_entries_rules'], ['payroll_records', 'payroll_records_totals'],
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

  type Row = Record<string, unknown>;
  /** A row the table accepts, then one fact changed. The triggers are off: only the constraint may answer. */
  const rowOf = (table: string, recordId: string): Row => {
    const { w } = b;
    const company_id = w.companyId;
    switch (table) {
      case 'records': return { company_id, record_id: recordId, record_type: 'inventory_mutation', job_id: w.j1, submission_id: b.report.submissionId, line_no: 9, worker_id: w.worker1.userId, submitted_by: w.worker1.userId, is_direct: false, amount: '1', currency: 'GBP', approved_by: w.ceo.userId, approved_at: new Date().toISOString() };
      case 'timesheet_entries': return { company_id, record_id: recordId, shift_id: randomUUID(), started_at: '2026-01-05T08:00:00Z', ended_at: '2026-01-05T09:00:00Z', work_date: '2026-01-05', break_minutes: 0, worked_seconds: 3600, billable_seconds: 3600, rate: '18.00', rate_source: 'worker_profile', classification: 'employee', pm_closed: false };
      case 'expense_entries': return { company_id, record_id: recordId, category: 'travel', date_incurred: '2026-01-05', description: 'd', billable_to_client: false };
      case 'inventory_mutations': return { company_id, record_id: recordId, stock_item_id: w.items[0], quantity: '1', unit: 'box', location_id: w.depot, unit_cost: '1' };
      case 'equipment_usage_records': return { company_id, record_id: recordId, asset_id: w.assets[0], duration_minutes: 1, cost_model: 'per_hour', cost_rate: '1' };
      case 'invoice_line_items': return { company_id, record_id: recordId, source_record_id: b.expense.recordId, description: 'd' };
      case 'correction_requests': return { company_id, request_id: recordId, record_id: b.ts2.recordId, kind: 'void', reason: 'Gate correction reason', base_sequence: 0, requested_by: w.ceo.userId };
      case 'correction_records': return { company_id, correction_id: recordId, request_id: b.pendingRequest, record_id: b.ts2.recordId, sequence: 7, kind: 'void', job_id: w.j1, currency: 'GBP', previous_amount: '1', corrected_amount: '0', approved_by: w.ceo.userId, approved_at: new Date().toISOString() };
      case 'payroll_exports': return { company_id, export_id: recordId, period_start: '2026-01-01', period_end: '2026-01-31', created_by: w.ceo.userId };
      default: return { company_id, payroll_record_id: recordId, export_id: b.exportId, worker_id: w.worker2.userId, classification: 'employee', worked_seconds: 1, billable_seconds: 1, gross_value: '1', entry_count: 1 };
    }
  };
  const TYPE_OF: Record<string, string> = {
    timesheet_entries: 'timesheet_entry', expense_entries: 'expense_entry', inventory_mutations: 'inventory_mutation',
    equipment_usage_records: 'equipment_usage_record', invoice_line_items: 'invoice_line_item',
  };
  /** A kind row gets a header of its own first. */
  const bad = (table: string, change: Row) =>
    trial(h, async (client: pg.PoolClient) => {
      const id = randomUUID();
      for (const t of new Set(['records', table])) await client.query(`ALTER TABLE financial.${t} DISABLE TRIGGER USER`);
      if (KINDS.includes(table)) await insert(client, 'financial.records', { ...rowOf('records', id), record_type: TYPE_OF[table] });
      await insert(client, `financial.${table}`, { ...rowOf(table, id), ...change });
    });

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
