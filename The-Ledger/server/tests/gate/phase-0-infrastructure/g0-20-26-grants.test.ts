/**
 * G0-20 to G0-26 and G0-45 - database roles, grants and triggers (gate item 5; audit immutability).
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md 9.7, 3.5, 9.12.
 *
 * Every test connects as the named role, runs the statement inside BEGIN ... ROLLBACK (so a statement that is
 * wrongly allowed is undone), and checks the outcome. Each refused statement is also cross-checked with
 * has_table_privilege / has_column_privilege, so a test cannot pass by accident (for example because the row it
 * targeted did not exist); each also has a control that an allowed statement of the same shape succeeds.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultAppRoot } from '../../support/boundary-scanner.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { gateIds } from '../../support/ids.ts';
import {
  attempt,
  privilege,
  seedAuditRow,
  seedEventLogRow,
  seedOutboxRow,
  type Attempt,
  type RuntimeRole,
} from '../../support/role-sql.ts';
import { AUDIT_INSERT_COLUMNS } from '../../support/unit-helpers.ts';

let h: Harness;
// Synthetic IDs for statement values; module-level, because the case tables are built while the suites are collected.
const ids = gateIds();

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

const ROLES: RuntimeRole[] = ['ledger_app', 'ledger_worker'];

/** One statement and what must happen. `check` is a privilege expression (`$1` = role) that must be false/true. */
interface Case {
  label: string;
  sql: string;
  values?: unknown[];
  outcome: 'refused' | 'ok';
  /** A refusal is 42501 unless said otherwise ("must be owner" is also 42501). */
  code?: string;
  check?: { expression: string; expected: boolean };
}

async function run(role: RuntimeRole, c: Case): Promise<void> {
  const result: Attempt = await attempt(h, role, c.sql, c.values ?? []);
  if (c.outcome === 'refused') {
    expect(result.ok, `${role}: "${c.label}" was allowed`).toBe(false);
    expect(result.code, `${role}: "${c.label}" -> ${result.message}`).toBe(c.code ?? '42501');
  } else {
    expect(result.ok, `${role}: "${c.label}" -> ${result.code} ${result.message}`).toBe(true);
  }
  if (c.check) {
    expect(await privilege(h, role, c.check.expression), `${role}: privilege cross-check for "${c.label}"`).toBe(c.check.expected);
  }
}

const AUDIT = 'audit.audit_entries';
const OUTBOX = 'intelligence.event_outbox';
const LOG = 'intelligence.event_log';
const tablePriv = (table: string, privilege: string): string => `has_table_privilege($1, '${table}', '${privilege}')`;
/** Table-level OR column-level: has_table_privilege alone ignores a column grant. */
const anyPriv = (table: string, privilege: string): string => `has_any_column_privilege($1, '${table}', '${privilege}')`;
const colPriv = (table: string, column: string, privilege: string): string => `has_column_privilege($1, '${table}', '${column}', '${privilege}')`;

/** The granted audit columns, with values, for an explicit-column INSERT that must succeed. */
const auditGrantedInsert = (): { sql: string; values: unknown[] } => ({
  sql: `INSERT INTO ${AUDIT} (company_id, entry_type, actor_id, actor_role, source_object_type, source_object_id)
        VALUES ($1, 'gate_test_probe', $2, 'pm', 'probe', $3)`,
  values: [ids.companyA, ids.userU1, randomUUID()],
});

