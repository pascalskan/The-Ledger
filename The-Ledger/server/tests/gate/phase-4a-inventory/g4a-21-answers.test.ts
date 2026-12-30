/** Phase 4a gate: what 1.0.3 adds to the answers (spec 3.12, 3.10, 4.13, 6.3): rows of G4a-13, 18, 24, 34, 39, 89, 93, 94. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import type { Gate } from '../../support/phase2/http.ts';
import {
  aget, apost, assetBody, assign, complete, depotBody, endIt, get, inventoryGate, maintain, makeAsset, makeItem, makeLocation, move,
  newAssetAsk, outcome, pages, post, rateAsk, replenish, scene, sent, stocked, type Scene,
} from '../../support/phase4a/app.ts';
import { approvedFor } from '../../support/phase4a/approved.ts';
import { pauseOn, started } from '../../support/phase4a/races.ts';
import { insert, seedMovement, sumsHold } from '../../support/phase4a/seeds.ts';

let h: Harness;
let g: Gate;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await inventoryGate(h);
});
afterAll(async () => {
  await h?.close();
});

const deactivated = (locationId: string) => h.ownerQuery(`UPDATE inventory.stock_locations SET status = 'inactive' WHERE location_id = $1`, [locationId]);

describe('G4a-24 an item’s total', () => {
  it('G4a-24: `totalQuantity` sums every place, inactive and negative ones included; an item with none is `0.000`', async () => {
    const s = await scene(h);
    const st = await stocked(g, s, '5');
    const spare = await makeLocation(g, s.c1, depotBody({ name: 'Spare' }));
    await seedMovement(h, s, { itemId: st.itemId, locationId: st.store1, quantity: '2.5' });
    await seedMovement(h, s, { itemId: st.itemId, locationId: spare, quantity: '1' });
    await deactivated(spare);
    await seedMovement(h, s, { itemId: st.itemId, locationId: st.van, quantity: '-4', kind: 'writeoff' });
    const bare = await makeItem(g, s.c1, { name: 'Untouched' });
    for (const token of [s.c1, s.p1]) {
      const rows = await pages(g, token, '/items', 1);
      expect([st.itemId, bare].map((id) => rows.find((r) => r.itemId === id)?.totalQuantity)).toEqual(['4.500', '0.000']);
      expect(sent(await get(g, token, `/items/${st.itemId}`), 200).totalQuantity).toBe('4.500');
    }
  });
});

describe('G4a-24, 39, 93 names beside ids', () => {
  it('G4a-24: a movement names its item, unit and place; an asset and a request their place', async () => {
    const s = await scene(h);
    const depot = await makeLocation(g, s.c1, depotBody({ name: 'Named depot' }));
    const itemId = await makeItem(g, s.c1, { name: 'Named item', unit: 'drum' });
    const made = await replenish(g, s.c1, itemId, depot, '1');
    const names = { itemName: 'Named item', unit: 'drum', locationName: 'Named depot' };
    expect(made).toMatchObject(names);
    expect((await pages(g, s.p1, `/movements?itemId=${itemId}`, 5))[0]).toMatchObject(names);

    const placed = assetBody({ locationId: depot });
    expect(sent(await apost(g, s.c1, '/', placed), 201)).toMatchObject({ locationName: 'Named depot' });
    expect(sent(await aget(g, s.p1, `/${placed.assetId}`), 200)).toMatchObject({ locationName: 'Named depot' });
    expect(sent(await aget(g, s.p1, `/${await makeAsset(g, s.c1)}`), 200).locationName).toBeNull();

    const asked = sent(await apost(g, s.p1, '/requests', newAssetAsk({ name: 'Asked saw', locationId: depot })), 201);
    expect(asked).toMatchObject({ name: 'Asked saw', locationName: 'Named depot' });
    const rate = (sent(await aget(g, s.c1, `/${placed.assetId}`), 200)).rate.id;
    expect(sent(await apost(g, s.p1, '/requests', rateAsk(placed.assetId as string, rate)), 201)).toMatchObject({ name: placed.name, locationName: null });
  });
});

describe('G4a-34, 39, 89, 93 the order of lists', () => {
  const walk = async (read: (path: string) => Promise<any>, path: string, id: string): Promise<string[]> => {
    const ids: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const res = await read(`${path}${path.includes('?') ? '&' : '?'}limit=2${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
      sent(res, 200, path);
      ids.push(...res.body.data.map((r: any) => r[id]));
      cursor = res.body.pagination.nextCursor;
      if (cursor === null) return ids;
    }
    throw new Error('gate: pages never ended');
  };

  it('G4a-34, 39: assignment, maintenance and usage histories are newest first over two pages', async () => {
    const s = await scene(h);
    const assetId = await makeAsset(g, s.c1);
    const assigned: string[] = [];
    const repaired: string[] = [];
    const used: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const held = await assign(g, s.c1, assetId, { workerId: s.worker1.userId });
      sent(await endIt(g, s.c1, assetId, held), 200);
      assigned.push(held);
      const maintenanceId = randomUUID();
      sent(await maintain(g, s.c1, assetId, { maintenanceId }), 201);
      sent(await complete(g, s.c1, assetId, maintenanceId), 200);
      repaired.push(maintenanceId);
      const record = randomUUID();
      const row = {
        company_id: s.companyId, equipment_record_id: record, asset_id: assetId, job_id: s.j1, worker_id: s.worker1.userId,
        submission_id: randomUUID(), duration_minutes: 1, recorded_at: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
      };
      await approvedFor(h, row);
      await insert(h, 'inventory.asset_usage', row);
      used.push(record);
    }
    const read = (path: string) => aget(g, s.c1, path);
    expect(await walk(read, `/${assetId}/assignments`, 'assignmentId')).toEqual(assigned.reverse());
    expect(await walk(read, `/${assetId}/maintenance`, 'maintenanceId')).toEqual(repaired.reverse());
    expect(await walk(read, `/${assetId}/usage`, 'equipmentRecordId')).toEqual(used.reverse());
  });

  it('G4a-89, 93: requests are newest first, and the waiting queue oldest first', async () => {
    const s = await scene(h);
    const st = await stocked(g, s);
    const equipment: string[] = [];
    const goods: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const asked = newAssetAsk({ name: `Asked ${i}` });
      sent(await apost(g, s.p1, '/requests', asked), 201);
      equipment.push(asked.requestId as string);
      const requestId = randomUUID();
      const itemId = i === 0 ? st.itemId : await makeItem(g, s.c1, { name: `Queue item ${i}` });
      if (i > 0) await replenish(g, s.c1, itemId, st.depot, '5');
      sent(await post(g, s.p1, '/write-off-requests', { requestId, itemId, locationId: st.depot, quantity: '1', reason: 'Gate reason' }), 201);
      goods.push(requestId);
    }
    for (const token of [s.c1, s.p1]) {
      for (const [read, path, made] of [
        [(p: string) => aget(g, token, p), '/requests', equipment],
        [(p: string) => get(g, token, p), '/write-off-requests', goods],
      ] as const) {
        expect(await walk(read, path, 'requestId'), path).toEqual([...made].reverse());
        expect(await walk(read, `${path}?status=pending`, 'requestId'), `${path} waiting`).toEqual(made);
      }
    }
  });
});

describe('G4a-13, 94 the sentences', () => {
  it('G4a-13: deactivating a place with a level below zero says so', async () => {
    const s = await scene(h);
    const st = await stocked(g, s);
    const spare = await makeLocation(g, s.c1, depotBody({ name: 'Short' }));
    await seedMovement(h, s, { itemId: st.itemId, locationId: spare, quantity: '-1', kind: 'writeoff' });
    const res = await post(g, s.c1, `/locations/${spare}/deactivate`);
    expect([res.status, res.body.error?.code, res.body.error?.message]).toEqual(
      [409, 'LOCATION_HOLDS_STOCK', 'A level here is below zero. Bring it back to zero before closing this location.'],
    );
  });

  it('G4a-94: approving a rate asked against a figure since changed says to decline', async () => {
    const s = await scene(h);
    const body = assetBody();
    const asset = sent(await apost(g, s.c1, '/', body), 201);
    const asked = rateAsk(body.assetId as string, asset.rate.id);
    sent(await apost(g, s.p1, '/requests', asked), 201);
    sent(await apost(g, s.c1, `/${body.assetId}/rate`, { costModel: 'per_hour', costRate: '6.00' }), 200);
    const res = await apost(g, s.c1, `/requests/${asked.requestId}/approve`);
    expect([res.status, res.body.error?.message]).toEqual([409, 'The figure has changed since this was asked. Decline this request.']);
  });
});

describe('G4a-18 two transfers crossing under one id', () => {
  it.each(['one item', 'two items'])('G4a-18 (L): %s: one `201`, one `409 ID_IN_USE`, never `500`', async (kind) => {
    const s = await scene(h);
    const st = await stocked(g, s);
    const other = await makeLocation(g, s.c1, depotBody({ name: 'Other side' }));
    const second = kind === 'one item' ? st.itemId : await makeItem(g, s.c1, { name: 'Second item' });
    await replenish(g, s.c1, st.itemId, st.depot, '3');
    await replenish(g, s.c1, second, other, '3');
    const transferId = randomUUID();
    const pause = await pauseOn(h, 'stock_movements', 'INSERT', 'true');
    const both = [
      started(post(g, s.c1, '/transfers', move(st.itemId, st.depot, other, '1', { transferId }))),
      // Another user's: two of one user's would queue at that user's row, and nothing would cross.
      started(post(g, s.p1, '/transfers', move(second, other, st.depot, '1', { transferId }))),
    ];
    try {
      await waitForLockWaiters(h, 2);
    } finally {
      await pause.release();
    }
    const answers = await Promise.all(both.map((one) => one.answer));
    expect(answers.map((a: any) => outcome(a)).sort()).toEqual(['201', '409 ID_IN_USE']);
    await sumsHold(h, s.companyId);
  });
});
