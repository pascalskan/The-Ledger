/**
 * G1-79: queued configuration updates do not delay a suspension (spec 9.7, v0.7.4; INV-7). The owner holds the
 * configuration row, so the updates queue there; they must hold nothing on the company while they do.
 */
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { companyTokens, ensureGatePlans } from '../../support/companies.ts';
import { bounded } from '../../support/latch.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { createFaultyPort, type FaultyPort } from '../../support/phase1/faulty-port.ts';
import { holdRowLock, waitForLockWaiters } from '../../support/phase1/race.ts';
import { CONFIGURATION, expectClosed, get, startPatch, tenantApp } from '../../support/phase1/tenant-app.ts';
import { companyState, CONFIGURATION_ROW_LOCK } from '../../support/phase1/tenant-db.ts';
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

describe('G1-79 a suspension against queued configuration updates', () => {
  it('G1-79: suspend completes while three updates wait for the configuration row, and each is then refused', async () => {
    const id = await freshCompany(h);
    const token = companyTokens(id).ceo();
    expect((await get(app, CONFIGURATION, token)).status).toBe(200); // the status is cached, so the use case decides
    const asked = port.calls;
    const before = (await companyState(h, id)).configuration;
    const lock = await holdRowLock(h, CONFIGURATION_ROW_LOCK, [id]);
    const updates: Array<ReturnType<typeof startPatch>> = [];
    let began = 0;
    let released = 0;
    try {
      began = performance.now();
      for (let i = 1; i <= 3; i += 1) updates.push(startPatch(app, token, { legalName: `Queued ${i} Ltd` }));
      await waitForLockWaiters(h, 3);
      // within 3 s, with the row still held
      expect((await bounded(runTenant(lifecycleArgs('suspend', id)), 3_000, 'the suspension, with the row held')).code).toBe(0);
    } finally {
      released = performance.now();
      await lock.release();
    }
    expect(released - began).toBeLessThan(4_000); // so no update is near its own 5 s limit
    for (const res of await bounded(Promise.all(updates), 20_000, 'the three updates')) expectClosed(res, 'TENANT_SUSPENDED');
    expect(port.calls).toBe(asked); // each refusal is the use case's own, not the middleware's
    const state = await companyState(h, id);
    expect(state.configuration).toEqual(before);
    expect(state.audit.map((a) => a.entry_type)).toEqual(['tenant_suspended']);
  });
});