function auditCases(role: RuntimeRole): Case[] {
  const ok = auditGrantedInsert();
  const base = `company_id, entry_type, actor_id, actor_role, source_object_type, source_object_id`;
  const baseValues = [ids.companyA, 'gate_test_probe', ids.userU1, 'pm', 'probe', randomUUID()];
  const insertWith = (extraColumn: string, extraValue: string, overriding = ''): Case['sql'] =>
    `INSERT INTO ${AUDIT} (${base}, ${extraColumn}) ${overriding} VALUES ($1, $2, $3, $4, $5, $6, ${extraValue})`;
  return [
    { label: 'UPDATE entry_type', sql: `UPDATE ${AUDIT} SET entry_type = 'x'`, outcome: 'refused', check: { expression: anyPriv(AUDIT, 'UPDATE'), expected: false } },
    { label: 'DELETE', sql: `DELETE FROM ${AUDIT}`, outcome: 'refused', check: { expression: tablePriv(AUDIT, 'DELETE'), expected: false } },
    { label: 'TRUNCATE', sql: `TRUNCATE ${AUDIT}`, outcome: 'refused', check: { expression: tablePriv(AUDIT, 'TRUNCATE'), expected: false } },
    { label: 'ALTER TABLE ... DISABLE TRIGGER ALL', sql: `ALTER TABLE ${AUDIT} DISABLE TRIGGER ALL`, outcome: 'refused', check: { expression: `pg_has_role($1, (SELECT relowner FROM pg_class WHERE oid = '${AUDIT}'::regclass), 'USAGE')`, expected: false } },
    { label: 'DROP TABLE', sql: `DROP TABLE ${AUDIT}`, outcome: 'refused', check: { expression: `pg_has_role($1, (SELECT relowner FROM pg_class WHERE oid = '${AUDIT}'::regclass), 'USAGE')`, expected: false } },
    { label: 'CREATE TABLE in schema audit', sql: `CREATE TABLE audit.gate_x (id int)`, outcome: 'refused', check: { expression: `has_schema_privilege($1, 'audit', 'CREATE')`, expected: false } },
    { label: 'SET session_replication_role = replica (would switch the triggers off, RP-04)', sql: `SET session_replication_role = replica`, outcome: 'refused', check: { expression: `has_parameter_privilege($1, 'session_replication_role', 'SET')`, expected: false } },
    // Column-level INSERT (R2-05): the database, not the writer, supplies these three.
    { label: 'INSERT naming audit_id', sql: insertWith('audit_id', '$7'), values: [...baseValues, randomUUID()], outcome: 'refused', check: { expression: colPriv(AUDIT, 'audit_id', 'INSERT'), expected: false } },
    { label: 'INSERT naming occurred_at', sql: insertWith('occurred_at', '$7'), values: [...baseValues, new Date().toISOString()], outcome: 'refused', check: { expression: colPriv(AUDIT, 'occurred_at', 'INSERT'), expected: false } },
    { label: 'INSERT naming sequence_no with OVERRIDING SYSTEM VALUE', sql: insertWith('sequence_no', '$7', 'OVERRIDING SYSTEM VALUE'), values: [...baseValues, 999_999], outcome: 'refused', check: { expression: colPriv(AUDIT, 'sequence_no', 'INSERT'), expected: false } },
    // Controls: the granted shapes work (the INSERT also proves no sequence grant is missing for sequence_no).
    { label: 'explicit-column INSERT of only the granted columns', sql: ok.sql, values: ok.values, outcome: 'ok', check: { expression: colPriv(AUDIT, 'entry_type', 'INSERT'), expected: true } },
    // The worker reads `audit_id` alone, for an append's RETURNING: audit entries hold prices and pay (Phase 5 11.3).
    role === 'ledger_worker'
      ? { label: 'SELECT audit_id', sql: `SELECT audit_id FROM ${AUDIT} LIMIT 1`, outcome: 'ok', check: { expression: colPriv(AUDIT, 'audit_id', 'SELECT'), expected: true } }
      : { label: 'SELECT', sql: `SELECT * FROM ${AUDIT} LIMIT 1`, outcome: 'ok', check: { expression: tablePriv(AUDIT, 'SELECT'), expected: true } },
  ];
}

describe('G0-20 and G0-21 audit.audit_entries is append-only for both runtime roles (R2-B1, R2-05, RP-04)', () => {
  beforeAll(async () => {
    await seedAuditRow(h); // a target row, so a refusal is about privilege and not about an empty table
  });

  for (const [id, role] of [['G0-20', 'ledger_app'], ['G0-21', 'ledger_worker']] as const) {
    describe(`${id} ${role}`, () => {
      for (const c of auditCases(role)) {
        it(`${id}: ${c.label} -> ${c.outcome}`, async () => {
          await run(role, c);
        });
      }
    });
  }

  it('G0-20/21: the granted INSERT columns are exactly the 3.5 list for both roles (so the controls are not vacuous)', async () => {
    for (const role of ROLES) {
      const granted = await h.ownerQuery<{ attname: string }>(
        `SELECT attname FROM pg_attribute WHERE attrelid = 'audit.audit_entries'::regclass AND attnum > 0 AND NOT attisdropped AND has_column_privilege($1, 'audit.audit_entries', attname, 'INSERT') ORDER BY attname`,
        [role],
      );
      expect(granted.rows.map((r) => r.attname), role).toEqual([...AUDIT_INSERT_COLUMNS].sort());
    }
  });
});

