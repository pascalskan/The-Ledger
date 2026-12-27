/**
 * G2-03 (with the rows of 9.2 and 9.12 that need a database of their own).
 * Spec: docs/backend/phases/PHASE-2-identity.md 9.2, 5.10.
 *
 * This file drops and rebuilds the test database. `afterAll` restores the whole schema, also when a test fails; a
 * killed process cannot, and the next run's global setup rebuilds anyway.
 */
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { platformToken } from '../../support/keys.ts';
import { expectError, gateApp } from '../../support/phase2/http.ts';
import { journal, migrationsUpTo, rebuild, upgrade } from '../../support/phase2/migrations.ts';

let h: Harness;
let partial: string | undefined;

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  if (partial !== undefined) rmSync(partial, { recursive: true, force: true });
  try {
    await rebuild(h);
  } finally {
    await h?.close();
  }
}, 120_000);

const applied = async (): Promise<number> => (await h.ownerQuery<{ n: number }>('SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations')).rows[0]!.n;

/** Columns, constraints, indexes, triggers, functions and grants of the two module schemas, as one comparable list. */
async function shape(): Promise<string[]> {
  const found = await h.ownerQuery<{ line: string }>(`
    SELECT 'column ' || n.nspname || '.' || c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull AS line
      FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid AND c.relkind = 'r' JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('tenant', 'identity') AND a.attnum > 0 AND NOT a.attisdropped
    UNION ALL SELECT 'constraint ' || n.nspname || '.' || k.conname || ' ' || pg_get_constraintdef(k.oid)
      FROM pg_constraint k JOIN pg_namespace n ON n.oid = k.connamespace WHERE n.nspname IN ('tenant', 'identity')
    UNION ALL SELECT 'index ' || indexdef FROM pg_indexes WHERE schemaname IN ('tenant', 'identity')
    UNION ALL SELECT 'trigger ' || pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('tenant', 'identity') AND NOT t.tgisinternal
    UNION ALL SELECT 'schema grants ' || nspname || ' ' || coalesce((SELECT string_agg(x::text, ',' ORDER BY x::text) FROM unnest(nspacl) x), '')
      FROM pg_namespace WHERE nspname IN ('tenant', 'identity')
    UNION ALL SELECT 'table grants ' || n.nspname || '.' || c.relname || ' ' || coalesce((SELECT string_agg(x::text, ',' ORDER BY x::text) FROM unnest(c.relacl) x), '')
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('tenant', 'identity') AND c.relkind = 'r'
    UNION ALL SELECT 'column grants ' || n.nspname || '.' || c.relname || '.' || a.attname || ' ' || (SELECT string_agg(x::text, ',' ORDER BY x::text) FROM unnest(a.attacl) x)
      FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid AND c.relkind = 'r' JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('tenant', 'identity') AND a.attacl IS NOT NULL AND NOT a.attisdropped
    UNION ALL SELECT 'function ' || pg_get_functiondef(p.oid) || ' grants ' || coalesce((SELECT string_agg(x::text, ',' ORDER BY x::text) FROM unnest(p.proacl) x), '')
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('tenant', 'identity') AND p.prokind = 'f'`);
  return found.rows.map((r) => r.line).sort();
}

const rowsOfPhase1 = async (): Promise<string[]> =>
  (await h.ownerQuery<{ row: string }>(`
    SELECT 'company ' || t::text AS row FROM tenant.companies t
    UNION ALL SELECT 'subscription ' || t::text FROM tenant.subscriptions t
    UNION ALL SELECT 'configuration ' || t::text FROM tenant.configurations t
    ORDER BY 1`)).rows.map((r) => r.row);

/** The audit and outbox rows, whole. A later migration may add a column, so they are compared by those held before. */
const platformRows = async (): Promise<Array<Record<string, unknown>>> =>
  (await h.ownerQuery<{ row: Record<string, unknown> }>(`
    SELECT to_jsonb(t) AS row FROM audit.audit_entries t
    UNION ALL SELECT to_jsonb(t) FROM intelligence.event_outbox t
    ORDER BY 1`)).rows.map((r) => r.row);

