/**
 * Phase 4a gate: who may call what, and another company's ids (spec 9.2: G4a-11, 12), the asset routes of part 4a.2
 * included. 4a.3 adds `LOCATION_NOT_AVAILABLE` for an override.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInventoryModule } from '../../../modules/inventory/index.ts';
import * as surface from '../../../modules/inventory/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { portalToken } from '../../support/keys.ts';
import type { Gate } from '../../support/phase2/http.ts';
import {
  apatch, apost, ask, assetBody, assignment, inventoryGate, kit, move, newAssetAsk, post, receipt, refused, scene, stock, stocked, storeBody, vanBody, writeOff, type Scene,
} from '../../support/phase4a/app.ts';
import { idsOf, KIT_ROUTES, kitIdsOf, ROUTES, type Ids, type KitIds, type KitRoute, type Route } from '../../support/phase4a/routes.ts';
import { seedAsset, still } from '../../support/phase4a/seeds.ts';

let h: Harness;
let g: Gate;
let s: Scene;
let other: Scene;
let ids: Ids;
let foreign: Ids;
let kitIds: KitIds;
let foreignKit: KitIds;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await inventoryGate(h);
  s = await scene(h);
  other = await scene(h);
  ids = await idsOf(h, s, await stocked(g, s));
  foreign = await idsOf(h, other, await stocked(g, other));
  kitIds = await kitIdsOf(h, s);
  foreignKit = await kitIdsOf(h, other);
});
afterAll(async () => {
  await h?.close();
});

const call = (r: Route, w: Ids, token: string | undefined, body?: unknown) => stock(g, r.method, r.path(w), token, body ?? r.body?.(w));
const gear = (r: KitRoute, w: KitIds, token: string | undefined) => kit(g, r.method, r.path(w), token, r.body?.(w));

describe('G4a-11 roles, portals and no other way in', () => {
  it('G4a-11: a worker is refused on every route of 6.1 but the catalogue, before any row is read (403), and writes nothing', async () => {
    await still(h, s.companyId, async () => {
      for (const r of ROUTES.filter((x) => !x.roles.includes('worker'))) {
        refused(await call(r, ids, s.w1), 'FORBIDDEN', r.name);
        refused(await call(r, foreign, s.w1), 'FORBIDDEN', `${r.name} with ids of B`);
      }
    });
  });

  it('G4a-11: a PM is refused the CEO’s routes, a PM’s direct write-off among them; a CEO the PM’s', async () => {
    await still(h, s.companyId, async () => {
      for (const r of ROUTES.filter((x) => !x.roles.includes('pm'))) refused(await call(r, ids, s.p1), 'FORBIDDEN', r.name);
      for (const r of ROUTES.filter((x) => !x.roles.includes('ceo'))) refused(await call(r, ids, s.c1), 'FORBIDDEN', r.name);
      refused(await post(g, s.p1, '/write-offs', writeOff(ids.itemId, ids.depot, '1')), 'FORBIDDEN', 'a PM writes off');
    });
  });

  it('G4a-11: the asset routes: a worker only the catalogue, a PM none of the CEO’s, a CEO none of the PM’s; no portal, no token', async () => {
    const portal = portalToken({ portalAccountId: randomUUID(), companyId: s.companyId, clientId: s.clientId });
    await still(h, s.companyId, async () => {
      for (const [role, token] of [['worker', s.w1], ['pm', s.p1], ['ceo', s.c1]] as const) {
        for (const r of KIT_ROUTES.filter((x) => !x.roles.includes(role))) refused(await gear(r, kitIds, token), 'FORBIDDEN', `${role} ${r.name}`);
      }
      for (const r of KIT_ROUTES) {
        for (const token of [portal, undefined]) {
          const res = await gear(r, kitIds, token);
          expect([r.name, [401, 403].includes(res.status), res.body.data]).toEqual([r.name, true, undefined]);
        }
      }
    });
  });

  it('G4a-11: a portal token and no token get nothing from any route', async () => {
    const portal = portalToken({ portalAccountId: randomUUID(), companyId: s.companyId, clientId: s.clientId });
    await still(h, s.companyId, async () => {
      for (const r of ROUTES) {
        for (const token of [portal, undefined]) {
          const res = await call(r, ids, token);
          expect([r.name, [401, 403].includes(res.status), res.body.data]).toEqual([r.name, true, undefined]);
        }
      }
    });
  });

  it('G4a-11: no system or subscriber context has a way to a command: the module exports no command and subscribes to nothing', () => {
    // 4.6: the factory, `priceUsage` (4a.3), `findUnappliedUsage` (M4) and `readUsageNames` (Phase 5's reads). A command is none of these.
    const exported = Object.keys(surface);
    expect(exported).toContain('createInventoryModule');
    expect(exported.filter((name) => !['createInventoryModule', 'priceUsage', 'findUnappliedUsage', 'readUsageNames'].includes(name))).toEqual([]);
    const registration = createInventoryModule();
    // None by default; with `consumeUsage`, the two that apply approved usage (§4.7) and no other.
    expect(registration.subscribers).toBeUndefined();
    const taking = createInventoryModule({ consumeUsage: true }).subscribers!({} as never);
    expect(taking.map((one) => [one.name, [...one.eventTypes], one.tenantStatusPolicy])).toEqual([
      ['inventory.applyStockUsage', ['InventoryMutationCreated'], 'any'],
      ['inventory.applyAssetUsage', ['EquipmentUsageRecorded'], 'any'],
      // Phase 5 part 5.4 (4a §4.16).
      ['inventory.applyStockCorrection', ['VoidRecordCreated', 'AdjustmentRecordCreated'], 'any'],
    ]);
    // What it provides to others: these three at most (4.6). 4a.2 has the first. Each is for a person only, but the
    // catalogue: 4.6 gives it no `humanOnly`, and it returns no money and writes nothing.
    const allowed = ['identity.archivedEquipment', 'review_centre.unfinishedAssets', 'review_centre.usageCatalogue'];
    const provided = (registration.providesPorts ?? []).map((p) => p.token);
    expect(provided.map((t) => t.name)).toContain('identity.archivedEquipment');
    const open = 'review_centre.usageCatalogue';
    expect(provided.filter((t) => !allowed.includes(t.name) || (!t.humanOnly && t.name !== open)).map((t) => t.name)).toEqual([]);
  });

  // A system and a subscriber context cannot be given to a command from outside the module (5.1): `server/modules/inventory/context.test.ts` proves the refusal.
  it.todo('G4a-11: every command of 5.2 and 5.3a in a system and in a subscriber context: proved in inventory/context.test.ts, no seam from the gate');
});

describe('G4a-12 another company’s ids answer as unknown ones (Inv 24)', () => {
  /** A set in which every id is one nobody has. */
  const unknown = (): Ids => ({
    itemId: randomUUID(), depot: randomUUID(), van: randomUUID(), store1: randomUUID(), store2: randomUUID(), store3: randomUUID(),
    siteId: randomUUID(), holderId: randomUUID(), jobId: randomUUID(), requestId: randomUUID(),
  });

  it('G4a-12: every route with B’s ids, in the path and in the body, answers 404 to the CEO and to a PM, and writes nothing', async () => {
    const roleToken = { ceo: s.c1, pm: s.p1 } as const;
    await still(h, other.companyId, () => still(h, s.companyId, async () => {
      for (const r of ROUTES.filter((x) => x.names)) {
        const role = r.roles.includes('ceo') ? 'ceo' : 'pm';
        refused(await call(r, foreign, roleToken[role]), 'NOT_FOUND', `${r.name} of B`);
        refused(await call(r, unknown(), roleToken[role]), 'NOT_FOUND', `${r.name} unknown`);
      }
    }));
  });

  it('G4a-12: every asset route with B’s ids answers 404, as with unknown ones', async () => {
    const nobody: KitIds = {
      assetId: randomUUID(), rateId: randomUUID(), jobId: randomUUID(), assignmentId: randomUUID(), maintainedId: randomUUID(), maintenanceId: randomUUID(), requestId: randomUUID(),
    };
    await still(h, other.companyId, () => still(h, s.companyId, async () => {
      for (const r of KIT_ROUTES.filter((x) => x.names)) {
        const token = r.roles.includes('ceo') ? s.c1 : s.p1;
        // An assignment names its target first (UC4a-17): 404 either way, and the same code for B's as for nobody's.
        const [theirs, none] = [await gear(r, foreignKit, token), await gear(r, nobody, token)];
        const want = r.name.endsWith('/assignments') && r.method === 'post' ? 'TARGET_NOT_FOUND' : 'NOT_FOUND';
        refused(theirs, want, `${r.name} of B`);
        refused(none, want, `${r.name} unknown`);
      }
    }));
  });

  it('G4a-12: B’s job, site, worker and place in an asset’s body answer as unknown ones', async () => {
    const free = (await seedAsset(h, s)).assetId;
    await still(h, s.companyId, async () => {
      for (const [label, jobId, siteId, workerId, place] of [
        ['B', other.j1, other.s1, other.worker1.userId, foreign.depot],
        ['unknown', randomUUID(), randomUUID(), randomUUID(), randomUUID()],
      ] as const) {
        refused(await apost(g, s.c1, `/${free}/assignments`, assignment({ jobId })), 'TARGET_NOT_FOUND', `${label} job`);
        refused(await apost(g, s.c1, `/${free}/assignments`, assignment({ siteId })), 'TARGET_NOT_FOUND', `${label} site`);
        refused(await apost(g, s.c1, `/${free}/assignments`, assignment({ workerId })), 'TARGET_NOT_FOUND', `${label} worker`);
        refused(await apost(g, s.c1, '/', assetBody({ locationId: place })), 'LOCATION_NOT_AVAILABLE', `${label} place, create`);
        refused(await apatch(g, s.c1, `/${free}`, { locationId: place }), 'LOCATION_NOT_AVAILABLE', `${label} place, edit`);
        refused(await apost(g, s.p1, '/requests', newAssetAsk({ locationId: place })), 'LOCATION_NOT_AVAILABLE', `${label} place, asked`);
      }
    });
  });

  it('G4a-12: one id of B at a time in a body is 404 (each as an unknown one)', async () => {
    const bodies = (w: { item: string; from: string; to: string }): Array<[string, string, object]> => [
      ['receipt item', '/replenishments', receipt(w.item, ids.depot, '1')],
      ['receipt place', '/replenishments', receipt(ids.itemId, w.to, '1')],
      ['transfer from', '/transfers', move(ids.itemId, w.from, ids.van, '1')],
      ['transfer to', '/transfers', move(ids.itemId, ids.depot, w.to, '1')],
      ['transfer item', '/transfers', move(w.item, ids.depot, ids.van, '1')],
      ['write-off item', '/write-offs', writeOff(w.item, ids.depot, '1')],
      ['write-off place', '/write-offs', writeOff(ids.itemId, w.from, '1')],
    ];
    await still(h, s.companyId, async () => {
      for (const [label, path, body] of bodies({ item: foreign.itemId, from: foreign.depot, to: foreign.van })) refused(await post(g, s.c1, path, body), 'NOT_FOUND', `${label} of B`);
      for (const [label, path, body] of bodies({ item: randomUUID(), from: randomUUID(), to: randomUUID() })) refused(await post(g, s.c1, path, body), 'NOT_FOUND', `${label} unknown`);
      for (const [label, body] of [['item of B', ask(foreign.itemId, ids.depot, '1')], ['place of B', ask(ids.itemId, foreign.depot, '1')]] as const) {
        refused(await post(g, s.p1, '/write-off-requests', body), 'NOT_FOUND', label);
      }
    });
  });

  it('G4a-12: B’s worker as holder is HOLDER_NOT_ALLOWED and B’s site is SITE_NOT_FOUND, as unknown ones', async () => {
    await still(h, s.companyId, async () => {
      for (const holder of [other.worker2.userId, randomUUID()]) {
        refused(await post(g, s.c1, '/locations', vanBody({ holderWorkerId: holder })), 'HOLDER_NOT_ALLOWED', 'create');
        refused(await stock(g, 'patch', `/locations/${ids.van}`, s.c1, { holderWorkerId: holder }), 'HOLDER_NOT_ALLOWED', 'update');
      }
      for (const site of [other.s1, randomUUID()]) refused(await post(g, s.c1, '/locations', storeBody(site)), 'SITE_NOT_FOUND', 'store');
    });
  });
});
