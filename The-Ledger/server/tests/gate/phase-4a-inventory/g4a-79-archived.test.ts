/** Phase 4a gate, part 4a.2: a person archived or brought back with equipment (spec 9.3: G4a-79 to 83, 86; 4.6, 4.11). */
import { Router } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { archivedEquipmentPort, type ArchivedEquipmentPort } from '../../../modules/identity/index.ts';
import { createInventoryModule } from '../../../modules/inventory/index.ts';
import type { ModuleDeps, ModuleRegistration } from '../../../platform/index.ts';
import { createSystemContext } from '../../../platform/testing/index.ts';
import { createHarness, type Harness, type TestWorker } from '../../support/harness.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { again, deliver } from '../../support/phase2/users-api.ts';
import { call } from '../../support/phase3/api.ts';
import { reviewGate, reviewModules } from '../../support/phase4/app.ts';
import {
  aget, apost, assign, assignment, endIt, get, makeAsset, move, patch, post, refused, scene, sent, stocked, tokenFor, type Scene,
} from '../../support/phase4a/app.ts';
import { holdRowLock, started, waitForLockWaiters } from '../../support/phase4a/races.ts';
import { inventoryTables, level, seedAsset, still } from '../../support/phase4a/seeds.ts';

let h: Harness;
let g: Gate;
let worker: TestWorker;
let taken: { deps: ModuleDeps; port: ArchivedEquipmentPort };

/** A test-owned consumer of the port, so that it can be called as anyone. */
const caller: ModuleRegistration = {
  name: 'gate_equipment_caller',
  requiresPorts: [archivedEquipmentPort],
  apiRouters: {
    '/gate-equipment-caller': (deps) => {
      taken = { deps, port: deps.ports.get(archivedEquipmentPort) };
      const router = Router();
      router.get('/:userId', (req, res) => {
        deps.runInTransaction(deps.contextOf(req), (uow) => taken.port.describe(uow, req.params.userId!)).then((data) => res.json({ data }), (error: Error) => res.status(418).json({ refusal: error.name }));
      });
      return router;
    },
  },
};

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await reviewGate(h, { extraModules: [createInventoryModule(), caller], requireArchivedEquipment: true });
  // Every module's subscribers, Inventory's among them, so that one of its own could act on an event.
  const modules = await reviewModules({ extraModules: [createInventoryModule()], requireArchivedEquipment: true });
  worker = await h.createTestWorker({ modules: modules(g.clock.now), emailTransport: g.email.transport });
});
afterAll(async () => {
  await h?.close();
});