const OUTBOX_DELIVERY = ['status', 'retry_count', 'next_attempt_at', 'locked_at', 'locked_by', 'delivered_subscribers', 'last_error', 'delivered_at', 'dead_lettered_at'];
const OUTBOX_ENVELOPE = ['outbox_id', 'event_id', 'event_type', 'event_version', 'source_module', 'company_id', 'actor_id', 'source_object_type', 'source_object_id', 'job_id', 'payload', 'causation_event_id', 'causation_actor_id', 'occurred_at', 'created_at'];

/** An envelope-column INSERT into the outbox, with one extra column named. */
function outboxInsert(extra?: { column: string; value: unknown }): { sql: string; values: unknown[] } {
  const columns = ['event_id', 'event_type', 'source_module', 'company_id', 'source_object_type', 'source_object_id', 'payload'];
  const values: unknown[] = [randomUUID(), 'GateProbeRecorded', 'gate_alpha', ids.companyA, 'probe', randomUUID(), '{}'];
  const placeholders = values.map((_, i) => (columns[i] === 'payload' ? `$${i + 1}::jsonb` : `$${i + 1}`));
  if (extra) {
    columns.push(extra.column);
    values.push(extra.value);
    placeholders.push(`$${values.length}`);
  }
  return { sql: `INSERT INTO ${OUTBOX} (${columns.join(', ')}) VALUES (${placeholders.join(', ')})`, values };
}

describe('G0-22 ledger_app cannot change delivery state, or set it at insert', () => {
  beforeAll(async () => {
    await seedOutboxRow(h);
  });
  const cases: Case[] = [
    ...OUTBOX_DELIVERY.map((column): Case => ({ label: `UPDATE ${column}`, sql: `UPDATE ${OUTBOX} SET ${column} = ${column}`, outcome: 'refused', check: { expression: colPriv(OUTBOX, column, 'UPDATE'), expected: false } })),
    { label: "UPDATE status = 'delivered'", sql: `UPDATE ${OUTBOX} SET status = 'delivered'`, outcome: 'refused', check: { expression: anyPriv(OUTBOX, 'UPDATE'), expected: false } },
    { label: 'DELETE', sql: `DELETE FROM ${OUTBOX}`, outcome: 'refused', check: { expression: tablePriv(OUTBOX, 'DELETE'), expected: false } },
    { label: 'TRUNCATE', sql: `TRUNCATE ${OUTBOX}`, outcome: 'refused', check: { expression: tablePriv(OUTBOX, 'TRUNCATE'), expected: false } },
    ...[
      ['status', "'delivered'"],
      ['delivered_subscribers', "'{x}'::text[]"],
      ['next_attempt_at', "now() + interval '1 year'"],
      ['created_at', 'now()'],
      ['occurred_at', 'now()'],
    ].map(([column, value]): Case => {
      const base = outboxInsert();
      return {
        label: `INSERT naming ${column}`,
        sql: base.sql.replace(') VALUES (', `, ${column}) VALUES (`).replace(/\)$/, `, ${value})`),
        values: base.values,
        outcome: 'refused',
        check: { expression: colPriv(OUTBOX, column!, 'INSERT'), expected: false },
      };
    }),
    { label: 'explicit-column INSERT of the envelope columns', ...outboxInsert(), outcome: 'ok', check: { expression: colPriv(OUTBOX, 'payload', 'INSERT'), expected: true } },
    { label: 'SELECT', sql: `SELECT * FROM ${OUTBOX} LIMIT 1`, outcome: 'ok', check: { expression: tablePriv(OUTBOX, 'SELECT'), expected: true } },
  ];
  for (const c of cases) {
    it(`G0-22: ledger_app ${c.label} -> ${c.outcome}`, async () => {
      await run('ledger_app', c);
    });
  }
});

