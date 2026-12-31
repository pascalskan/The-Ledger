/** The world of the portal's rows holds what they assume: a row on an empty list proves nothing. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { portal } from '../../support/phase6a/app.ts';
import { seedWorld, worldGate, type World, type WorldGate } from '../../support/phase6a/world.ts';

let h: Harness;
let gate: WorldGate;
let w: World;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  gate = await worldGate(h);
  w = await seedWorld(h, gate);
}, 90_000);
afterAll(async () => {
  gate?.close();
  await h?.close();
});

describe('the world of the portal rows', () => {
  it('each client has sites, jobs, two documents, four requests and a named and an unnamed worker', async () => {
    for (const c of [w.x, w.y, w.other]) {
      const get = async (path: string) => (await portal(gate, 'get', path, { token: c.session.accessToken })).body.data;
      expect((await get('/sites')).length).toBe(2);
      // X's archived site keeps its closed job readable (§4.4).
      expect((await get('/jobs')).length).toBe(c.key === 'x' ? 5 : 4);
      expect((await get('/documents')).map((d: { shareId: string }) => d.shareId).sort()).toEqual([c.shares.summary, c.shares.photo].sort());
      expect((await get('/requests')).length).toBe(4);
      const job = await get(`/jobs/${c.c.jobs.active.jobId}`);
      expect(job.crew.map((m: { name: string | null }) => m.name).sort()).toEqual([c.crewName.firstName, null].sort());
    }
    expect(w.mayNotSee('x').length).toBeGreaterThan(100);
  });
});
