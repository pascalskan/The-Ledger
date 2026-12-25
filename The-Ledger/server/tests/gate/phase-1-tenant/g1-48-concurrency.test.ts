/**
 * G1-48: two PATCHes at once (spec 9.8, 5.3; INV-5). A lock on the configuration row is held until both are queued, so
 * they really overlap; the seeded PRNG chooses which starts first, and its seed is printed on failure.
 */
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { companyTokens } from '../../support/companies.ts';
import { bounded } from '../../support/latch.ts';
import { holdRowLock, seededRuns, waitForLockWaiters, type Prng } from '../../support/phase1/race.ts';
import { distinctCompany, startPatch, tenantApp } from '../../support/phase1/tenant-app.ts';
import { companyState } from '../../support/phase1/tenant-db.ts';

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

async function together(prng: Prng, id: string, bodies: [object, object]) {
  const token = companyTokens(id).ceo();
  const order = prng.int(0, 1) === 0 ? [0, 1] : [1, 0];
  const lock = await holdRowLock(h, 'SELECT 1 FROM tenant.configurations WHERE company_id = $1 FOR UPDATE', [id]);
  const running: Array<ReturnType<typeof startPatch>> = [];
  try {
    for (const [i, which] of order.entries()) {
      running.push(startPatch(app, token, bodies[which]!));
      await waitForLockWaiters(h, i + 1);
    }
  } finally {
    await lock.release();
  }
  const results = await bounded(Promise.all(running), 20_000, 'both PATCHes');
  expect(results.map((r) => r.status)).toEqual([200, 200]);
}

describe('G1-48 concurrent PATCHes', () => {
  it('G1-48: different fields both apply, twenty runs', async () => {
    await seededRuns('G1-48 different fields', 20, async (prng) => {
      const a = await distinctCompany(h, 'race');
      await together(prng, a.id, [{ address: 'New address' }, { website: 'https://example.invalid/new' }]);
      const state = await companyState(h, a.id);
      expect(state.configuration).toMatchObject({ address: 'New address', website: 'https://example.invalid/new' });
      expect(state.audit.length).toBe(2);
      for (const entry of state.audit) {
        const [field] = Object.keys(entry.new_value) as ['address' | 'website'];
        expect(entry.previous_value).toEqual({ [field]: a.values[field] });
      }
      expect(state.outbox.length).toBe(2);
    });
  }, 180_000);

  it('G1-48: the same field: the second previous value is the first new value, twenty runs', async () => {
    await seededRuns('G1-48 same field', 20, async (prng) => {
      const a = await distinctCompany(h, 'race');
      await together(prng, a.id, [{ address: 'First address' }, { address: 'Second address' }]);
      const state = await companyState(h, a.id);
      const [one, two] = state.audit;
      expect(state.audit.length).toBe(2);
      expect(one!.previous_value).toEqual({ address: a.values.address });
      expect(two!.previous_value).toEqual(one!.new_value);
      expect(state.configuration!.address).toBe(two!.new_value.address);
      expect([one!.new_value.address, two!.new_value.address].sort()).toEqual(['First address', 'Second address']);
    });
  }, 180_000);
});