describe('G0-23 ledger_worker may change delivery state only', () => {
  let target: string;
  beforeAll(async () => {
    target = await seedOutboxRow(h);
  });
  for (const column of OUTBOX_DELIVERY) {
    it(`G0-23: UPDATE of the delivery column ${column} succeeds`, async () => {
      await run('ledger_worker', { label: `UPDATE ${column}`, sql: `UPDATE ${OUTBOX} SET ${column} = ${column} WHERE event_id = $1`, values: [target], outcome: 'ok', check: { expression: colPriv(OUTBOX, column, 'UPDATE'), expected: true } });
      const r = await attempt(h, 'ledger_worker', `UPDATE ${OUTBOX} SET ${column} = ${column} WHERE event_id = $1`, [target]);
      expect(r.rowCount, 'the update must have hit the seeded row').toBe(1);
    });
  }
  for (const column of OUTBOX_ENVELOPE) {
    it(`G0-23: UPDATE of the envelope column ${column} is refused`, async () => {
      await run('ledger_worker', { label: `UPDATE ${column}`, sql: `UPDATE ${OUTBOX} SET ${column} = ${column} WHERE event_id = $1`, values: [target], outcome: 'refused', check: { expression: colPriv(OUTBOX, column, 'UPDATE'), expected: false } });
    });
  }
  it('G0-23: DELETE and TRUNCATE are refused', async () => {
    await run('ledger_worker', { label: 'DELETE', sql: `DELETE FROM ${OUTBOX}`, outcome: 'refused', check: { expression: tablePriv(OUTBOX, 'DELETE'), expected: false } });
    await run('ledger_worker', { label: 'TRUNCATE', sql: `TRUNCATE ${OUTBOX}`, outcome: 'refused', check: { expression: tablePriv(OUTBOX, 'TRUNCATE'), expected: false } });
  });
});

const LOG_COPIED = ['event_id', 'event_type', 'event_version', 'source_module', 'company_id', 'actor_id', 'source_object_type', 'source_object_id', 'job_id', 'payload', 'causation_event_id', 'causation_actor_id', 'occurred_at'];

function logInsert(eventId: string, extra?: { column: string; value: string }): { sql: string; values: unknown[] } {
  const columns = ['event_id', 'event_type', 'event_version', 'source_module', 'company_id', 'source_object_type', 'source_object_id', 'payload', 'occurred_at'];
  const values: unknown[] = [eventId, 'GateProbeRecorded', '1.0', 'gate_alpha', ids.companyA, 'probe', randomUUID(), '{}', new Date().toISOString()];
  const placeholders = values.map((_, i) => (columns[i] === 'payload' ? `$${i + 1}::jsonb` : `$${i + 1}`));
  const extraSql = extra ? { columns: `, ${extra.column}`, values: `, ${extra.value}` } : { columns: '', values: '' };
  return { sql: `INSERT INTO ${LOG} (${columns.join(', ')}${extraSql.columns}) VALUES (${placeholders.join(', ')}${extraSql.values})`, values };
}

