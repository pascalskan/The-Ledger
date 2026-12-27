/**
 * G2-03 (with the rows of 9.2 and 9.12 that need a database of their own).
 * Spec: docs/backend/phases/PHASE-2-identity.md 9.2, 5.10.
 *
 * This file drops and rebuilds the test database. `afterAll` restores the whole schema, also when a test fails; a
 * killed process cannot, and the next run's global setup rebuilds anyway.
 */
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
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

describe('G2-03 migrations', () => {
  let fresh: string[];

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
      await h.ownerQuery('INSERT INTO tenant.companies (company_id, name) VALUES ($1, $2)', [id, name]);
      await h.ownerQuery(`INSERT INTO tenant.subscriptions (company_id, plan_id) SELECT $1::uuid, plan_id FROM tenant.plans WHERE code = 'standard'`, [id]);
      await h.ownerQuery(`INSERT INTO tenant.configurations (company_id, legal_name, default_currency) VALUES ($1, $2, 'GBP')`, [id, name]);
    }
    const before = await rowsOfPhase1();
    expect(before).toHaveLength(6);

    await upgrade(h);
    expect(await applied()).toBe(entries.length);
    expect(await rowsOfPhase1()).toEqual(before);
    expect(await shape()).toEqual(fresh);
  }, 120_000);
});

describe('G2-112 and G2-154', () => {
  it.todo('G2-112 (waits for I8, I9): after the upgrade and before create-first-ceo, the routes of 6.1 and UC-06 and UC-07 answer as 5.10 says');
  it.todo('G2-154 (waits for T3): with the second-company setting a second company is made; without it, COMPANY_EXISTS');
});
