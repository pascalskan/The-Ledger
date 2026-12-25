/**
 * G1-11, G1-12, G1-76: a row never exists for a company that does not exist.
 * Spec: docs/backend/phases/PHASE-1-tenant.md 9.4, 3.1.5, 3.7 (PA-04, job C).
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { rejectionOf } from '../../support/helpers.ts';
import { PROBE_AUDIT_TYPES, PROBE_EVENT_TYPES, PROBE_MODULES } from '../../support/probe-modules.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { asRole, codeOf } from '../../support/phase1/db-outcome.ts';
import { PLATFORM_INDEXES } from '../../support/phase1/pins.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

const PLATFORM_TABLES = ['audit.audit_entries', 'intelligence.event_outbox', 'intelligence.event_log'] as const;

/** Rows naming `companyId` across the three platform tables and the tenant tables. */
async function rowsFor(companyId: string): Promise<number> {
  const counts = await Promise.all(
    [...PLATFORM_TABLES, 'gate_test.probe_state', 'tenant.subscriptions', 'tenant.configurations'].map(async (t) => (await h.ownerQuery<{ n: number }>(`SELECT count(*)::int AS n FROM ${t} WHERE company_id = $1`, [companyId])).rows[0]!.n),
  );
  return counts.reduce((a, b) => a + b, 0);
}