describe('G0-24 intelligence.event_log is written only by the worker, and never changed', () => {
  let existing: string;
  beforeAll(async () => {
    existing = await seedEventLogRow(h);
  });

  it('G0-24: ledger_app can only SELECT', async () => {
    await run('ledger_app', { label: 'INSERT', ...logInsert(randomUUID()), outcome: 'refused', check: { expression: anyPriv(LOG, 'INSERT'), expected: false } });
    await run('ledger_app', { label: 'UPDATE', sql: `UPDATE ${LOG} SET event_type = event_type`, outcome: 'refused', check: { expression: anyPriv(LOG, 'UPDATE'), expected: false } });
    await run('ledger_app', { label: 'DELETE', sql: `DELETE FROM ${LOG}`, outcome: 'refused', check: { expression: tablePriv(LOG, 'DELETE'), expected: false } });
    await run('ledger_app', { label: 'SELECT', sql: `SELECT * FROM ${LOG} LIMIT 1`, outcome: 'ok', check: { expression: tablePriv(LOG, 'SELECT'), expected: true } });
  });

  it('G0-24: ledger_worker can insert the copied columns (and those are exactly the granted ones)', async () => {
    await run('ledger_worker', { label: 'INSERT of the copied columns', ...logInsert(randomUUID()), outcome: 'ok', check: { expression: colPriv(LOG, 'payload', 'INSERT'), expected: true } });
    const granted = await h.ownerQuery<{ attname: string }>(
      `SELECT attname FROM pg_attribute WHERE attrelid = '${LOG}'::regclass AND attnum > 0 AND NOT attisdropped AND has_column_privilege('ledger_worker', '${LOG}', attname, 'INSERT') ORDER BY attname`,
    );
    expect(granted.rows.map((r) => r.attname)).toEqual([...LOG_COPIED].sort());
  });

  it('G0-24: ledger_worker INSERT ... ON CONFLICT (event_id) DO NOTHING of a duplicate is silently skipped', async () => {
    const dup = logInsert(existing);
    const r = await attempt(h, 'ledger_worker', `${dup.sql} ON CONFLICT (event_id) DO NOTHING`, dup.values);
    expect(r).toMatchObject({ ok: true, rowCount: 0 });
    // Control: without ON CONFLICT the same duplicate is a unique violation, so the skip above is real.
    const plain = await attempt(h, 'ledger_worker', dup.sql, dup.values);
    expect(plain).toMatchObject({ ok: false, code: '23505' });
  });

  for (const [column, value] of [['event_log_id', 'gen_random_uuid()'], ['logged_at', 'now()']] as const) {
    it(`G0-24: ledger_worker INSERT naming ${column} is refused`, async () => {
      await run('ledger_worker', { label: `INSERT naming ${column}`, ...logInsert(randomUUID(), { column, value }), outcome: 'refused', check: { expression: colPriv(LOG, column, 'INSERT'), expected: false } });
    });
  }

  it('G0-24: ledger_worker UPDATE, DELETE and TRUNCATE are refused', async () => {
    await run('ledger_worker', { label: 'UPDATE', sql: `UPDATE ${LOG} SET event_type = event_type`, outcome: 'refused', check: { expression: anyPriv(LOG, 'UPDATE'), expected: false } });
    await run('ledger_worker', { label: 'DELETE', sql: `DELETE FROM ${LOG}`, outcome: 'refused', check: { expression: tablePriv(LOG, 'DELETE'), expected: false } });
    await run('ledger_worker', { label: 'TRUNCATE', sql: `TRUNCATE ${LOG}`, outcome: 'refused', check: { expression: tablePriv(LOG, 'TRUNCATE'), expected: false } });
  });
});

