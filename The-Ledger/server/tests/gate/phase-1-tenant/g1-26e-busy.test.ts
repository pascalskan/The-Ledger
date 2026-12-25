/** G1-26(e): a lock held past the script's 5 s limit (spec 9.6, 5.4). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { bounded } from '../../support/latch.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { holdRowLock } from '../../support/phase1/race.ts';
import { companyState, openAdmin, written } from '../../support/phase1/tenant-db.ts';
import { assertRefused, lifecycleArgs, runTenant } from '../../support/phase1/tenant-script.ts';

let h: Harness;
let session: Awaited<ReturnType<typeof openAdmin>>;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  session = await openAdmin();
});

afterAll(async () => {
  await session?.close();
  await h?.close();
});

const LOCK = 'SELECT 1 FROM tenant.companies WHERE company_id = $1 FOR NO KEY UPDATE';

describe('G1-26(e) a held company row', () => {
  it('G1-26(e): a lock held past 5 s makes suspend exit 5, write nothing, and succeed when re-run', async () => {
    const id = await freshCompany(h);
    const before = await companyState(h, id);
    const counts = await written(h);
    const lock = await holdRowLock(h, LOCK, [id]);
    let elapsed: number;
    let blocked: Awaited<ReturnType<typeof runTenant>>;
    try {
      const began = performance.now();
      blocked = await bounded(runTenant(lifecycleArgs('suspend', id)), 7_000, 'the blocked suspend');
      elapsed = performance.now() - began;
    } finally {
      await lock.release();
    }
    assertRefused(blocked, 'SERVICE_BUSY');
    expect(elapsed).toBeGreaterThanOrEqual(4_500);
    expect(elapsed).toBeLessThanOrEqual(6_500);
    expect(await companyState(h, id)).toEqual(before);
    expect(await written(h)).toEqual(counts);
    expect((await runTenant(lifecycleArgs('suspend', id))).code).toBe(0);
  });
});