describe('G1-11 PA-04 exactly (runs after job C)', () => {
  it.each(PLATFORM_TABLES)('G1-11: %s has one foreign key on company_id to tenant.companies, ON DELETE RESTRICT', async (table) => {
    const fks = await h.ownerQuery<{ def: string }>(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = to_regclass($1::text) AND contype = 'f'`,
      [table],
    );
    expect(fks.rows.map((r) => r.def)).toEqual(['FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT']);
  });

  it('G1-11: no index was added to the platform tables', async () => {
    // Fails on the missing keys as well, so it cannot pass before PA-04 is there to be judged.
    const keys = await h.ownerQuery(`SELECT 1 FROM pg_constraint WHERE contype = 'f' AND conrelid = ANY($1::regclass[])`, [[...PLATFORM_TABLES]]);
    expect(keys.rows).toHaveLength(3);
    const indexes = await h.ownerQuery<{ name: string }>(`SELECT schemaname || '.' || indexname AS name FROM pg_indexes WHERE schemaname IN ('audit', 'intelligence')`);
    expect(indexes.rows.map((r) => r.name).sort()).toEqual([...PLATFORM_INDEXES]);
  });
});

describe('G1-12 no row for an absent company', () => {
  const absentUnit = (companyId: string, work: Parameters<Harness['run']>[2]) =>
    h.run(PROBE_MODULES.alpha, h.userContext({ companyId }), async (uow) => {
      // A first write that must be rolled back with the refused one.
      await uow.tx.execute(sql`INSERT INTO gate_test.probe_state (id, company_id) VALUES (${randomUUID()}, ${companyId})`);
      return work(uow);
    });

  it('G1-12(a) (after job C): an audit entry and an event for an absent company are 23503 and the unit rolls back', async () => {
    const companyId = randomUUID();
    const before = await rowsFor(h.ids.companyA);
    const audit = await rejectionOf(
      absentUnit(companyId, (uow) => uow.audit.append({ entryType: PROBE_AUDIT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: randomUUID() })),
    );
    expect(codeOf(audit)).toBe('23503');
    const event = await rejectionOf(
      absentUnit(companyId, (uow) => uow.events.record({ eventType: PROBE_EVENT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: randomUUID(), payload: { n: 1 } })),
    );
    expect(codeOf(event)).toBe('23503');
    expect(await rowsFor(companyId)).toBe(0);
    expect(await rowsFor(h.ids.companyA)).toBe(before);
  });

  it('G1-12(b) (after job C): ledger_worker cannot write an event_log row for an absent company', async () => {
    const insert = `INSERT INTO intelligence.event_log (event_id, event_type, event_version, source_module, company_id, source_object_type, source_object_id, payload, occurred_at)
                    VALUES (gen_random_uuid(), 'GateProbeRecorded', '1.0', 'gate_alpha', $1, 'probe', gen_random_uuid(), '{}'::jsonb, now())`;
    const control = await asRole(h, 'ledger_worker', insert, [await freshCompany(h)]);
    expect(control, 'the same insert for a real company').toMatchObject({ ok: true });
    expect(await asRole(h, 'ledger_worker', insert, [randomUUID()])).toMatchObject({ ok: false, code: '23503' });
  });

  it('G1-12(c): a subscription and a configuration for an absent company are 23503 and the unit rolls back', async () => {
    const before = await rowsFor(h.ids.companyA);
    const companyId = randomUUID();
    const subscription = await rejectionOf(
      absentUnit(companyId, (uow) =>
        uow.tx.execute(sql`INSERT INTO tenant.subscriptions (company_id, plan_id) SELECT ${companyId}::uuid, plan_id FROM tenant.plans WHERE code = 'standard'`),
      ),
    );
    expect(codeOf(subscription)).toBe('23503');
    const configuration = await rejectionOf(
      absentUnit(companyId, (uow) => uow.tx.execute(sql`INSERT INTO tenant.configurations (company_id, legal_name, default_currency) VALUES (${companyId}, 'x', 'GBP')`)),
    );
    expect(codeOf(configuration)).toBe('23503');
    expect(await rowsFor(companyId)).toBe(0);
    expect(await rowsFor(h.ids.companyA)).toBe(before);
  });
});

// ---- G1-76 --------------------------------------------------------------------------------------------------

/** Tables with a `company_id` that no foreign key to `tenant.companies(company_id)`, ON DELETE RESTRICT, covers. */
const UNCOVERED = `
  SELECT n.nspname || '.' || c.relname AS name
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid AND c.relkind IN ('r', 'p')
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE a.attname = 'company_id' AND NOT a.attisdropped
    AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'gate_test')
    AND NOT (n.nspname = 'tenant' AND c.relname = 'companies')
    AND NOT EXISTS (
      SELECT 1 FROM pg_constraint k
      JOIN pg_class r ON r.oid = k.confrelid
      JOIN pg_namespace rn ON rn.oid = r.relnamespace
      JOIN pg_attribute ra ON ra.attrelid = r.oid AND ra.attnum = k.confkey[1]
      WHERE k.conrelid = c.oid AND k.contype = 'f' AND k.conkey = ARRAY[a.attnum] AND k.confdeltype = 'r'
        AND rn.nspname = 'tenant' AND r.relname = 'companies' AND ra.attname = 'company_id')
  ORDER BY 1`;

const uncovered = async (client: pg.PoolClient): Promise<string[]> => (await client.query<{ name: string }>(UNCOVERED)).rows.map((r) => r.name);

describe('G1-76 the company_id convention holds for every table (runs after job C)', () => {
  it('G1-76: every company_id column outside gate_test has the foreign key', async () => {
    const names = await h.pools.owner.withClient(uncovered);
    expect(names).toEqual([]);
    // Not vacuous: the tables the rule is about are there.
    const covered = await h.ownerQuery<{ n: number }>(
      `SELECT count(*)::int AS n FROM information_schema.columns WHERE column_name = 'company_id' AND table_schema IN ('audit', 'intelligence', 'tenant')`,
    );
    expect(covered.rows[0]!.n).toBeGreaterThanOrEqual(6);
  });

  it('G1-76(control): a table created without the key is reported', async () => {
    const names = await h.ownerTransaction(async (client) => {
      await client.query('CREATE SCHEMA gate_extra_schema');
      await client.query('CREATE TABLE gate_extra_schema.no_key (company_id uuid NOT NULL)');
      return uncovered(client);
    });
    expect(names).toContain('gate_extra_schema.no_key');
  });
});
