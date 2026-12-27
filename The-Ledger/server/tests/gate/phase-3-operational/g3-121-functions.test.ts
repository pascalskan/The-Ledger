/**
 * G3-121 and 143: the public functions of 4.9 that part 3.1 has, as another module's unit calls them. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.9, 9.12.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { UnitOfWork } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { once } from '../../support/phase3/api.ts';
import { seedOperational, seedSite, type OperationalSeed } from '../../support/phase3/part-1.ts';
import { operationalRunner, type OperationalRunner } from '../../support/phase3/runner.ts';
import { seedUser } from '../../support/users.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

interface Surface {
  lockSiteForUse(uow: UnitOfWork, siteId: string): Promise<unknown>;
  getSiteContexts(uow: UnitOfWork, siteIds: readonly string[]): Promise<unknown[]>;
  getWorkerClassification(uow: UnitOfWork, workerId: string): Promise<unknown>;
}

const setup = once(async () => {
  const built: OperationalRunner = await operationalRunner(h);
  const a: OperationalSeed = await seedOperational(h);
  const b: OperationalSeed = await seedOperational(h);
  // Another module's unit: `tenant`'s, for A's CEO.
  const ask = <T>(work: (surface: Surface, uow: UnitOfWork) => Promise<T>) =>
    built.unit('tenant', a.ceo, (uow) => work(built.index as unknown as Surface, uow));
  return { a, b, ask };
});

const context = (w: OperationalSeed, siteId: string = w.siteId) => ({ siteId, status: 'active', assignedPmId: w.pm1.userId });

describe('G3-121 lockSiteForUse and getSiteContexts', () => {
  it('G3-121: an own site answers its three fields; an unknown id and another company\'s answer null', async () => {
    const { a, b, ask } = await setup();
    expect(await ask((s, uow) => s.lockSiteForUse(uow, a.siteId))).toEqual(context(a));
    for (const id of [randomUUID(), b.siteId]) expect(await ask((s, uow) => s.lockSiteForUse(uow, id))).toBeNull();
  });

  it('G3-121: lockSiteForUse holds the site FOR SHARE until the unit ends', async () => {
    const { a, ask } = await setup();
    const take = (mode: string) =>
      h.ownerQuery(`SELECT 1 FROM operational.sites WHERE company_id = $1 AND site_id = $2 ${mode} NOWAIT`, [a.companyId, a.siteId]).then(
        () => 'taken', (error: { code?: string }) => error.code,
      );
    const during = await ask(async (s, uow) => {
      await s.lockSiteForUse(uow, a.siteId);
      return [await take('FOR NO KEY UPDATE'), await take('FOR SHARE')];
    });
    expect(during).toEqual(['55P03', 'taken']);
    expect(await take('FOR NO KEY UPDATE')).toBe('taken');
  });

  it("G3-121: lockSiteForUse of another company's site takes no lock on it", async () => {
    const { b, ask } = await setup();
    const during = await ask(async (s, uow) => {
      await s.lockSiteForUse(uow, b.siteId);
      return h
        .ownerQuery('SELECT 1 FROM operational.sites WHERE company_id = $1 AND site_id = $2 FOR NO KEY UPDATE NOWAIT', [b.companyId, b.siteId])
        .then(() => 'taken', (error: { code?: string }) => error.code);
    });
    expect(during).toBe('taken');
  });

  it('G3-121: getSiteContexts answers own sites only, none for none', async () => {
    const { a, b, ask } = await setup();
    const second = await seedSite(h, a.companyId, a.clientId, a.ceo.userId);
    const found = await ask((s, uow) => s.getSiteContexts(uow, [a.siteId, randomUUID(), b.siteId, second]));
    const sorted = [...(found as Array<{ siteId: string }>)].sort((x, y) => x.siteId.localeCompare(y.siteId));
    expect(sorted).toEqual([context(a), { siteId: second, status: 'active', assignedPmId: null }].sort((x, y) => x.siteId.localeCompare(y.siteId)));
    expect(await ask((s, uow) => s.getSiteContexts(uow, []))).toEqual([]);
  });

  it('G3-121: getSiteContexts takes 200 ids and refuses 201', async () => {
    const { a, ask } = await setup();
    const ids = (n: number) => Array.from({ length: n }, (_, i) => (i === 0 ? a.siteId : randomUUID()));
    expect(await ask((s, uow) => s.getSiteContexts(uow, ids(200)))).toEqual([context(a)]);
    await expect(ask((s, uow) => s.getSiteContexts(uow, ids(201)))).rejects.toThrow();
  });
});

describe('G3-143 getWorkerClassification', () => {
  it('G3-143: the classification, while archived and after a return as PM; null with no profile and for another company', async () => {
    const { a, b, ask } = await setup();
    const worker = await seedUser(h, { companyId: a.companyId, role: 'worker' });
    await h.ownerQuery(
      `INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by) VALUES ($1, $2, 'contractor', $3)`,
      [a.companyId, worker.userId, a.ceo.userId],
    );
    const read = (id: string) => ask((s, uow) => s.getWorkerClassification(uow, id));
    expect(await read(worker.userId)).toBe('contractor');
    await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [worker.userId]);
    expect(await read(worker.userId)).toBe('contractor');
    await h.ownerQuery(`UPDATE identity.user_roles SET role = 'pm' WHERE user_id = $1`, [worker.userId]);
    // Back the way Identity brings a user back: invited first, then active.
    await h.ownerQuery(`UPDATE identity.users SET status = 'invited', deactivated_at = NULL WHERE user_id = $1`, [worker.userId]);
    await h.ownerQuery(`UPDATE identity.users SET status = 'active' WHERE user_id = $1`, [worker.userId]);
    expect(await read(worker.userId)).toBe('contractor');
    expect(await read(a.worker2.userId)).toBeNull();
    expect(await read(b.worker1.userId)).toBeNull();
    expect(await read(randomUUID())).toBeNull();
  });
});
