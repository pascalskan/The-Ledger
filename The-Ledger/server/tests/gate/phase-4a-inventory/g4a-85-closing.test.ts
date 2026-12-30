/** Phase 4a gate, F4a-7: closing and cancelling a job with equipment on it (spec 9.3: G4a-85, 86; 4.6, D-39). */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInventoryModule } from '../../../modules/inventory/index.ts';
import { modules as registered } from '../../../modules/registry.ts';
import { unfinishedAssetsPort, type UnfinishedAssets } from '../../../modules/review_centre/index.ts';
import type { ModuleDeps, ModuleRegistration } from '../../../platform/index.ts';
import { createSystemContext } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { call } from '../../support/phase3/api.ts';
import { DELIVERABLES, MILESTONES, seedItem as seedJobItem } from '../../support/phase3/items.ts';
import { walkJob } from '../../support/phase3/part-2.ts';
import { reviewGate } from '../../support/phase4/app.ts';
import { jobAudit, refusedWith } from '../../support/phase4/closure.ts';
import { aget, assign, endIt, makeAsset, refused, scene, sent, type Scene } from '../../support/phase4a/app.ts';
import { snapshot, still } from '../../support/phase4a/seeds.ts';

let h: Harness;
let g: Gate;
let taken: { deps: ModuleDeps; port: UnfinishedAssets };

/** A test-owned consumer of the port, so that it can be called as anyone. */
const caller: ModuleRegistration = {
  name: 'gate_closing_caller',
  requiresPorts: [unfinishedAssetsPort],
  apiRouters: {
    '/gate-closing-caller': (deps) => {
      taken = { deps, port: deps.ports.get(unfinishedAssetsPort) };
      const router = Router();
      router.get('/:jobId', (req, res) => {
        deps.runInTransaction(deps.contextOf(req), (uow) => taken.port.listForJob(uow, req.params.jobId!)).then(
          (data) => res.json({ data }),
          (error: Error) => res.status(418).json({ refusal: error.name }),
        );
      });
      return router;
    },
  },
};

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await reviewGate(h, {
    extraModules: [createInventoryModule(), caller], requireArchivedEquipment: true, requireUnfinishedAssets: true,
  });
});
afterAll(async () => {
  await h?.close();
});

const close = (token: string, jobId: string, acknowledged: unknown[] = []) => call(g, 'post', `/review-centre/jobs/${jobId}/closure`, token, { acknowledged });
const preview = async (s: Scene, jobId: string) => sent(await call(g, 'get', `/review-centre/jobs/${jobId}/closure`, s.c1), 200);
const toClosing = (s: Scene, jobId: string) => walkJob(h, s.companyId, jobId, 'pending_closure', s.ceo.userId);
const statusOf = async (jobId: string) =>
  (await h.ownerQuery<{ status: string }>('SELECT status FROM operational.jobs WHERE job_id = $1', [jobId])).rows[0]!.status;
const item = (id: string) => ({ kind: 'asset_assignment', id });

/** `n` assets on the job, in the order the port lists them: by asset id. */
async function onJob(s: Scene, jobId: string, n: number): Promise<{ assetId: string; assignmentId: string }[]> {
  const made: { assetId: string; assignmentId: string }[] = [];
  for (let i = 0; i < n; i += 1) {
    const assetId = await makeAsset(g, s.c1);
    made.push({ assetId, assignmentId: await assign(g, s.c1, assetId, { jobId }) });
  }
  return made.sort((a, b) => a.assetId.localeCompare(b.assetId));
}

/** Two assets on J1, an ended assignment there, and one held by a worker, one at its site and one on J2. */
async function fitted() {
  const s = await scene(h);
  const two = await onJob(s, s.j1, 2);
  const [back] = await onJob(s, s.j1, 1);
  sent(await endIt(g, s.c1, back!.assetId, back!.assignmentId), 200);
  for (const target of [{ workerId: s.worker1.userId }, { siteId: s.s1 }, { jobId: s.j2 }]) await assign(g, s.c1, await makeAsset(g, s.c1), target);
  await toClosing(s, s.j1);
  return { s, items: two.map((a) => item(a.assignmentId)), assets: two.map((a) => a.assetId) };
}