const auth = (s: Scene, path: string, body?: unknown) => g.post(path, body, { token: s.c1 });
const NEW_PASSWORD = 'a password chosen after the return';
async function archive(s: Scene, userId: string) {
  const res = await auth(s, `/users/${userId}/deactivate`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}
async function reactivate(s: Scene, userId: string, role: 'worker' | 'pm') {
  const res = await auth(s, `/users/${userId}/reactivate`, { role, ...again(g) });
  g.clock.advanceSteps();
  expect([res.status, res.body.data?.status], JSON.stringify(res.body)).toEqual([200, 'invited']);
}
/** The invitation completed, for a worker; a manager's is done by the row. Answers a new access token. */
async function complete(s: Scene, user: Scene['worker1'], role: 'worker' | 'pm') {
  if (role === 'worker') {
    await deliver(h, worker, s.companyId);
    const set = await g.post('/password-reset/confirm', { token: g.email.linkToken(user.email), password: NEW_PASSWORD });
    expect([200, 204], JSON.stringify(set.body)).toContain(set.status);
  } else {
    await h.ownerQuery(`UPDATE identity.users SET status = 'active' WHERE user_id = $1`, [user.userId]);
  }
  return tokenFor(h, { ...user, role, status: 'active' });
}
const check = async (s: Scene, userId: string) => {
  const res = await g.get(`/users/${userId}/reactivation`, { token: s.c1 });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.data.equipment;
};
const inactive = async (s: Scene) => ({
  assets: sent(await aget(g, s.c1, '/attention/holder-inactive'), 200) as any[],
  vans: sent(await get(g, s.c1, '/attention/holder-inactive-vans'), 200) as any[],
});
const ids = (l: { assets: any[]; vans: any[] }) => [l.assets.map((a) => a.assetId), l.vans.map((v) => v.locationId)];

/** W1 holds `n` assets and a van with stock in it. */
async function holding(n = 1) {
  const s = await scene(h);
  const st = await stocked(g, s);
  const { van } = st;
  sent(await post(g, s.c1, '/transfers', move(st.itemId, st.depot, van, '4')), 201);
  const assets: { id: string; assignmentId: string }[] = [];
  for (let i = 0; i < n; i += 1) {
    const id = await makeAsset(g, s.c1, { name: `Kit ${i}` });
    assets.push({ id, assignmentId: await assign(g, s.c1, id, { workerId: s.worker1.userId }) });
  }
  return { s, st, van, assets };
}

describe('G4a-79 an archived holder, brought back as a worker', () => {
  it('G4a-79: the check and both lists show both; while invited they are on neither and hold both', async () => {
    const { s, van, assets } = await holding();
    await archive(s, s.worker1.userId);
    const equipment = await check(s, s.worker1.userId);
    expect(equipment).toMatchObject({
      available: true,
      assetAssignments: { items: [{ assetId: assets[0]!.id, assignmentId: assets[0]!.assignmentId, name: 'Kit 0' }], truncated: false },
      vans: { items: [{ locationId: van }], truncated: false },
    });
    const listed = await inactive(s);
    expect(ids(listed)).toEqual([[assets[0]!.id], [van]]);
    expect(listed.vans[0].holder).toMatchObject({ userId: s.worker1.userId, archived: true });
    expect(listed.assets[0].assignment.worker).toMatchObject({ userId: s.worker1.userId, archived: true });
    await reactivate(s, s.worker1.userId, 'worker');
    expect(ids(await inactive(s)), 'invited counts as live').toEqual([[], []]);
    const token = await complete(s, s.worker1, 'worker');
    const mine = sent(await aget(g, token, '/catalogue'), 200);
    expect(mine.map((a: any) => [a.assetId, a.mine])).toEqual([[assets[0]!.id, true]]);
  });

  it('G4a-79: an asset is not newly assigned to an archived worker', async () => {
    const s = await scene(h);
    const asset = await makeAsset(g, s.c1);
    await archive(s, s.worker1.userId);
    refused(await apost(g, s.c1, `/${asset}/assignments`, assignment({ workerId: s.worker1.userId })), 'HOLDER_NOT_ALLOWED');
  });
});

describe('G4a-79 archived while an assignment waits', () => {
  it('G4a-79 (L): the worker is judged again after the asset’s lock: 422, and nothing assigned', async () => {
    const s = await scene(h);
    const asset = await makeAsset(g, s.c1);
    const held = await holdRowLock(h, 'SELECT 1 FROM inventory.assets WHERE asset_id = $1 FOR NO KEY UPDATE', [asset]);
    let waiting;
    try {
      waiting = started(apost(g, s.p1, `/${asset}/assignments`, assignment({ workerId: s.worker1.userId })));
      await waitForLockWaiters(h, 1);
      await archive(s, s.worker1.userId);
    } finally {
      await held.release();
    }
    refused(await waiting.answer, 'HOLDER_NOT_ALLOWED');
    expect((await h.ownerQuery('SELECT 1 FROM inventory.asset_assignments WHERE asset_id = $1', [asset])).rowCount).toBe(0);
  });
});

describe('G4a-80 brought back as a manager', () => {
  it('G4a-80: both stay listed until the asset is returned and the holder cleared', async () => {
    const { s, van, assets } = await holding();
    await archive(s, s.worker1.userId);
    await reactivate(s, s.worker1.userId, 'pm');
    expect(ids(await inactive(s)), 'a manager, invited or not, holds nothing').toEqual([[assets[0]!.id], [van]]);
    await complete(s, s.worker1, 'pm');
    expect(ids(await inactive(s))).toEqual([[assets[0]!.id], [van]]);
    sent(await endIt(g, s.c1, assets[0]!.id, assets[0]!.assignmentId), 200);
    sent(await patch(g, s.c1, `/locations/${van}`, { holderWorkerId: null }), 200);
    expect(ids(await inactive(s))).toEqual([[], []]);
  });
});

describe('G4a-81 the port', () => {
  it('G4a-81: empty for one who holds nothing; 200 entries and `truncated` for 201; no money', async () => {
    const s = await scene(h);
    await archive(s, s.worker2.userId);
    const empty = { items: [], truncated: false };
    expect(await check(s, s.worker2.userId)).toEqual({ available: true, assetAssignments: empty, vans: empty });
    for (let i = 0; i < 201; i += 1) await seedAsset(h, s, { rate: '7391.17', purchaseCost: '7391.17', target: { workerId: s.worker1.userId } });
    await archive(s, s.worker1.userId);
    const equipment = await check(s, s.worker1.userId);
    expect([equipment.assetAssignments.items.length, equipment.assetAssignments.truncated]).toEqual([200, true]);
    expect(JSON.stringify(equipment)).not.toMatch(/7391\.17|cost|\brate|price|purchase/i);
  }, 90_000);

  it('G4a-81: another company’s user answers empty; a manager, a worker and a system context are refused', async () => {
    const a = await scene(h);
    const b = await scene(h);
    const asset = await makeAsset(g, b.c1);
    await assign(g, b.c1, asset, { workerId: b.worker1.userId });
    const as = (token: string) => call(g, 'get', `/gate-equipment-caller/${b.worker1.userId}`, token);
    const own = await as(b.c1);
    expect(own.body.data.assetAssignments.items, 'the twin').toHaveLength(1);
    const foreign = await as(a.c1);
    expect(foreign.body.data).toEqual({ assetAssignments: { items: [], truncated: false }, vans: { items: [], truncated: false } });
    for (const [who, token] of [['pm', b.p1], ['worker', b.w1]] as const) {
      const res = await as(token);
      expect([who, res.status, res.body.data, res.body.refusal]).toEqual([who, 418, undefined, 'HumanActorRequiredError']);
    }
    await expect(
      taken.deps.runInTransaction(createSystemContext(b.companyId, 'script'), (uow) => taken.port.describe(uow, b.worker1.userId)),
    ).rejects.toMatchObject({ name: 'HumanActorRequiredError' });
  });
});

describe('G4a-82 archiving writes nothing in inventory', () => {
  it('G4a-82: every row is equal before, after the worker delivers, and after reactivation', async () => {
    const { s } = await holding();
    const read = async () => {
      const out: Record<string, unknown[]> = {};
      for (const table of await inventoryTables(h)) {
        out[table] = (await h.ownerQuery(`SELECT * FROM inventory.${table} t WHERE company_id = $1 ORDER BY t::text`, [s.companyId])).rows;
      }
      return out;
    };
    const delivered = async (type: string) => {
      await deliver(h, worker, s.companyId);
      const found = await h.ownerQuery<{ status: string }>(
        `SELECT status FROM intelligence.event_outbox WHERE company_id = $1 AND event_type = $2`,
        [s.companyId, type],
      );
      expect(found.rows.length, type).toBeGreaterThan(0);
      expect(found.rows.map((r) => r.status), type).toEqual(found.rows.map(() => 'delivered'));
    };
    const first = await read();
    await archive(s, s.worker1.userId);
    await delivered('UserDeactivated');
    const second = await read();
    await reactivate(s, s.worker1.userId, 'worker');
    await delivered('UserReactivated');
    const third = await read();
    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });
});

describe('G4a-83 while the holder is away', () => {
  it('G4a-83: return, move and transfer succeed; on return they hold the third asset only, and the van with less in it', async () => {
    const { s, st, van, assets } = await holding(3);
    const [one, two, three] = assets as [{ id: string; assignmentId: string }, { id: string; assignmentId: string }, { id: string; assignmentId: string }];
    await archive(s, s.worker1.userId);
    sent(await endIt(g, s.p1, one.id, one.assignmentId), 200, 'P1 returns one');
    sent(await apost(g, s.c1, `/${two.id}/assignments`, assignment({ workerId: s.worker2.userId }, { replaces: two.assignmentId })), 201, 'C1 moves one');
    sent(await post(g, s.p1, '/transfers', move(st.itemId, van, st.depot, '1')), 201, 'P1 transfers out of the van');
    await reactivate(s, s.worker1.userId, 'worker');
    const token = await complete(s, s.worker1, 'worker');
    const kit = sent(await aget(g, token, '/catalogue'), 200);
    expect(kit.filter((a: any) => a.mine).map((a: any) => a.assetId)).toEqual([three.id]);
    expect(kit.filter((a: any) => a.assetId === three.id)).toHaveLength(1);
    const held = sent(await aget(g, s.c1, `/?workerId=${s.worker1.userId}`), 200);
    expect(held.map((a: any) => a.assetId)).toEqual([three.id]);
    for (const asset of [one, two]) {
      const history = sent(await aget(g, s.c1, `/${asset.id}/assignments`), 200);
      expect(history.find((x: any) => x.assignmentId === asset.assignmentId).endedAt).not.toBeNull();
    }
    expect(await level(h, s.companyId, st.itemId, van)).toBe(3);
    await archive(s, s.worker1.userId);
    const equipment = await check(s, s.worker1.userId);
    expect(equipment.assetAssignments.items.map((a: any) => a.assetId)).toEqual([three.id]);
    expect(equipment.vans.items.map((v: any) => v.locationId)).toEqual([van]);
  });
});

describe('G4a-86 a cancelled job asks for nothing back', () => {
  it('G4a-86: C1 cancels a job holding an asset: it is cancelled and the asset listed `job_over`', async () => {
    const s = await scene(h);
    const asset = await makeAsset(g, s.c1);
    await assign(g, s.p1, asset, { jobId: s.j1 });
    const res = await call(g, 'post', `/jobs/${s.j1}/cancel`, s.c1, { reason: 'Gate' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    await still(h, s.companyId, async () => {
      expect(sent(await aget(g, s.c1, '/attention/job-over'), 200).map((a: any) => a.assetId)).toEqual([asset]);
    });
  });
  it.todo('G4a-86: the `review_centre.unfinishedAssets` port, called as a PM, a worker and a system context, for B’s job and an unknown one (part M2c)');
});

describe('closing a job with equipment on it', () => {
  it.todo('G4a-85: a job with equipment on it is closed only with every item named; both assignments stay open and `job_over`; start-up requires the port (part M2c, F4a-7)');
});
