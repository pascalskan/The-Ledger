/** Phase 4a gate, part 4a.2: the register, retirement and the rules the database holds (spec 9.3: G4a-28, 30, 35, 36, 68). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Gate } from '../../support/phase2/http.ts';
import {
  apatch, apost, assetBody, assignment, assign, complete, endIt, inventoryGate, maintain, makeAsset, makeLocation, post, readAsset, refused, retire,
  scene, sent, vanBody, type Scene,
} from '../../support/phase4a/app.ts';
import { atEnd, broke, byTrigger, trial } from '../../support/phase4a/db.ts';
import { count, insert, seedAsset, still } from '../../support/phase4a/seeds.ts';

let h: Harness;
let g: Gate;
let s: Scene;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await inventoryGate(h);
  s = await scene(h);
});
afterAll(async () => {
  await h?.close();
});

const rates = (asset: string) => count(h, 'SELECT 1 FROM inventory.asset_rates WHERE asset_id = $1', [asset]);
const costs = (asset: string) => count(h, 'SELECT 1 FROM inventory.asset_purchase_costs WHERE asset_id = $1', [asset]);

describe('G4a-28 who keeps the register', () => {
  it('G4a-28: a manager creates, edits, re-rates, prices and retires nothing', async () => {
    const asset = await makeAsset(g, s.c1);
    await still(h, s.companyId, async () => {
      refused(await apost(g, s.p1, '/', assetBody()), 'FORBIDDEN', 'create');
      refused(await apatch(g, s.p1, `/${asset}`, { name: 'x' }), 'FORBIDDEN', 'edit');
      refused(await apost(g, s.p1, `/${asset}/rate`, { costModel: 'per_use', costRate: '1.00' }), 'FORBIDDEN', 'rate');
      refused(await apost(g, s.p1, `/${asset}/purchase-cost`, { purchaseCost: '1.00' }), 'FORBIDDEN', 'purchase cost');
      refused(await retire(g, s.p1, asset), 'FORBIDDEN', 'retire');
    });
  });

  it('G4a-28: the CEO’s edit is saved, and one value set twice is one row', async () => {
    const asset = await makeAsset(g, s.c1, { purchaseCost: '100.00', serialNumber: 'S-1' });
    const edited = sent(await apatch(g, s.c1, `/${asset}`, { name: 'Renamed', serialNumber: 'S-2' }), 200);
    expect([edited.name, edited.serialNumber]).toEqual(['Renamed', 'S-2']);
    for (const again of [1, 2]) {
      const rated = sent(await apost(g, s.c1, `/${asset}/rate`, { costModel: 'per_use', costRate: '6.00' }), 200, `rate ${again}`);
      expect([rated.rate.costModel, rated.rate.costRate, rated.rate.setBy.userId]).toEqual(['per_use', '6.00', s.ceo.userId]);
      const priced = sent(await apost(g, s.c1, `/${asset}/purchase-cost`, { purchaseCost: '150.00' }), 200, `cost ${again}`);
      expect(priced.purchaseCost.purchaseCost).toBe('150.00');
    }
    expect([await rates(asset), await costs(asset)]).toEqual([2, 2]);
  });

  it('G4a-28: an asset with no rate is refused at commit', async () => {
    const id = randomUUID();
    const row = { company_id: s.companyId, asset_id: id, name: 'n', asset_type: 'security_equipment', created_by: s.ceo.userId };
    broke(await atEnd(h, (c) => insert(c, 'inventory.assets', row)), '42501', 'assets_rate_present');
    const rated = await atEnd(h, async (c) => {
      await insert(c, 'inventory.assets', row);
      await insert(c, 'inventory.asset_rates', { company_id: s.companyId, rate_id: randomUUID(), asset_id: id, cost_model: 'per_hour', cost_rate: '1', currency: 'GBP', set_by: s.ceo.userId });
    });
    expect(rated, 'the twin').toEqual({ ok: true });
  });
});

describe('G4a-30 one open assignment', () => {
  it('G4a-30: the owner inserts no second one', async () => {
    const { assetId } = await seedAsset(h, s, { target: { jobId: s.j1 } });
    const row = { company_id: s.companyId, assignment_id: randomUUID(), asset_id: assetId, target_type: 'job', job_id: s.j2, assigned_by: s.ceo.userId };
    broke(await trial(h, (c) => insert(c, 'inventory.asset_assignments', row)), '23505', 'asset_assignments_open_key');
  });
});

describe('G4a-35 retirement is final (Inv 32)', () => {
  it('G4a-35: an assigned asset is not retired; one in maintenance is, and its record completed', async () => {
    const held = await seedAsset(h, s, { target: { jobId: s.j1 } });
    await still(h, s.companyId, async () => refused(await retire(g, s.c1, held.assetId), 'ASSIGNMENT_OPEN'));
    const broken = await seedAsset(h, s, { status: 'maintenance' });
    expect(sent(await retire(g, s.c1, broken.assetId), 200)).toMatchObject({ status: 'retired', openMaintenance: null });
    expect(await count(h, 'SELECT 1 FROM inventory.asset_maintenance WHERE asset_id = $1 AND completed_at IS NOT NULL', [broken.assetId])).toBe(1);
  });

  it('G4a-35: every new change to a retired asset is refused, every repeat answers, and the owner changes nothing', async () => {
    const asset = await makeAsset(g, s.c1, { name: 'Old', purchaseCost: '10.00', costRate: '4.50' });
    sent(await retire(g, s.c1, asset), 200);
    await still(h, s.companyId, async () => {
      refused(await apatch(g, s.c1, `/${asset}`, { name: 'New' }), 'ASSET_RETIRED', 'edit');
      refused(await apost(g, s.c1, `/${asset}/rate`, { costModel: 'per_hour', costRate: '5.00' }), 'ASSET_RETIRED', 'rate');
      refused(await apost(g, s.c1, `/${asset}/purchase-cost`, { purchaseCost: '11.00' }), 'ASSET_RETIRED', 'purchase');
      refused(await apost(g, s.c1, `/${asset}/assignments`, assignment({ jobId: s.j1 })), 'ASSET_RETIRED', 'assign');
      refused(await maintain(g, s.c1, asset), 'ASSET_RETIRED', 'maintain');
      sent(await retire(g, s.c1, asset), 200, 'retired again');
      sent(await apost(g, s.c1, `/${asset}/rate`, { costModel: 'per_hour', costRate: '4.50' }), 200, 'the rate in force');
      sent(await apost(g, s.c1, `/${asset}/purchase-cost`, { purchaseCost: '10.00' }), 200, 'the cost in force');
      sent(await apatch(g, s.c1, `/${asset}`, { name: 'Old' }), 200, 'the same edit');
    });
    byTrigger(await trial(h, (c) => c.query(`UPDATE inventory.assets SET name = 'x' WHERE asset_id = $1`, [asset])), 'assets_enforce_rules');
  });

  it('G4a-35: the van an asset is kept in is deactivated, and the asset says so', async () => {
    await makeLocation(g, s.c1, { locationId: randomUUID(), type: 'depot', name: 'd' });
    const van = await makeLocation(g, s.c1, vanBody());
    const asset = await makeAsset(g, s.c1, { locationId: van });
    expect((await readAsset(g, s.p1, asset)).locationInactive).toBe(false);
    sent(await post(g, s.c1, `/locations/${van}/deactivate`), 200);
    expect(await readAsset(g, s.p1, asset)).toMatchObject({ locationId: van, locationInactive: true });
  });
});

describe('G4a-36 status and rows agree', () => {
  it('G4a-36: `assigned` with no open row, `available` with one, `maintenance` with no record: refused at commit', async () => {
    const free = (await seedAsset(h, s)).assetId;
    const held = (await seedAsset(h, s, { target: { jobId: s.j1 } })).assetId;
    const set = (asset: string, status: string) => atEnd(h, (c) => c.query('UPDATE inventory.assets SET status = $2 WHERE asset_id = $1', [asset, status]));
    broke(await set(free, 'assigned'), '42501', 'assets_status_pairing', 'assigned, no row');
    broke(await set(held, 'available'), '42501', 'assets_status_pairing', 'available, with one');
    broke(await set(free, 'maintenance'), '42501', 'assets_status_pairing', 'maintenance, no record');
  });
});

describe('G4a-68 history is not rewritten', () => {
  it('G4a-68: an ended assignment, a completed record, and an assignment on an asset in maintenance', async () => {
    const asset = await makeAsset(g, s.c1);
    const id = await assign(g, s.c1, asset, { jobId: s.j1 });
    sent(await endIt(g, s.c1, asset, id), 200);
    const maintenanceId = randomUUID();
    sent(await maintain(g, s.c1, asset, { maintenanceId }), 201);
    const second = { company_id: s.companyId, assignment_id: randomUUID(), asset_id: asset, target_type: 'job', job_id: s.j1, assigned_by: s.ceo.userId };
    byTrigger(await trial(h, (c) => insert(c, 'inventory.asset_assignments', second)), 'asset_assignments_insert_rule');
    sent(await complete(g, s.c1, asset, maintenanceId, { notes: 'done' }), 200);
    byTrigger(await trial(h, (c) => c.query(`UPDATE inventory.asset_assignments SET end_reason = 'moved' WHERE assignment_id = $1`, [id])), 'asset_assignments_enforce_rules');
    byTrigger(await trial(h, (c) => c.query(`UPDATE inventory.asset_maintenance SET completion_notes = 'x' WHERE maintenance_id = $1`, [maintenanceId])), 'asset_maintenance_enforce_rules');
  });
});