describe('G2-03 migrations', () => {
  let fresh: string[];
  /** The two companies of the Phase 1 database, for G2-112. */
  const upgraded: string[] = [];

  // The run's global setup built this database from empty; no rebuild is needed to see it.
  it('G2-03: the migrations apply to an empty database', async () => {
    expect(await applied()).toBe(journal().length);
    fresh = await shape();
    for (const kind of ['column identity.users.', 'schema grants identity ', 'table grants identity.users ', 'column grants identity.', 'function CREATE']) {
      expect({ kind, present: fresh.some((line) => line.startsWith(kind)) }).toEqual({ kind, present: true });
    }
  });

  it('G2-03: the migrations apply to a Phase 1 database with two provisioned companies, and leave their rows unchanged', async () => {
    const entries = journal();
    // The migrator applies what is newer than the last one applied: a date out of order would be skipped on an upgrade only.
    expect(entries.map((e) => e.when)).toEqual(entries.map((e) => e.when).sort((a, b) => a - b));
    const phase1 = entries.findIndex((e) => e.tag.endsWith('identity_tables'));
    expect(phase1).toBeGreaterThan(0);

    partial = migrationsUpTo(phase1);
    await rebuild(h, partial);
    expect(await applied()).toBe(phase1);
    expect((await h.ownerQuery(`SELECT 1 FROM pg_namespace WHERE nspname = 'identity'`)).rows).toEqual([]);
    // As `provision` left them, written by SQL: a later build's script writes identity rows too.
    for (const name of ['Gate Upgrade One', 'Gate Upgrade Two']) {
      const id = randomUUID();
      upgraded.push(id);
      await h.ownerQuery('INSERT INTO tenant.companies (company_id, name) VALUES ($1, $2)', [id, name]);
      await h.ownerQuery(`INSERT INTO tenant.subscriptions (company_id, plan_id) SELECT $1::uuid, plan_id FROM tenant.plans WHERE code = 'standard'`, [id]);
      await h.ownerQuery(`INSERT INTO tenant.configurations (company_id, legal_name, default_currency) VALUES ($1, $2, 'GBP')`, [id, name]);
      await h.ownerQuery(
        `INSERT INTO audit.audit_entries (company_id, entry_type, actor_role, source_object_type, source_object_id, new_value)
         VALUES ($1, 'tenant_provisioned', 'system', 'Company', $1, '{"status": "active"}')`, [id]);
      await h.ownerQuery(
        `INSERT INTO intelligence.event_outbox (event_id, event_type, source_module, company_id, source_object_type, source_object_id, payload)
         VALUES ($2, 'TenantProvisioned', 'tenant', $1, 'Company', $1, '{"planCode": "standard"}')`, [id, randomUUID()]);
    }
    const before = await rowsOfPhase1();
    expect(before).toHaveLength(6);
    const written = await platformRows();
    expect(written).toHaveLength(4);

    await upgrade(h);
    expect(await applied()).toBe(entries.length);
    expect(await rowsOfPhase1()).toEqual(before);
    const kept = (await platformRows()).map((row, i) => Object.fromEntries(Object.keys(written[i] ?? {}).map((column) => [column, row[column]])));
    expect(kept).toEqual(written);
    expect(await shape()).toEqual(fresh);
  }, 120_000);

  // Runs on the database the row above left: upgraded, and `create-first-ceo` not run.
  it('G2-112: before create-first-ceo every authenticated route is 401, sign-in is refused and a reset is accepted', async () => {
    expect(upgraded).toHaveLength(2);
    const gate = await gateApp(h);
    const companyId = upgraded[0]!;
    const who = { userId: randomUUID(), companyId, role: 'ceo' as const, email: 'nobody.g2.112@gate.example.invalid' };
    const target = randomUUID();
    const auth = (path: string) => `/api/v1/auth${path}`;
    const routes: Array<['get' | 'post' | 'patch', string]> = [
      ['get', auth('/me/two-factor')], ['post', auth('/me/two-factor/replace')], ['post', auth('/me/two-factor/replace/confirm')],
      ['post', auth('/me/two-factor/recovery-codes')], ['get', auth('/me')], ['post', auth('/sessions/revoke-all')],
      ['get', auth('/users')], ['post', auth('/users')], ['get', auth(`/users/${target}`)], ['post', auth(`/users/${target}/role`)],
      ['post', auth(`/users/${target}/deactivate`)], ['get', auth(`/users/${target}/reactivation`)], ['post', auth(`/users/${target}/reactivate`)],
      ['post', auth(`/users/${target}/two-factor/reset`)], ['post', auth(`/users/${target}/sessions/revoke`)], ['post', auth(`/users/${target}/invitation`)],
      ['get', '/api/v1/tenant/configuration'], ['patch', '/api/v1/tenant/configuration'],
    ];
    const tokens: Array<[string, string | undefined]> = [
      ['no token', undefined],
      ['a token without sid', platformToken(who, { omit: ['sid'] })],
      ['a hand-made sid', platformToken(who, { set: { sid: randomUUID() } })],
    ];
    expect(JSON.parse(Buffer.from(tokens[1]![1]!.split('.')[1]!, 'base64url').toString())).not.toHaveProperty('sid');
    const problems: string[] = [];
    for (const [kind, token] of tokens) {
      for (const [method, path] of routes) {
        const call = request(gate.app)[method](path);
        if (token !== undefined) call.set('Authorization', `Bearer ${token}`);
        const res = await (method === 'get' ? call : call.send({ contactPhone: '0117 000 0000' }));
        if (res.status !== 401 || res.body?.error?.code !== 'UNAUTHENTICATED') problems.push(`${kind}: ${method} ${path} is ${res.status}`);
      }
    }
    expect(problems).toEqual([]);
    expectError(await gate.login(who.email), 'INVALID_CREDENTIALS');
    expect((await gate.post('/password-reset', { email: who.email })).status).toBe(202);
    expect((await h.ownerQuery('SELECT count(*)::int AS n FROM identity.users')).rows[0]).toEqual({ n: 0 });
  }, 60_000);
});
