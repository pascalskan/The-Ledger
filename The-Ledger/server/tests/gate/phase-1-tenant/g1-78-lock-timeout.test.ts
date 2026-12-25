/** G1-78(a): a PATCH blocked on the configuration row ends in 503 at the API's lock limit (spec 9.7, UC-06). */
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { companyTokens } from '../../support/companies.ts';
import { bounded } from '../../support/latch.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { holdRowLock } from '../../support/phase1/race.ts';
import { startPatch, tenantApp } from '../../support/phase1/tenant-app.ts';
import { companyState, written } from '../../support/phase1/tenant-db.ts';

let h: Harness;
let app: Express;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  app = await tenantApp(h, 0);
});

afterAll(async () => {
  await h?.close();
});

describe('G1-78(a) the configuration row is held', () => {
  it('G1-78(a): 503 SERVICE_BUSY between 4.5 s and 6.5 s, nothing written, and a repeat succeeds', async () => {
    const id = await freshCompany(h);
    const token = companyTokens(id).ceo();
    const before = await companyState(h, id);
    const counts = await written(h);
    const lock = await holdRowLock(h, 'SELECT 1 FROM tenant.configurations WHERE company_id = $1 FOR UPDATE', [id]);
    let elapsed: number;
    let res: Awaited<ReturnType<typeof startPatch>>;
    try {
      const began = performance.now();
      res = await bounded(startPatch(app, token, { legalName: 'Busy Ltd' }), 7_000, 'the blocked PATCH');
      elapsed = performance.now() - began;
    } finally {
      await lock.release();
    }
    expect([res.status, res.body.error?.code, res.body.error?.message]).toEqual([503, 'SERVICE_BUSY', 'The service is busy. Please try again.']);
    expect(elapsed).toBeGreaterThanOrEqual(4_500);
    expect(elapsed).toBeLessThanOrEqual(6_500);
    expect(await companyState(h, id)).toEqual(before);
    expect(await written(h)).toEqual(counts);
    expect((await startPatch(app, token, { legalName: 'Busy Ltd' })).status).toBe(200);
  });
});