describe('G0-25 role attributes, memberships and PUBLIC defaults (3.5; R2-B1, R2-11, R3-17)', () => {
  const roles = ['ledger_runtime', 'ledger_app', 'ledger_worker'];

  it('G0-25: ledger_runtime is NOLOGIN; none of the three is superuser, CREATEDB, CREATEROLE, REPLICATION or BYPASSRLS', async () => {
    const r = await h.ownerQuery(`SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls FROM pg_roles WHERE rolname = ANY($1) ORDER BY rolname`, [roles]);
    expect(r.rows).toEqual([
      { rolname: 'ledger_app', rolcanlogin: true, rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false },
      { rolname: 'ledger_runtime', rolcanlogin: false, rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false },
      { rolname: 'ledger_worker', rolcanlogin: true, rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false },
    ]);
  });

  it('G0-25: ledger_app and ledger_worker are each a member of ledger_runtime only, and not of each other', async () => {
    const memberships = await h.ownerQuery<{ member: string; roles: string[] }>(
      `SELECT m.rolname AS member, array_agg(g.rolname::text ORDER BY g.rolname)::text[] AS roles
         FROM pg_auth_members a JOIN pg_roles m ON m.oid = a.member JOIN pg_roles g ON g.oid = a.roleid
        WHERE m.rolname = ANY($1) GROUP BY m.rolname ORDER BY m.rolname`,
      [roles],
    );
    expect(memberships.rows).toEqual([
      { member: 'ledger_app', roles: ['ledger_runtime'] },
      { member: 'ledger_worker', roles: ['ledger_runtime'] },
    ]);
    expect(await privilege(h, 'ledger_app', `pg_has_role($1, 'ledger_worker', 'MEMBER')`)).toBe(false);
    expect(await privilege(h, 'ledger_worker', `pg_has_role($1, 'ledger_app', 'MEMBER')`)).toBe(false);
  });

  it('G0-25: no runtime role owns an object in audit, intelligence or drizzle, or has USAGE on drizzle or CREATE on audit, intelligence, public', async () => {
    const owned = await h.ownerQuery(
      `SELECT n.nspname, c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_roles r ON r.oid = c.relowner WHERE n.nspname IN ('audit','intelligence','drizzle') AND r.rolname = ANY($1)
       UNION ALL SELECT n.nspname, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_roles r ON r.oid = p.proowner WHERE n.nspname IN ('audit','intelligence','drizzle') AND r.rolname = ANY($1)
       UNION ALL SELECT n.nspname, n.nspname FROM pg_namespace n JOIN pg_roles r ON r.oid = n.nspowner WHERE n.nspname IN ('audit','intelligence','drizzle') AND r.rolname = ANY($1)`,
      [roles],
    );
    expect(owned.rows).toEqual([]);
    // Control: the owner does own them (so the empty list means something).
    const ownerOwns = await h.ownerQuery(`SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'audit' AND c.relname = 'audit_entries' AND pg_get_userbyid(c.relowner) = current_user`);
    expect(ownerOwns.rowCount).toBe(1);
    for (const role of roles) {
      expect(await privilege(h, role, `has_schema_privilege($1, 'drizzle', 'USAGE')`), `${role} USAGE on drizzle`).toBe(false);
      for (const schema of ['audit', 'intelligence', 'public']) {
        expect(await privilege(h, role, `has_schema_privilege($1, '${schema}', 'CREATE')`), `${role} CREATE on ${schema}`).toBe(false);
      }
    }
    // Control: the group role does have USAGE on audit (so the false results above are not a blanket).
    expect(await privilege(h, 'ledger_runtime', `has_schema_privilege($1, 'audit', 'USAGE')`)).toBe(true);
  });

  it('G0-25: neither login role has TEMPORARY on the database or EXECUTE on audit.refuse_change()', async () => {
    for (const role of ROLES) {
      expect(await privilege(h, role, `has_database_privilege($1, current_database(), 'TEMPORARY')`), `${role} TEMPORARY`).toBe(false);
      expect(await privilege(h, role, `has_function_privilege($1, 'audit.refuse_change()', 'EXECUTE')`), `${role} EXECUTE`).toBe(false);
      expect(await privilege(h, role, `has_database_privilege($1, current_database(), 'CONNECT')`), `${role} CONNECT (control)`).toBe(true);
    }
  });

  it('G0-25: PUBLIC holds nothing on the three tables, no CONNECT or TEMPORARY on the database, no CREATE on public', async () => {
    const tableAcl = await h.ownerQuery(
      `SELECT c.relname, a.privilege_type FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
        WHERE n.nspname IN ('audit','intelligence') AND c.relkind = 'r' AND a.grantee = 0`,
    );
    expect(tableAcl.rows).toEqual([]);
    const columnAcl = await h.ownerQuery(
      `SELECT c.relname, t.attname FROM pg_attribute t JOIN pg_class c ON c.oid = t.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(t.attacl) a
        WHERE n.nspname IN ('audit','intelligence') AND t.attacl IS NOT NULL AND a.grantee = 0`,
    );
    expect(columnAcl.rows).toEqual([]);
    const databaseAcl = await h.ownerQuery(
      `SELECT a.privilege_type FROM pg_database d, aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a WHERE d.datname = current_database() AND a.grantee = 0`,
    );
    expect(databaseAcl.rows.map((r) => r.privilege_type)).not.toContain('CONNECT');
    expect(databaseAcl.rows.map((r) => r.privilege_type)).not.toContain('TEMPORARY');
    const publicSchema = await h.ownerQuery(
      `SELECT a.privilege_type FROM pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a WHERE n.nspname = 'public' AND a.grantee = 0`,
    );
    expect(publicSchema.rows.map((r) => r.privilege_type)).not.toContain('CREATE');
  });

  it('G0-25: the worker\'s INSERT into gate_test.api_only is refused - an API-only grant never reaches the worker', async () => {
    // Table-level refusal, not a schema-level one: the worker can reach the schema.
    expect(await privilege(h, 'ledger_worker', `has_schema_privilege($1, 'gate_test', 'USAGE')`)).toBe(true);
    expect(await privilege(h, 'ledger_worker', `has_table_privilege($1, 'gate_test.api_only', 'INSERT')`)).toBe(false);
    const worker = await attempt(h, 'ledger_worker', 'INSERT INTO gate_test.api_only (id) VALUES ($1)', [randomUUID()]);
    expect(worker).toMatchObject({ ok: false, code: '42501' });
    // Control: the API role holds it.
    expect(await attempt(h, 'ledger_app', 'INSERT INTO gate_test.api_only (id) VALUES ($1)', [randomUUID()])).toMatchObject({ ok: true });
  });

  it('G0-25: a function the owner creates in gate_test is not executable by PUBLIC (the default-privilege revoke, R3-17)', async () => {
    const name = `gate_test.gate_probe_fn_${randomUUID().slice(0, 8).replace(/-/g, '')}`;
    await h.ownerQuery(`CREATE FUNCTION ${name}() RETURNS int LANGUAGE sql AS 'SELECT 1'`);
    try {
      const acl = await h.ownerQuery(
        `SELECT a.privilege_type FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE p.oid = '${name}()'::regprocedure AND a.grantee = 0`,
      );
      expect(acl.rows, 'PUBLIC can execute a new function').toEqual([]);
      for (const role of ROLES) expect(await privilege(h, role, `has_function_privilege($1, '${name}()', 'EXECUTE')`), role).toBe(false);
    } finally {
      await h.ownerQuery(`DROP FUNCTION IF EXISTS ${name}()`);
    }
  });
});