describe('G4a-85 closing a job with equipment on it', () => {
  it('G4a-85: naming nothing or one of two is 409 and lists both and nothing else; naming both closes and records them', async () => {
    const { s, items, assets } = await fitted();
    expect((await preview(s, s.j1)).unfinished).toEqual(items);
    await still(h, s.companyId, async () => {
      for (const named of [[], [items[0]]]) {
        expect(refusedWith(await close(s.c1, s.j1, named), 'UNFINISHED_ITEMS').items).toEqual(items);
      }
    });
    expect([await statusOf(s.j1), (await jobAudit(h, s.j1, 'job_closed')).length]).toEqual(['pending_closure', 0]);
    const rows = async () => Object.entries(await snapshot(h, s.companyId)).filter(([name]) => name !== 'audit' && name !== 'events');
    const before = await rows();
    sent(await close(s.c1, s.j1, items), 200);
    const [entry] = await jobAudit(h, s.j1, 'job_closed');
    expect([entry!.new_value.acknowledged, entry!.new_value.acknowledgedTotal]).toEqual([items, 2]);
    expect(await statusOf(s.j1)).toBe('closed');
    expect(await rows(), 'no inventory row changed').toEqual(before);
    const listed = sent(await aget(g, s.c1, '/attention/job-over'), 200);
    expect(listed.map((a: any) => [a.assetId, a.assignment.jobOver])).toEqual(assets.map((id) => [id, true]));
  });

  it('G4a-85: equipment returned between the preview and the closing is ignored and not recorded', async () => {
    const s = await scene(h);
    const [asset] = await onJob(s, s.j1, 1);
    await toClosing(s, s.j1);
    const shown = (await preview(s, s.j1)).unfinished;
    expect(shown).toEqual([item(asset!.assignmentId)]);
    sent(await endIt(g, s.c1, asset!.assetId, asset!.assignmentId), 200);
    sent(await close(s.c1, s.j1, shown), 200);
    const [entry] = await jobAudit(h, s.j1, 'job_closed');
    expect([entry!.new_value.acknowledged, entry!.new_value.acknowledgedTotal]).toEqual([[], 0]);
  });

  it('G4a-85: with a milestone and a deliverable too, the list has them first, then the equipment by asset', async () => {
    const s = await scene(h);
    const milestone = await seedJobItem(h, MILESTONES, s.companyId, s.j1, s.ceo.userId);
    const deliverable = await seedJobItem(h, DELIVERABLES, s.companyId, s.j1, s.ceo.userId);
    const two = await onJob(s, s.j1, 2);
    await toClosing(s, s.j1);
    const want = [{ kind: 'milestone', id: milestone }, { kind: 'deliverable', id: deliverable }, ...two.map((a) => item(a.assignmentId))];
    const res = await close(s.c1, s.j1, []);
    expect([res.status, res.body.error.details.items]).toEqual([409, want]);
    sent(await close(s.c1, s.j1, want), 200);
    expect((await jobAudit(h, s.j1, 'job_closed'))[0]!.new_value.acknowledged).toEqual(want);
  });

  it('G4a-85: another company’s job is not found, and its equipment is on no list of this one', async () => {
    const a = await scene(h);
    const b = await scene(h);
    await onJob(b, b.j1, 1);
    await toClosing(b, b.j1);
    await toClosing(a, a.j1);
    await still(h, b.companyId, async () => refused(await close(a.c1, b.j1, []), 'NOT_FOUND'));
    expect((await preview(a, a.j1)).unfinished).toEqual([]);
    sent(await close(a.c1, a.j1, []), 200);
    expect(await statusOf(b.j1)).toBe('pending_closure');
  });
});

describe('G4a-85 the switch', () => {
  const names = (tokens: readonly { name: string }[] | undefined) => (tokens ?? []).map((t) => t.name);

  it('G4a-85: the production registry’s Review Centre requires the port, and Inventory provides it', () => {
    const module = (name: string) => registered.find((m) => m.name === name)!;
    expect(names(module('review_centre').requiresPorts)).toContain('review_centre.unfinishedAssets');
    expect(names(module('review_centre').optionalPorts)).not.toContain('review_centre.unfinishedAssets');
    expect(names(module('inventory').providesPorts?.map((p) => p.token))).toContain('review_centre.unfinishedAssets');
  });

  it('G4a-85: required with no provider, start-up is refused, naming the port', async () => {
    await expect(reviewGate(h, { requireUnfinishedAssets: true })).rejects.toThrow(/review_centre\.unfinishedAssets/);
  });
});

describe('G4a-86 the port', () => {
  it('G4a-86: the CEO reads their own job’s; another company’s and an unknown job are empty', async () => {
    const a = await scene(h);
    const b = await scene(h);
    const [asset] = await onJob(b, b.j1, 1);
    const read = async (token: string, jobId: string) => sent(await call(g, 'get', `/gate-closing-caller/${jobId}`, token), 200);
    expect(await read(b.c1, b.j1), 'the twin').toEqual([item(asset!.assignmentId)]);
    expect(await read(a.c1, b.j1)).toEqual([]);
    expect(await read(a.c1, randomUUID())).toEqual([]);
  });

  it('G4a-86: a manager, a worker and a system context are refused', async () => {
    const s = await scene(h);
    await onJob(s, s.j1, 1);
    for (const [who, token] of [['pm', s.p1], ['worker', s.w1]] as const) {
      const res = await call(g, 'get', `/gate-closing-caller/${s.j1}`, token);
      expect([who, res.status, res.body.data, res.body.refusal]).toEqual([who, 418, undefined, 'HumanActorRequiredError']);
    }
    await expect(
      taken.deps.runInTransaction(createSystemContext(s.companyId, 'script'), (uow) => taken.port.listForJob(uow, s.j1)),
    ).rejects.toMatchObject({ name: 'HumanActorRequiredError' });
  });
});
