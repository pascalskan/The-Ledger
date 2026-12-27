/**
 * G1-01 ... G1-10: build, schema, grants and database rules of the tenant schema.
 * Spec: docs/backend/phases/PHASE-1-tenant.md 9.3, 3.1 - 3.6, 3.8.
 *
 * Written from the specification. Every statement that could be wrongly allowed runs inside BEGIN ... ROLLBACK.
 * Each refusal has a control, or names the constraint or SQLSTATE, so it cannot pass for the wrong reason.
 */
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultAppRoot, lintMigrationSql } from '../../support/boundary-scanner.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { asOwner, asRole, type Outcome } from '../../support/phase1/db-outcome.ts';
import { PHASE_0_MIGRATIONS } from '../../support/phase1/pins.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

const TABLES = ['plans', 'companies', 'subscriptions', 'configurations'] as const;
const migrationsDir = join(defaultAppRoot(), 'migrations');
const migrationText = (tag: string): string => readFileSync(join(migrationsDir, `${tag}.sql`), 'utf8').replace(/\r\n/g, '\n');
const journalTags = (): string[] =>
  (JSON.parse(readFileSync(join(migrationsDir, 'meta', '_journal.json'), 'utf8')) as { entries: Array<{ idx: number; tag: string }> }).entries
    .sort((a, b) => a.idx - b.idx)
    .map((e) => e.tag);
const PHASE_1_NAMES = ['tenant_tables', 'tenant_grants', 'tenant_rules', 'tenant_seed_plans'];
/** Everything after Phase 0, job C's platform_company_fk included. */
const phase1Tags = (): string[] => journalTags().slice(Object.keys(PHASE_0_MIGRATIONS).length);

const refused = (outcome: Outcome, code: string, what: string): void => {
  expect(outcome.ok, `${what} was allowed`).toBe(false);
  expect(outcome.code, `${what} -> ${outcome.message}`).toBe(code);
};
const allowed = (outcome: Outcome, what: string): void => {
  expect(outcome.ok, `${what} -> ${outcome.code} ${outcome.message}`).toBe(true);
};

describe('G1-01, G1-02 build and the earlier gate', () => {
  it.todo('G1-01 (Command, run by the PM): npm run check and npm run build pass with all jobs merged; dist/ holds no file from server/tests/');
  it.todo('G1-02 (Command, run by the PM): npm test passes with the PA-04 migration applied');
});

describe('G1-03 migrations', () => {
  it('G1-03: the three Phase 0 migrations are unchanged', () => {
    for (const [tag, sha] of Object.entries(PHASE_0_MIGRATIONS)) {
      expect(createHash('sha256').update(migrationText(tag)).digest('hex'), tag).toBe(sha);
    }
    expect(journalTags().slice(0, 3)).toEqual(Object.keys(PHASE_0_MIGRATIONS));
  });

  it('G1-03: the Phase 1 migrations follow in the order of 3.8 and repeat no Phase 0 statement', () => {
    const after = journalTags().slice(3).map((tag) => tag.replace(/^\d+_/, ''));
    // the four of the module, then job C's; later phases' migrations may follow
    expect(after.slice(0, PHASE_1_NAMES.length + 1)).toEqual([...PHASE_1_NAMES, 'platform_company_fk']);
    const statements = (text: string): string[] => text.split('--> statement-breakpoint').map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s !== '');
    const phase0 = new Set(Object.keys(PHASE_0_MIGRATIONS).flatMap((tag) => statements(migrationText(tag))));
    for (const tag of journalTags().slice(3)) expect(statements(migrationText(tag)).filter((s) => phase0.has(s)), tag).toEqual([]);
  });
});

// ---- G1-04 --------------------------------------------------------------------------------------------------

type Column = [type: string, nullable: boolean, fallback: string | null];
const uuid = (nullable = false, fallback: string | null = null): Column => ['uuid', nullable, fallback];
const text = (nullable = false, fallback: string | null = null): Column => ['text', nullable, fallback];
const stamp = (nullable = false, fallback: string | null = 'now()'): Column => ['timestamp with time zone', nullable, fallback];
const NEW_ID = 'gen_random_uuid()';

const COLUMNS: Record<(typeof TABLES)[number], Record<string, Column>> = {
  plans: {
    plan_id: uuid(false, NEW_ID), code: text(), name: text(),
    feature_flags: ['jsonb', false, "'{}'::jsonb"], limits: ['jsonb', false, "'{}'::jsonb"],
    is_active: ['boolean', false, 'true'], created_at: stamp(),
  },
  companies: {
    company_id: uuid(false, NEW_ID), name: text(), status: text(false, "'active'::text"),
    is_demo: ['boolean', false, 'false'], lifecycle_version: ['integer', false, '1'],
    status_changed_at: stamp(), terminated_at: stamp(true, null), created_at: stamp(),
  },
  subscriptions: { subscription_id: uuid(false, NEW_ID), company_id: uuid(), plan_id: uuid(), created_at: stamp(), updated_at: stamp() },
  configurations: {
    company_id: uuid(), legal_name: text(), address: text(true), contact_email: text(true), contact_phone: text(true),
    website: text(true), default_currency: text(), updated_by: uuid(true), created_at: stamp(), updated_at: stamp(),
  },
};