describe('G0-26 database constraints hold against direct SQL', () => {
  const auditBase = (over: Partial<Record<string, unknown>> = {}): { sql: string; values: unknown[] } => {
    const row = { company_id: ids.companyA, entry_type: 'gate_test_probe', actor_id: ids.userU1, actor_role: 'pm', source_object_type: 'probe', source_object_id: randomUUID(), ...over };
    const columns = Object.keys(row);
    return { sql: `INSERT INTO ${AUDIT} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`, values: Object.values(row) };
  };
  const refusedByCheck = async (sql: string, values: unknown[]): Promise<void> => {
    const r = await attempt(h, 'ledger_app', sql, values);
    expect(r, `${sql} ${JSON.stringify(values)}`).toMatchObject({ ok: false, code: '23514' });
  };

  it("G0-26: actor_role 'system' with a non-null actor_id", async () => {
    const q = auditBase({ actor_role: 'system' });
    await refusedByCheck(q.sql, q.values);
  });
  it("G0-26: actor_role 'ceo' with a null actor_id", async () => {
    const q = auditBase({ actor_role: 'ceo', actor_id: null });
    await refusedByCheck(q.sql, q.values);
  });
  it("G0-26: an entry_type of 'X'", async () => {
    const q = auditBase({ entry_type: 'X' });
    await refusedByCheck(q.sql, q.values);
  });
  it('G0-26: a destination type but no ID', async () => {
    const q = auditBase({ destination_object_type: 'probe' });
    await refusedByCheck(q.sql, q.values);
  });
  it('G0-26: an outbox row with an array payload', async () => {
    const q = outboxInsert();
    await refusedByCheck(q.sql, q.values.map((v) => (v === '{}' ? '[]' : v)));
  });
  it("G0-26: an outbox row with status 'done', inserted by the owner (ledger_app cannot name status)", async () => {
    const q = outboxInsert({ column: 'status', value: 'done' });
    await h.ownerTransaction(async (client) => {
      await expect(client.query(q.sql, q.values)).rejects.toMatchObject({ code: '23514' });
    });
  });
  it('G0-26(control): the same statements with valid values succeed', async () => {
    const a = auditBase();
    expect(await attempt(h, 'ledger_app', a.sql, a.values)).toMatchObject({ ok: true });
    const o = outboxInsert();
    expect(await attempt(h, 'ledger_app', o.sql, o.values)).toMatchObject({ ok: true });
  });
});

