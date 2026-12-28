/**
 * G3-179 (job A3, D-42): only an open job lets a PM open a job at a site that is not theirs. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.3. G3-20's twin is in g3-209-access.test.ts.
 */
import { describe, it } from 'vitest';
import { call, unchanged } from '../../support/phase3/api.ts';
import { bench, data, job, newJob, refused } from '../../support/phase3/api-2.ts';
import { seedSite } from '../../support/phase3/part-1.ts';

const rows = bench();

/** A site managed by P2. */
async function awayScene() {
  const { h, g, w } = await rows.open();
  const away = await seedSite(h, w.companyId, w.clientId, w.ceo.userId, { assignedPmId: w.pm2.userId });
  const create = (token: string) => call(g, 'post', '/jobs', token, newJob(w, { siteId: away }));
  const denied = () => unchanged(h, [w.companyId], async () => refused(await create(w.tokens.pm1), 'FORBIDDEN'));
  return { h, g, w, away, create, denied };
}

describe('G3-179 which jobs open a site', () => {
  it('G3-179: a closed and a cancelled job of theirs open nothing; the CEO may there', async () => {
    const { h, w, away, create, denied } = await awayScene();
    await job(h, w, { siteId: away, status: 'closed' });
    await job(h, w, { siteId: away, status: 'cancelled' });
    await denied();
    data(await create(w.tokens.ceo), 201);
  });

  it.each(['draft', 'scheduled', 'active', 'pending_closure'] as const)('G3-179: beside them, a %s job of theirs opens the site', async (status) => {
    const { h, w, away, create } = await awayScene();
    await job(h, w, { siteId: away, status: 'closed' });
    await job(h, w, { siteId: away, status: 'cancelled' });
    await job(h, w, { siteId: away, status });
    data(await create(w.tokens.pm1), 201);
  });

  it('G3-179: an open job passed to another PM opens nothing', async () => {
    const { h, g, w, away, create, denied } = await awayScene();
    const { jobId } = await job(h, w, { siteId: away, status: 'active' });
    data(await call(g, 'post', `/jobs/${jobId}/pm`, w.tokens.ceo, { assignedPmId: w.pm2.userId }));
    await denied();
    data(await create(w.tokens.ceo), 201);
  });
});