/** name -> type and definition. CHECK bodies are behaviour (G1-05), so only their names are compared. */
const CONSTRAINTS: Record<(typeof TABLES)[number], Record<string, string>> = {
  plans: {
    plans_pkey: 'PRIMARY KEY (plan_id)', plans_code_key: 'UNIQUE (code)',
    plans_code_check: 'CHECK', plans_name_check: 'CHECK', plans_feature_flags_check: 'CHECK', plans_limits_check: 'CHECK',
  },
  companies: {
    companies_pkey: 'PRIMARY KEY (company_id)',
    companies_name_check: 'CHECK', companies_status_check: 'CHECK', companies_lifecycle_version_check: 'CHECK', companies_terminated_at_check: 'CHECK',
  },
  subscriptions: {
    subscriptions_pkey: 'PRIMARY KEY (subscription_id)', subscriptions_company_id_key: 'UNIQUE (company_id)',
    subscriptions_company_id_fkey: 'FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT',
    subscriptions_plan_id_fkey: 'FOREIGN KEY (plan_id) REFERENCES tenant.plans(plan_id) ON DELETE RESTRICT',
  },
  configurations: {
    configurations_pkey: 'PRIMARY KEY (company_id)',
    configurations_company_id_fkey: 'FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT',
    ...Object.fromEntries(
      ['legal_name', 'address', 'contact_email', 'contact_phone', 'website', 'default_currency'].map((c) => [`configurations_${c}_check`, 'CHECK']),
    ),
  },
};

const FUNCTIONS = ['enforce_company_rules', 'refuse_delete', 'refuse_immutable_change', 'require_company_state'];