describe('G0-45 owner DML on the append-only tables is refused too (R2-09)', () => {
  const tables = [AUDIT, LOG];

  for (const table of tables) {
    for (const [verb, statement] of [['UPDATE', `UPDATE ${table} SET ${table === AUDIT ? 'entry_type' : 'event_type'} = ${table === AUDIT ? "'x_changed'" : "'XChanged'"}`], ['DELETE', `DELETE FROM ${table}`], ['TRUNCATE', `TRUNCATE ${table}`]] as const) {
      it(`G0-45: the owner's ${verb} on ${table} fails with the trigger's insufficient_privilege and the rows are unchanged`, async () => {
        if (table === AUDIT) await seedAuditRow(h);
        else await seedEventLogRow(h);
        const before = await h.ownerQuery<{ n: string; digest: string }>(`SELECT count(*)::text AS n, md5(string_agg(t::text, '' ORDER BY t::text)) AS digest FROM ${table} t`);
        expect(Number(before.rows[0]!.n)).toBeGreaterThan(0);
        // BEGIN, the statement and ROLLBACK on ONE owner connection: if a trigger were missing, the statement
        // would be undone, not committed.
        let error: { code?: string; message?: string } | undefined;
        await h.ownerTransaction(async (client) => {
          try {
            await client.query(statement);
          } catch (e) {
            error = e as { code?: string; message?: string };
          }
        });
        expect(error?.code, 'the owner changed history').toBe('42501');
        expect(error?.message).toMatch(/append-only table/);
        const after = await h.ownerQuery<{ n: string; digest: string }>(`SELECT count(*)::text AS n, md5(string_agg(t::text, '' ORDER BY t::text)) AS digest FROM ${table} t`);
        expect(after.rows[0]).toEqual(before.rows[0]);
      });
    }
  }

  it('G0-45: all four immutability triggers exist and are enabled', async () => {
    const r = await h.ownerQuery<{ tgname: string; tgrelid: string; tgenabled: string }>(
      `SELECT t.tgname, t.tgrelid::regclass::text AS tgrelid, t.tgenabled::text AS tgenabled FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgrelid IN ('${AUDIT}'::regclass, '${LOG}'::regclass) ORDER BY t.tgname`,
    );
    expect(r.rows).toEqual([
      { tgname: 'audit_entries_no_truncate', tgrelid: AUDIT, tgenabled: 'O' },
      { tgname: 'audit_entries_no_update_delete', tgrelid: AUDIT, tgenabled: 'O' },
      { tgname: 'event_log_no_truncate', tgrelid: LOG, tgenabled: 'O' },
      { tgname: 'event_log_no_update_delete', tgrelid: LOG, tgenabled: 'O' },
    ]);
  });

  it('G0-45: the triggers do not block DROP SCHEMA ... CASCADE, the way the rebuild removes history', async () => {
    // The run began with a rebuild (global setup) of the real schemas; here the same refusing trigger function
    // guards a scratch table, which is then dropped with its schema, as the rebuild drops audit and intelligence.
    const schema = `gate_scratch_${randomUUID().slice(0, 8).replace(/-/g, '')}`;
    await h.ownerQuery(`CREATE SCHEMA ${schema}`);
    try {
      await h.ownerQuery(`CREATE TABLE ${schema}.t (id int)`);
      await h.ownerQuery(`CREATE TRIGGER t_no_change BEFORE UPDATE OR DELETE ON ${schema}.t FOR EACH ROW EXECUTE FUNCTION audit.refuse_change()`);
      await h.ownerQuery(`CREATE TRIGGER t_no_truncate BEFORE TRUNCATE ON ${schema}.t FOR EACH STATEMENT EXECUTE FUNCTION audit.refuse_change()`);
      await h.ownerQuery(`INSERT INTO ${schema}.t VALUES (1)`);
      await expect(h.ownerQuery(`DELETE FROM ${schema}.t`)).rejects.toMatchObject({ code: '42501' }); // the triggers are live
    } finally {
      await h.ownerQuery(`DROP SCHEMA ${schema} CASCADE`); // must not be blocked
    }
    const gone = await h.ownerQuery(`SELECT 1 FROM pg_namespace WHERE nspname = $1`, [schema]);
    expect(gone.rowCount).toBe(0);
    // And the real schemas were built by migrations after such a drop: the three migrations are recorded.
    // Every migration file in migrations/ is recorded (the number is the folder's, not a constant here).
    const files = readdirSync(join(defaultAppRoot(), 'migrations')).filter((f) => f.endsWith('.sql'));
    expect(files.length).toBeGreaterThanOrEqual(3);
    const applied = await h.ownerQuery(`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`);
    expect(applied.rows[0]).toEqual({ n: files.length });
  });
});
