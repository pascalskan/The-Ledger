/**
 * G1-74: a lifecycle command does not block child writes (spec 9.7). (a) holds a real suspend unit open and writes
 * child rows of the same company from another connection. The foreign keys that make a child insert take KEY SHARE on
 * the company come from job C (PA-04), so those cases are "after job C"; the control under FOR UPDATE shows that each
 * probe can detect waiting. `gate_test.probe_state` has no foreign key, so its insert proves nothing about the lock mode.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { ensureGatePlans } from '../../support/companies.ts';
import { bounded, Latch } from '../../support/latch.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { holdRowLock } from '../../support/phase1/race.ts';
import { openAdmin, operator } from '../../support/phase1/tenant-db.ts';

let h: Harness;
let session: Awaited<ReturnType<typeof openAdmin>>;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
  session = await openAdmin();
});

afterAll(async () => {
  await session?.close();
  await h?.close();
});

const PROBES = [
  [
    'audit entry (ledger_app), after job C',
    'ledger_app',
    `INSERT INTO audit.audit_entries (company_id, entry_type, actor_role, source_object_type, source_object_id)
     VALUES ($1, 'gate_child_write', 'system', 'Company', gen_random_uuid())`,
  ],
  [
    'outbox event (ledger_app), after job C',
    'ledger_app',
    `INSERT INTO intelligence.event_outbox (event_id, event_type, source_module, company_id, source_object_type, source_object_id, payload)
     VALUES (gen_random_uuid(), 'GateProbeRecorded', 'gate_alpha', $1, 'probe', gen_random_uuid(), '{}'::jsonb)`,
  ],
  [
    'event_log row (ledger_worker), after job C',
    'ledger_worker',
    `INSERT INTO intelligence.event_log (event_id, event_type, event_version, source_module, company_id, source_object_type, source_object_id, payload, occurred_at)
     VALUES (gen_random_uuid(), 'GateProbeRecorded', '1.0', 'gate_alpha', $1, 'probe', gen_random_uuid(), '{}'::jsonb, now())`,
  ],
  ['probe_state row (no foreign key)', 'ledger_app', `INSERT INTO gate_test.probe_state (id, company_id) VALUES (gen_random_uuid(), $1)`],
] as const;

/** One insert as `role` in its own transaction with a 2 s statement timeout, rolled back. */
async function insertWithTimeout(role: 'ledger_app' | 'ledger_worker', text: string, companyId: string): Promise<{ ok: boolean; code?: string }> {
  const pool = role === 'ledger_app' ? h.pools.app : h.pools.worker;
  return pool.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      await client.query('SET LOCAL statement_timeout = 2000');
      await client.query(text, [companyId]);
      return { ok: true };
    } catch (error) {
      return { ok: false, code: (error as { code?: string }).code };
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
    }
  });
}

describe('G1-74(a) child writes while a suspend unit is open', () => {
  it.each(PROBES)('G1-74(a): %s does not wait', async (_what, role, text) => {
    const id = await freshCompany(h);
    const latch = new Latch({ label: 'the open suspend unit' });
    const unit = session.runtime.runInTransactionAs('tenant', session.runtime.createContext(id, 'tenant-cli'), async (uow) => {
      await session.admin.suspendTenant(uow, { reason: 'gate lock mode', operator: operator('suspend') });
      await latch.wait();
    });
    unit.catch(() => undefined);
    try {
      await bounded(latch.reached, undefined, 'the suspend holding its lock');
      expect(await insertWithTimeout(role, text, id)).toEqual({ ok: true });
    } finally {
      latch.release();
    }
    await unit;
  });

  it.each(PROBES.slice(0, 3))('G1-74(a) control: under a plain FOR UPDATE, %s waits and times out', async (_what, role, text) => {
    const id = await freshCompany(h);
    const lock = await holdRowLock(h, 'SELECT 1 FROM tenant.companies WHERE company_id = $1 FOR UPDATE', [id]);
    try {
      expect(await insertWithTimeout(role, text, id)).toMatchObject({ ok: false, code: '57014' });
    } finally {
      await lock.release();
    }
  });
});
