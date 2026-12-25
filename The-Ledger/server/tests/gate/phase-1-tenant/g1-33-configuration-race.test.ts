/**
 * G1-33: no configuration write commits after a committed suspension (spec 9.7; INV-7, INV-8). The cache is warm, so
 * the middleware lets the PATCH through and only the use case's locked re-check can refuse it; the faulty port's call
 * count shows that. Real row locks order the two; no sleeps.
 */
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { companyTokens, ensureGatePlans } from '../../support/companies.ts';
import { bounded } from '../../support/latch.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { createFaultyPort, type FaultyPort } from '../../support/phase1/faulty-port.ts';
import { holdRowLock, seededRuns, waitForLockWaiters, type HeldLock } from '../../support/phase1/race.ts';
import { CONFIGURATION, expectClosed, get, startPatch, tenantApp } from '../../support/phase1/tenant-app.ts';
import { companyState } from '../../support/phase1/tenant-db.ts';
import { lifecycleArgs, runTenant } from '../../support/phase1/tenant-script.ts';

let h: Harness;
let app: Express;
let port: FaultyPort;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
  port = createFaultyPort();
  app = await tenantApp(h, 5_000, { modules: port.wrap([...h.kit.modules, tenantModule]) });
});

afterAll(async () => {
  await h?.close();
});

// Stops a PATCH at its audit insert, when it holds every row lock it will take, in whichever order it takes them. A
// lifecycle command waits for the company row before it reaches the audit table.
const AUDIT_TABLE = 'LOCK TABLE audit.audit_entries IN SHARE MODE';
const COMPANY_ROW = 'SELECT 1 FROM tenant.companies WHERE company_id = $1 FOR NO KEY UPDATE';

async function warmed() {
  const id = await freshCompany(h);
  const token = companyTokens(id).ceo();
  expect((await get(app, CONFIGURATION, token)).status).toBe(200);
  return { id, token, asked: port.calls };
}

const patch = (token: string) => startPatch(app, token, { legalName: 'Raced Ltd' });
const suspend = (id: string) => runTenant(lifecycleArgs('suspend', id));

/** The invariant: no configuration update is audited after the suspension. */
async function noUpdateAfterSuspension(id: string): Promise<string[]> {
  const types: string[] = (await companyState(h, id)).audit.map((a) => a.entry_type);
  expect(types).toContain('tenant_suspended');
  expect(types.slice(types.indexOf('tenant_suspended') + 1)).not.toContain('tenant_configuration_updated');
  return types;
}

describe('G1-33 a configuration update against a suspension', () => {
  it('G1-33 order 1: the PATCH holds the company share lock first: it commits, then the suspension', async () => {
    const { id, token, asked } = await warmed();
    const lock = await holdRowLock(h, AUDIT_TABLE);
    let update: ReturnType<typeof patch>;
    let command: ReturnType<typeof suspend>;
    const began = performance.now();
    let released = 0;
    try {
      update = patch(token);
      await waitForLockWaiters(h, 1);
      command = suspend(id);
      await waitForLockWaiters(h, 2);
    } finally {
      released = performance.now();
      await lock.release();
    }
    expect(released - began).toBeLessThan(4_000);
    const [res, r] = await bounded(Promise.all([update, command]), 20_000, 'both');
    expect([res.status, r.code]).toEqual([200, 0]);
    expect(port.calls).toBe(asked); // the middleware used its cached answer
    expect(await noUpdateAfterSuspension(id)).toEqual(['tenant_configuration_updated', 'tenant_suspended']);
    expect((await companyState(h, id)).configuration!.legal_name).toBe('Raced Ltd');
  });

  it('G1-33 order 2: the suspension is queued first: the use case refuses the PATCH, with no change', async () => {
    const { id, token, asked } = await warmed();
    const before = await companyState(h, id);
    const lock = await holdRowLock(h, COMPANY_ROW, [id]);
    let update: ReturnType<typeof patch>;
    let command: ReturnType<typeof suspend>;
    try {
      command = suspend(id);
      await waitForLockWaiters(h, 1);
      update = patch(token);
      await waitForLockWaiters(h, 2);
    } finally {
      await lock.release();
    }
    const [res, r] = await bounded(Promise.all([update, command]), 20_000, 'both');
    expect(r.code).toBe(0);
    expectClosed(res, 'TENANT_SUSPENDED');
    expect(port.calls).toBe(asked); // so the refusal is the use case's own, not the middleware's
    expect(await noUpdateAfterSuspension(id)).toEqual(['tenant_suspended']);
    expect((await companyState(h, id)).configuration).toEqual(before.configuration);
  });

  it('G1-33: twenty seeded interleavings', async () => {
    await seededRuns('G1-33', 20, async (prng) => {
      const { id, token, asked } = await warmed();
      const before = (await companyState(h, id)).configuration;
      const scene = prng.pick(['patch holds its locks', 'company: patch first', 'company: suspend first', 'free'] as const);
      let lock: HeldLock | undefined;
      let update: ReturnType<typeof patch>;
      let command: ReturnType<typeof suspend>;
      try {
        if (scene === 'free') {
          if (prng.int(0, 1) === 0) {
            update = patch(token);
            command = suspend(id);
          } else {
            command = suspend(id);
            update = patch(token);
          }
        } else {
          lock = scene === 'patch holds its locks' ? await holdRowLock(h, AUDIT_TABLE) : await holdRowLock(h, COMPANY_ROW, [id]);
          if (scene === 'company: suspend first') {
            command = suspend(id);
            await waitForLockWaiters(h, 1);
            update = patch(token);
          } else {
            update = patch(token);
            await waitForLockWaiters(h, 1);
            command = suspend(id);
          }
          await waitForLockWaiters(h, 2);
        }
      } finally {
        await lock?.release();
      }
      const [res, r] = await bounded(Promise.all([update!, command!]), 20_000, scene);
      expect(r.code).toBe(0);
      expect([200, 403]).toContain(res.status);
      expect(port.calls).toBe(asked); // a 403 is the use case's own re-check, never the middleware's
      const types = await noUpdateAfterSuspension(id);
      expect(types.includes('tenant_configuration_updated')).toBe(res.status === 200);
      if (res.status === 403) {
        expectClosed(res, 'TENANT_SUSPENDED');
        expect((await companyState(h, id)).configuration).toEqual(before);
      }
    });
  }, 180_000);
});