describe('G1-04 the tenant schema is exactly section 3', () => {
  it('G1-04: exactly four tables, and nothing else in the schema but their indexes and the four functions', async () => {
    const relations = await h.ownerQuery<{ name: string; kind: string }>(
      `SELECT c.relname AS name, c.relkind AS kind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'tenant' AND c.relkind <> 'i'`,
    );
    expect(relations.rows.map((r) => `${r.kind}:${r.name}`).sort()).toEqual(TABLES.map((t) => `r:${t}`).sort());
    const indexes = await h.ownerQuery<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE schemaname = 'tenant'`);
    const backing = Object.values(CONSTRAINTS).flatMap((c) => Object.entries(c).filter(([, d]) => /^(PRIMARY|UNIQUE)/.test(d)).map(([name]) => name));
    expect(indexes.rows.map((r) => r.indexname).sort()).toEqual(backing.sort());
    const types = await h.ownerQuery(
      `SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'tenant' AND t.typtype IN ('e', 'd', 'r')`,
    );
    expect(types.rows).toEqual([]);
    const functions = await h.ownerQuery<{ proname: string }>(`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'tenant'`);
    expect(functions.rows.map((r) => r.proname).sort()).toEqual(FUNCTIONS);
  });

  it.each(TABLES)('G1-04: tenant.%s has exactly its columns, types, nullability, defaults and constraints', async (table) => {
    const columns = await h.ownerQuery<{ column_name: string; data_type: string; is_nullable: string; column_default: string | null }>(
      `SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'tenant' AND table_name = $1`,
      [table],
    );
    expect(Object.fromEntries(columns.rows.map((c) => [c.column_name, [c.data_type, c.is_nullable === 'YES', c.column_default]]))).toEqual(COLUMNS[table]);
    // The schema is not on the search_path, so pg_get_constraintdef prints qualified names.
    const constraints = await h.ownerQuery<{ conname: string; contype: string; def: string }>(
      `SELECT conname, contype, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = to_regclass('tenant.' || $1::text) AND contype <> 'n'`,
      [table],
    );
    // Phase 2 adds this key to the tenant schema (its §3.10); G2-10 asserts it.
    const own = constraints.rows.filter((c) => !(table === 'configurations' && c.conname === 'configurations_updated_by_fkey'));
    expect(Object.fromEntries(own.map((c) => [c.conname, c.contype === 'c' ? 'CHECK' : c.def]))).toEqual(CONSTRAINTS[table]);
  });

  it('G1-04: plans is the only table without company_id', async () => {
    const without = await h.ownerQuery<{ name: string }>(
      `SELECT t.table_name AS name FROM information_schema.tables t WHERE t.table_schema = 'tenant' AND NOT EXISTS
         (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = t.table_schema AND c.table_name = t.table_name AND c.column_name = 'company_id')`,
    );
    expect(without.rows.map((r) => r.name)).toEqual(['plans']);
  });
});

// ---- G1-05 --------------------------------------------------------------------------------------------------

describe('G1-05 the constraints hold against direct SQL by the owner', () => {
  const company = (column: string, value: string): string => {
    const columns: Record<string, string> = { company_id: 'gen_random_uuid()', name: "'Fine'", [column]: value };
    return `INSERT INTO tenant.companies (${Object.keys(columns).join(', ')}) VALUES (${Object.values(columns).join(', ')})`;
  };
  const plan = (column: string, value: string): string => {
    const columns: Record<string, string> = { code: "'gate_plan_check'", name: "'Fine'", [column]: value };
    return `INSERT INTO tenant.plans (${Object.keys(columns).join(', ')}) VALUES (${Object.values(columns).join(', ')})`;
  };
  // U+0085 and U+2028 are what separates the 3.1.9 character set from [[:cntrl:]].
  const BAD_NAMES = ["''", "' padded '", "repeat('a', 201)", "E'a\\tb'", "E'a\\u0085b'", "E'a\\u2028b'"];

  const companyCases: Array<[string, string, string]> = [
    ["status 'deleted'", company('status', "'deleted'"), 'companies_status_check'],
    ['terminated_at on an active company', company('terminated_at', 'now()'), 'companies_terminated_at_check'],
    ['a terminated company without terminated_at', company('status', "'terminated'"), 'companies_terminated_at_check'],
    ['lifecycle_version 0', company('lifecycle_version', '0'), 'companies_lifecycle_version_check'],
    ...BAD_NAMES.map((v): [string, string, string] => [`company name ${v}`, company('name', v), 'companies_name_check']),
    ...["repeat('a', 101)", "''", "' padded '", "E'a\\tb'", "E'a\\u0085b'", "E'a\\u2028b'"].map((v): [string, string, string] => [`plan name ${v}`, plan('name', v), 'plans_name_check']),
    ["plan code 'Standard'", plan('code', "'Standard'"), 'plans_code_check'],
    ["plan code '1abc'", plan('code', "'1abc'"), 'plans_code_check'],
    ["feature_flags '[]'", plan('feature_flags', "'[]'"), 'plans_feature_flags_check'],
    ["limits '[]'", plan('limits', "'[]'"), 'plans_limits_check'],
  ];

  it.each(companyCases)('G1-05: %s is refused (23514)', async (_what, sql, constraint) => {
    const outcome = await asOwner(h, sql);
    refused(outcome, '23514', sql);
    expect(outcome.constraint).toBe(constraint);
  });

  it('G1-05: controls - a valid company and a valid plan are accepted', async () => {
    allowed(await asOwner(h, company('name', "'Fine Ltd'")), 'a valid company');
    allowed(await asOwner(h, plan('name', "'Fine plan'")), 'a valid plan');
  });

  const configCases: Array<[string, string]> = [
    ...["'gbp'", "'GBPP'", "'GB'"].map((v): [string, string] => ['default_currency', v]),
    ...BAD_NAMES.map((v): [string, string] => ['legal_name', v]),
    ['contact_email', "'a@b'"],
    ['contact_email', "' a@b.co'"],
    ['contact_phone', "'07x'"],
    ['website', "'ftp://x'"],
    ['website', "'https://a b'"],
    ...["''", "' padded '", "repeat('a', 501)", "E'a\\tb'", "E'a\\u0085b'", "E'a\\u2028b'"].map((v): [string, string] => ['address', v]),
    // One over each length limit, otherwise well formed.
    ['contact_email', "repeat('a', 250) || '@b.co'"],
    ['contact_phone', "repeat('1', 41)"],
    ['website', "'https://a.b/' || repeat('a', 289)"],
  ];
  const config = (companyId: string, column: string, value: string): string => {
    const columns: Record<string, string> = { company_id: `'${companyId}'`, legal_name: "'Fine'", default_currency: "'GBP'", [column]: value };
    return `INSERT INTO tenant.configurations (${Object.keys(columns).join(', ')}) VALUES (${Object.values(columns).join(', ')})`;
  };

  it.each(configCases)('G1-05: configuration %s = %s is refused (23514)', async (column, value) => {
    const id = await freshCompany(h, { complete: false });
    allowed(await asOwner(h, config(id, 'legal_name', "'Fine'")), 'the valid row (control)');
    const outcome = await asOwner(h, config(id, column, value));
    refused(outcome, '23514', `${column} = ${value}`);
    expect(outcome.constraint).toBe(`configurations_${column}_check`);
  });

  it.each([
    ['legal_name', "repeat('a', 200)"],
    ['address', "repeat('a', 500)"],
    ['contact_email', "repeat('a', 249) || '@b.co'"],
    ['contact_phone', "repeat('1', 40)"],
    ['website', "'https://a.b/' || repeat('a', 288)"],
  ])('G1-05(control): configuration %s at its length limit is accepted', async (column, value) => {
    const id = await freshCompany(h, { complete: false });
    allowed(await asOwner(h, config(id, column, value)), `${column} = ${value}`);
  });

  // UPDATEs. BEFORE triggers (3.6) run before CHECKs, so an update reaches a CHECK only if the trigger lets it pass.
  // There is no such case, and so no test, for:
  //   companies_name_check, companies_status_check, companies_lifecycle_version_check: the trigger refuses first
  //     (a changed name, a status that is not one of the four transitions, a version other than +1);
  //   companies_terminated_at_check in the other direction (terminated_at set on a non-terminal state): the same;
  //   configurations_default_currency_check: the column is immutable;
  //   tenant.subscriptions: it has no CHECK.
  const planUpdates: Array<[string, string, string]> = [
    ['name', "''", 'plans_name_check'],
    ['code', "'Standard'", 'plans_code_check'],
    ['feature_flags', "'[]'", 'plans_feature_flags_check'],
    ['limits', "'[]'", 'plans_limits_check'],
  ];

  it.each(planUpdates)('G1-05: UPDATE plans SET %s = %s is refused (23514)', async (column, value, constraint) => {
    const set = (v: string): string => `UPDATE tenant.plans SET ${column} = ${v} WHERE code = 'standard'`;
    allowed(await asOwner(h, set(column)), 'the same update leaving the value as it is (control)');
    const outcome = await asOwner(h, set(value));
    refused(outcome, '23514', set(value));
    expect(outcome.constraint).toBe(constraint);
  });

  const configUpdates: Array<[string, string]> = [
    ['legal_name', "' padded '"],
    ['address', "''"],
    ['contact_email', "'a@b'"],
    ['contact_phone', "'07x'"],
    ['website', "'ftp://x'"],
  ];

  it.each(configUpdates)('G1-05: UPDATE configurations SET %s = %s on an active company is refused (23514)', async (column, value) => {
    const id = await freshCompany(h);
    const set = (v: string): string => `UPDATE tenant.configurations SET ${column} = ${v} WHERE company_id = '${id}'`;
    allowed(await asOwner(h, set(column === 'legal_name' ? "'Fine'" : 'NULL')), 'a legal update (control)');
    const outcome = await asOwner(h, set(value));
    refused(outcome, '23514', set(value));
    expect(outcome.constraint).toBe(`configurations_${column}_check`);
  });

  it('G1-05: UPDATE companies terminating a company without terminated_at is refused (23514)', async () => {
    const id = await freshCompany(h);
    const terminate = (terminatedAt: string): string =>
      `UPDATE tenant.companies SET status = 'terminated', lifecycle_version = lifecycle_version + 1, status_changed_at = clock_timestamp()${terminatedAt} WHERE company_id = '${id}'`;
    allowed(await asOwner(h, terminate(', terminated_at = clock_timestamp()')), 'the legal termination (control)');
    const outcome = await asOwner(h, terminate(''));
    refused(outcome, '23514', 'terminate without terminated_at');
    expect(outcome.constraint).toBe('companies_terminated_at_check');
  });

  it('G1-05: a second subscription for one company is 23505, a configuration for no company is 23503', async () => {
    const id = await freshCompany(h);
    const second = await asOwner(h, `INSERT INTO tenant.subscriptions (company_id, plan_id) SELECT $1::uuid, plan_id FROM tenant.plans WHERE code = 'standard'`, [id]);
    refused(second, '23505', 'a second subscription');
    expect(second.constraint).toBe('subscriptions_company_id_key');
    const orphan = await asOwner(h, config(randomUUID(), 'legal_name', "'Fine'"));
    refused(orphan, '23503', 'a configuration for no company');
    expect(orphan.constraint).toBe('configurations_company_id_fkey');
  });
});

// ---- G1-06 --------------------------------------------------------------------------------------------------

const KEY: Record<(typeof TABLES)[number], string> = { plans: 'plan_id', companies: 'company_id', subscriptions: 'company_id', configurations: 'company_id' };

describe('G1-06 grants', () => {
  it.each(TABLES)('G1-06: ledger_worker reads tenant.%s and cannot write it', async (table) => {
    await freshCompany(h);
    const read = table === 'configurations' ? 'SELECT company_id, legal_name, default_currency FROM tenant.configurations' : `SELECT * FROM tenant.${table}`;
    allowed(await asRole(h, 'ledger_worker', read), read);
    for (const sql of [
      `INSERT INTO tenant.${table} (${KEY[table]}) VALUES (gen_random_uuid())`,
      `UPDATE tenant.${table} SET ${KEY[table]} = ${KEY[table]}`,
      `DELETE FROM tenant.${table}`,
      `TRUNCATE tenant.${table}`,
    ]) {
      refused(await asRole(h, 'ledger_worker', sql), '42501', sql);
    }
  });

  it('G1-06: ledger_app may insert only the granted columns', async () => {
    const bare = await freshCompany(h, { complete: false });
    allowed(await asRole(h, 'ledger_app', `INSERT INTO tenant.companies (company_id, name, is_demo) VALUES (gen_random_uuid(), 'x', false)`), 'the granted company insert');
    allowed(await asRole(h, 'ledger_app', `INSERT INTO tenant.subscriptions (company_id, plan_id) SELECT $1::uuid, plan_id FROM tenant.plans WHERE code = 'standard'`, [bare]), 'the granted subscription insert');
    allowed(
      await asRole(h, 'ledger_app', `INSERT INTO tenant.configurations (company_id, legal_name, address, contact_email, contact_phone, website, default_currency) VALUES ($1, 'x', 'y', 'a@b.co', '07', 'https://a.b', 'GBP')`, [bare]),
      'the granted configuration insert',
    );
    for (const [column, value] of [['status', "'active'"], ['lifecycle_version', '1'], ['terminated_at', 'NULL'], ['created_at', 'now()']]) {
      const sql = `INSERT INTO tenant.companies (company_id, name, is_demo, ${column}) VALUES (gen_random_uuid(), 'x', false, ${value})`;
      refused(await asRole(h, 'ledger_app', sql), '42501', sql);
    }
  });

  it('G1-06: ledger_app cannot change the immutable columns, write a plan, delete or truncate', async () => {
    await freshCompany(h);
    const statements = [
      ...['company_id', 'name', 'is_demo', 'created_at'].map((c) => `UPDATE tenant.companies SET ${c} = ${c}`),
      `UPDATE tenant.configurations SET default_currency = default_currency`,
      `UPDATE tenant.subscriptions SET created_at = created_at`,
      `UPDATE tenant.subscriptions SET company_id = company_id`,
      `INSERT INTO tenant.plans (code, name) VALUES ('gate_plan_app', 'x')`,
      `UPDATE tenant.plans SET name = name`,
      ...TABLES.map((t) => `DELETE FROM tenant.${t}`),
      ...TABLES.map((t) => `TRUNCATE tenant.${t}`),
    ];
    for (const sql of statements) refused(await asRole(h, 'ledger_app', sql), '42501', sql);
  });

  // The triggers of 3.6 also raise 42501, so a refused statement alone does not prove a grant is absent. This does.
  it('G1-06: the column privileges of both roles are exactly the table of 3.5, and neither can DELETE or TRUNCATE', async () => {
    const all = (table: (typeof TABLES)[number]): string[] => Object.keys(COLUMNS[table]);
    const runtime: Record<(typeof TABLES)[number], string[]> = {
      plans: all('plans'), companies: all('companies'), subscriptions: all('subscriptions'),
      configurations: ['company_id', 'legal_name', 'default_currency'],
    };
    const CONFIG_TEXT = ['legal_name', 'address', 'contact_email', 'contact_phone', 'website'];
    const app: Record<'INSERT' | 'UPDATE', Partial<Record<(typeof TABLES)[number], string[]>>> = {
      INSERT: {
        companies: ['company_id', 'name', 'is_demo'],
        subscriptions: ['company_id', 'plan_id'],
        configurations: ['company_id', ...CONFIG_TEXT, 'default_currency'],
      },
      UPDATE: {
        companies: ['status', 'lifecycle_version', 'status_changed_at', 'terminated_at'],
        subscriptions: ['plan_id', 'updated_at'],
        configurations: [...CONFIG_TEXT, 'updated_by', 'updated_at'],
      },
    };
    const expected = TABLES.flatMap((t) => [
      ...runtime[t].map((c) => `ledger_worker SELECT ${t}.${c}`),
      ...all(t).map((c) => `ledger_app SELECT ${t}.${c}`),
      ...(['INSERT', 'UPDATE'] as const).flatMap((p) => (app[p][t] ?? []).map((c) => `ledger_app ${p} ${t}.${c}`)),
    ]);
    const held = await h.ownerQuery<{ grant: string }>(
      `SELECT r.role || ' ' || p.privilege || ' ' || c.table_name || '.' || c.column_name AS grant
       FROM information_schema.columns c,
            unnest(ARRAY['ledger_app', 'ledger_worker']) AS r(role),
            unnest(ARRAY['SELECT', 'INSERT', 'UPDATE']) AS p(privilege)
       WHERE c.table_schema = 'tenant'
         AND has_column_privilege(r.role, format('tenant.%I', c.table_name), c.column_name::text, p.privilege)`,
    );
    expect(held.rows.map((r) => r.grant).sort()).toEqual(expected.sort());
    const removal = await h.ownerQuery<{ grant: string }>(
      `SELECT r.role || ' ' || p.privilege || ' ' || t.name AS grant
       FROM unnest($1::text[]) AS t(name),
            unnest(ARRAY['ledger_app', 'ledger_worker']) AS r(role),
            unnest(ARRAY['DELETE', 'TRUNCATE']) AS p(privilege)
       WHERE has_table_privilege(r.role, 'tenant.' || t.name, p.privilege)`,
      [[...TABLES]],
    );
    expect(removal.rows).toEqual([]);
  });

  it('G1-06: ledger_worker reads legal_name and default_currency and no other configuration detail; ledger_app reads all', async () => {
    await freshCompany(h);
    for (const column of ['company_id', 'legal_name', 'default_currency']) {
      allowed(await asRole(h, 'ledger_worker', `SELECT ${column} FROM tenant.configurations`), `worker reads ${column}`);
    }
    for (const column of ['address', 'contact_email', 'contact_phone', 'website', 'updated_by', 'created_at', 'updated_at']) {
      refused(await asRole(h, 'ledger_worker', `SELECT ${column} FROM tenant.configurations`), '42501', `worker reads ${column}`);
    }
    for (const column of Object.keys(COLUMNS.configurations)) allowed(await asRole(h, 'ledger_app', `SELECT ${column} FROM tenant.configurations`), `app reads ${column}`);
    for (const table of ['plans', 'companies', 'subscriptions']) allowed(await asRole(h, 'ledger_app', `SELECT * FROM tenant.${table}`), `app reads ${table}`);
  });

  it('G1-06: PUBLIC holds nothing on the schema or its tables', async () => {
    const acl = await h.ownerQuery(
      `SELECT 'schema' AS object FROM pg_namespace n, aclexplode(COALESCE(n.nspacl, acldefault('n', n.nspowner))) a WHERE n.nspname = 'tenant' AND a.grantee = 0
       UNION ALL
       SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) a
       WHERE n.nspname = 'tenant' AND c.relkind = 'r' AND a.grantee = 0
       UNION ALL
       SELECT c.relname || '.' || t.attname FROM pg_attribute t JOIN pg_class c ON c.oid = t.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(t.attacl) a
       WHERE n.nspname = 'tenant' AND a.grantee = 0`,
    );
    expect(acl.rows).toEqual([]);
    const schema = await h.ownerQuery(`SELECT 1 FROM pg_namespace WHERE nspname = 'tenant'`);
    expect(schema.rows).toHaveLength(1);
  });

  it('G1-06: the permitted update succeeds only as a legal transition with lifecycle_version + 1', async () => {
    const id = await freshCompany(h);
    const set = (assignments: string) => asRole(h, 'ledger_app', `UPDATE tenant.companies SET ${assignments} WHERE company_id = $1`, [id]);
    allowed(await set("status = 'suspended', lifecycle_version = lifecycle_version + 1, status_changed_at = clock_timestamp()"), 'the legal transition');
    refused(await set("status = 'suspended'"), '42501', 'status alone');
    refused(await set('lifecycle_version = lifecycle_version + 1'), '42501', 'version alone');
    refused(await set('status_changed_at = clock_timestamp()'), '42501', 'timestamp alone');
  });
});

// ---- G1-07 --------------------------------------------------------------------------------------------------

type Status = 'active' | 'suspended' | 'terminated';
const LEGAL: Array<[Status, Status]> = [['active', 'suspended'], ['suspended', 'active'], ['active', 'terminated'], ['suspended', 'terminated']];

/** A transition as a correct use case writes it; `override` replaces or adds assignments. */
function transition(to: Status, override: Record<string, string> = {}): string {
  const assignments: Record<string, string> = {
    status: `'${to}'`,
    lifecycle_version: 'lifecycle_version + 1',
    status_changed_at: 'clock_timestamp()',
    ...(to === 'terminated' ? { terminated_at: 'clock_timestamp()' } : {}),
    ...override,
  };
  return `UPDATE tenant.companies SET ${Object.entries(assignments).map(([c, v]) => `${c} = ${v}`).join(', ')} WHERE company_id = $1`;
}

describe('G1-07 lifecycle and no-delete rules, against the owner', () => {
  it.each(LEGAL)('G1-07: %s -> %s succeeds with version + 1 and status_changed_at set', async (from, to) => {
    allowed(await asOwner(h, transition(to), [await freshCompany(h, { status: from })]), `${from} -> ${to}`);
  });

  it.each([['terminated', 'active'], ['terminated', 'suspended'], ['active', 'active'], ['suspended', 'suspended']] as Array<[Status, Status]>)(
    'G1-07: %s -> %s is refused',
    async (from, to) => {
      refused(await asOwner(h, transition(to), [await freshCompany(h, { status: from })]), '42501', `${from} -> ${to}`);
    },
  );

  // Each is the legal active -> suspended transition with one thing wrong, so only that thing can refuse it.
  it.each([
    ['lifecycle_version unchanged', { lifecycle_version: 'lifecycle_version' }],
    ['lifecycle_version + 2', { lifecycle_version: 'lifecycle_version + 2' }],
    ['lifecycle_version - 1', { lifecycle_version: 'lifecycle_version - 1' }],
    ['status_changed_at not set', { status_changed_at: 'status_changed_at' }],
    ['terminated_at set on a suspension', { terminated_at: 'clock_timestamp()' }],
    ['is_demo changed', { is_demo: 'NOT is_demo' }],
    ['name changed', { name: "name || 'x'" }],
    ['company_id changed', { company_id: 'gen_random_uuid()' }],
    ['created_at changed', { created_at: "created_at - interval '1 day'" }],
  ] as Array<[string, Record<string, string>]>)('G1-07: a transition with %s is refused', async (what, override) => {
    refused(await asOwner(h, transition('suspended', override), [await freshCompany(h)]), '42501', what);
  });

  it('G1-07: an update that leaves status unchanged is refused', async () => {
    const id = await freshCompany(h);
    refused(await asOwner(h, 'UPDATE tenant.companies SET status_changed_at = clock_timestamp() WHERE company_id = $1', [id]), '42501', 'no status change');
  });

  const updateConfig = 'UPDATE tenant.configurations SET address = $2, updated_at = clock_timestamp() WHERE company_id = $1';
  const updateSubscription = 'UPDATE tenant.subscriptions SET updated_at = clock_timestamp() WHERE company_id = $1';

  it('G1-07: subscriptions.created_at and configurations.default_currency cannot change', async () => {
    const id = await freshCompany(h);
    allowed(await asOwner(h, updateConfig, [id, 'x']), 'a permitted configuration update (control)');
    allowed(await asOwner(h, updateSubscription, [id]), 'a permitted subscription update (control)');
    refused(await asOwner(h, "UPDATE tenant.subscriptions SET created_at = created_at - interval '1 day' WHERE company_id = $1", [id]), '42501', 'subscriptions.created_at');
    refused(await asOwner(h, "UPDATE tenant.configurations SET default_currency = 'USD' WHERE company_id = $1", [id]), '42501', 'default_currency');
  });

  it('G1-07: the configuration freezes with the company, the subscription only on termination', async () => {
    const suspended = await freshCompany(h, { status: 'suspended' });
    const terminated = await freshCompany(h, { status: 'terminated' });
    refused(await asOwner(h, updateConfig, [suspended, 'x']), '42501', 'configuration of a suspended company');
    refused(await asOwner(h, updateConfig, [terminated, 'x']), '42501', 'configuration of a terminated company');
    refused(await asOwner(h, updateSubscription, [terminated]), '42501', 'subscription of a terminated company');
    allowed(await asOwner(h, updateSubscription, [suspended]), 'subscription of a suspended company (control)');
  });

  it('G1-07: no DELETE and no TRUNCATE removes a row', async () => {
    await freshCompany(h);
    const counts = async (): Promise<number[]> =>
      Promise.all(TABLES.map(async (t) => (await h.ownerQuery<{ n: number }>(`SELECT count(*)::int AS n FROM tenant.${t}`)).rows[0]!.n));
    const before = await counts();
    expect(Math.min(...before)).toBeGreaterThan(0); // a row-level DELETE trigger on an empty table would not fire
    for (const t of TABLES) refused(await asOwner(h, `DELETE FROM tenant.${t}`), '42501', `DELETE FROM ${t}`);
    for (const t of ['plans', 'companies']) {
      const outcome = await asOwner(h, `TRUNCATE tenant.${t}`);
      expect(outcome.ok, `TRUNCATE ${t} was allowed`).toBe(false);
      expect(['0A000', '42501']).toContain(outcome.code);
    }
    for (const sql of ['TRUNCATE tenant.plans CASCADE', 'TRUNCATE tenant.companies CASCADE', 'TRUNCATE tenant.subscriptions', 'TRUNCATE tenant.configurations']) {
      refused(await asOwner(h, sql), '42501', sql);
    }
    expect(await counts()).toEqual(before);
  });
});

// ---- G1-08, G1-09, G1-10 ------------------------------------------------------------------------------------

describe('G1-08 functions and migration lint', () => {
  it('G1-08: exactly the four functions, none SECURITY DEFINER, search_path set, no EXECUTE for PUBLIC, no settings changes', async () => {
    const result = await h.ownerQuery<{ name: string; definer: boolean; config: string[] | null; source: string; public_execute: boolean }>(
      `SELECT p.proname AS name, p.prosecdef AS definer, p.proconfig AS config, p.prosrc AS source,
              EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_execute
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'tenant'`,
    );
    expect(result.rows.map((r) => r.name).sort()).toEqual(FUNCTIONS);
    for (const f of result.rows) {
      expect(f.definer, `${f.name} is SECURITY DEFINER`).toBe(false);
      expect(f.config, `${f.name} search_path`).toEqual(['search_path=pg_catalog']);
      expect(f.public_execute, `${f.name}: PUBLIC may execute`).toBe(false);
      expect(f.source, f.name).not.toMatch(/set_config|app\.company_id/i);
      expect(f.source, `${f.name} has a SET statement`).not.toMatch(/(^|;|\bbegin\b|\bthen\b|\belse\b|\bloop\b)\s*set\s/i);
    }
  });

  it('G1-08: the lint passes on the Phase 1 migrations and no banned word appears, comments included', () => {
    const tags = phase1Tags();
    expect(tags.length, 'no tenant migration to check').toBeGreaterThanOrEqual(PHASE_1_NAMES.length);
    const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql'));
    for (const file of files) expect(lintMigrationSql(migrationText(file.replace(/\.sql$/, ''))), file).toEqual([]);
    for (const tag of tags) {
      expect(migrationText(tag), tag).not.toMatch(/session_replication_role|\bSUPERUSER\b|\bBYPASSRLS\b|DISABLE\s+TRIGGER|ALTER\s+(ROLE|USER)\s+ledger_/i);
    }
  });
});

describe('G1-09 the runtime-role guarantees survive Phase 1', () => {
  it.each(['app', 'worker'] as const)('G1-09: the %s pool passes the self-check after the tenant migrations and belongs only to ledger_runtime', async (name) => {
    expect((await h.ownerQuery(`SELECT 1 FROM pg_namespace WHERE nspname = 'tenant'`)).rows, 'the tenant migrations have not run').toHaveLength(1);
    const member = await h.pools[name].withClient((client) =>
      client.query<{ rolname: string }>(
        `SELECT r.rolname FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid WHERE m.member = (SELECT oid FROM pg_roles WHERE rolname = current_user)`,
      ),
    );
    expect(member.rows.map((r) => r.rolname)).toEqual(['ledger_runtime']);
  });

  it('G1-09: ledger_worker still cannot update the audit table or the outbox envelope', async () => {
    refused(await asRole(h, 'ledger_worker', "UPDATE audit.audit_entries SET entry_type = entry_type"), '42501', 'audit update');
    // every column of the outbox that is not about delivery is the envelope
    const DELIVERY = ['status', 'retry_count', 'locked_by', 'locked_at', 'delivered_at', 'dead_lettered_at', 'delivered_subscribers', 'last_error', 'next_attempt_at'];
    const envelope = (await h.ownerQuery<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'intelligence' AND table_name = 'event_outbox'`)).rows
      .map((r) => r.column_name)
      .filter((column) => !DELIVERY.includes(column));
    expect(envelope).toEqual(expect.arrayContaining(['event_id', 'event_type', 'company_id', 'payload', 'occurred_at', 'created_at']));
    for (const column of envelope) {
      refused(await asRole(h, 'ledger_worker', `UPDATE intelligence.event_outbox SET ${column} = ${column}`), '42501', `outbox ${column}`);
    }
    allowed(await asRole(h, 'ledger_worker', 'UPDATE intelligence.event_outbox SET status = status'), 'outbox status (control)');
  });
});

describe('G1-10 the seeded plan', () => {
  it('G1-10: standard exists, active, with empty flags and limits', async () => {
    const plan = await h.ownerQuery(`SELECT name, is_active, feature_flags, limits FROM tenant.plans WHERE code = 'standard'`);
    expect(plan.rows).toEqual([{ name: 'Standard', is_active: true, feature_flags: {}, limits: {} }]);
  });

  it('G1-10: ledger_app cannot insert, update or delete a plan', async () => {
    for (const sql of [
      `INSERT INTO tenant.plans (code, name) VALUES ('gate_plan_app', 'x')`,
      `UPDATE tenant.plans SET is_active = false WHERE code = 'standard'`,
      `DELETE FROM tenant.plans WHERE code = 'standard'`,
    ]) {
      refused(await asRole(h, 'ledger_app', sql), '42501', sql);
    }
  });
});
