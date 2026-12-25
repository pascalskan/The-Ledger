/** G1-74(b): the commands do not wait on a KEY SHARE lock (spec 9.7). */
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { companyTokens, ensureGatePlans } from '../../support/companies.ts';
import { bounded } from '../../support/latch.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { holdRowLock } from '../../support/phase1/race.ts';
import { startPatch, tenantApp } from '../../support/phase1/tenant-app.ts';
import { lifecycleArgs, runTenant } from '../../support/phase1/tenant-script.ts';

let h: Harness;
let app: Express;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
  app = await tenantApp(h, 0);
});

afterAll(async () => {
  await h?.close();
});

describe('G1-74(b) the commands do not wait on a KEY SHARE lock', () => {
  it.each(['suspend', 'change-plan', 'PATCH'] as const)('G1-74(b): %s completes while it is held', async (command) => {
    const id = await freshCompany(h);
    const lock = await holdRowLock(h, 'SELECT 1 FROM tenant.companies WHERE company_id = $1 FOR KEY SHARE', [id]);
    try {
      // control: the lock is really held, and a stronger lock does wait on it
      await expect(h.ownerQuery('SELECT 1 FROM tenant.companies WHERE company_id = $1 FOR UPDATE NOWAIT', [id])).rejects.toMatchObject({ code: '55P03' });
      if (command === 'PATCH') {
        const res = await bounded(startPatch(app, companyTokens(id).ceo(), { legalName: 'Unblocked Ltd' }), 4_000, 'the PATCH');
        expect(res.status).toBe(200);
      } else {
        expect((await bounded(runTenant(lifecycleArgs(command, id)), 4_000, command)).code).toBe(0);
      }
    } finally {
      await lock.release();
    }
  });
});
