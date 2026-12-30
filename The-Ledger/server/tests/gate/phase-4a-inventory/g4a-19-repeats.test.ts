/** Phase 4a gate, part 4a.1: repeats, held races on costs and places, and the audit (spec 9.2: G4a-19, 20, 22, 71). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { seedSite } from '../../support/phase3/part-1.ts';
import {
  depotBody, get, inventoryGate, itemBody, makeItem, makeLocation, move, patch, post, receipt, refused, replenish, scene, sent, stocked,
  storeBody, tokenFor, vanBody, writeOff, type Body, type Scene,
} from '../../support/phase4a/app.ts';
import { holdRowLock, pauseOn, started, waitForLockWaiters } from '../../support/phase4a/races.ts';
import { count, level, still, sumsHold } from '../../support/phase4a/seeds.ts';
import { withAuditInsertRevoked } from '../../support/unit-helpers.ts';
import { seedUser } from '../../support/users.ts';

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

const extraCeo = async (s: Scene) => tokenFor(h, await seedUser(h, { companyId: s.companyId, role: 'ceo' }));
const outcome = (r: { status: number; body: any }) => `${r.status} ${r.body.error?.code ?? ''}`.trim();

describe('G4a-19 the same command again', () => {
  it('G4a-19: each create and movement resent answers 200 and writes nothing', async () => {
    const s = await scene(h);
    const st = await stocked(g, s);
    const bodies: Array<[string, Body]> = [
      ['/items', itemBody()], ['/locations', vanBody()], ['/replenishments', receipt(st.itemId, st.depot, '2', { note: 'n' })],
      ['/transfers', move(st.itemId, st.depot, st.van, '1')], ['/write-offs', writeOff(st.itemId, st.depot, '1')],
    ];
    for (const [path, body] of bodies) {
      const first = sent(await post(g, s.c1, path, body), 201, path);
      await still(h, s.companyId, async () => {
        const again = sent(await post(g, s.c1, path, body), 200, `${path} again`);
        expect(again).toEqual(first);
      });
    }
    await sumsHold(h, s.companyId);
  });

  it('G4a-19: a changed movement or another sender is ID_IN_USE; a changed item or location answers the row as it is', async () => {
    const s = await scene(h);
    const st = await stocked(g, s);
    const c2 = await extraCeo(s);
    const item = itemBody({ name: 'As made' });
    const van = vanBody({ name: 'As made' });
    // Every site of the scene has its store already.
    const store = storeBody(await seedSite(h, s.companyId, s.clientId, s.ceo.userId, { assignedPmId: s.pm1.userId }));
    const got = receipt(st.itemId, st.depot, '2', { note: 'n' });
    const moved = move(st.itemId, st.depot, st.van, '1');
    const lost = writeOff(st.itemId, st.depot, '1');
    for (const [path, body] of [['/items', item], ['/locations', van], ['/locations', store], ['/replenishments', got], ['/transfers', moved], ['/write-offs', lost]] as const) {
      sent(await post(g, s.c1, path, body), 201, path);
    }
    await still(h, s.companyId, async () => {
      for (const change of [{ quantity: '3' }, { note: 'other' }, { locationId: st.van }, { unitCost: '9.0000' }]) {
        refused(await post(g, s.c1, '/replenishments', { ...got, ...change }), 'ID_IN_USE', `receipt ${Object.keys(change)}`);
      }
      refused(await post(g, s.c1, '/transfers', { ...moved, quantity: '2' }), 'ID_IN_USE', 'transfer quantity');
      refused(await post(g, s.c1, '/transfers', { ...moved, toLocationId: st.store1 }), 'ID_IN_USE', 'transfer place');
      refused(await post(g, s.c1, '/write-offs', { ...lost, reason: 'another reason' }), 'ID_IN_USE', 'reason');
      refused(await post(g, s.c1, '/write-offs', { ...got, note: undefined, reason: 'n', unitCost: undefined, updateCatalogueCost: undefined }), 'ID_IN_USE', 'a receipt’s id as a write-off');
      for (const [path, body] of [['/items', item], ['/locations', van], ['/replenishments', got], ['/transfers', moved], ['/write-offs', lost]] as const) {
        refused(await post(g, c2, path, body), 'ID_IN_USE', `another sender ${path}`);
      }
      refused(await post(g, s.c1, '/locations', { ...store, siteId: s.s2 }), 'ID_IN_USE', 'another site');
      refused(await post(g, s.c1, '/locations', { ...van, type: 'depot', holderWorkerId: undefined }), 'ID_IN_USE', 'another type');
      expect(sent(await post(g, s.c1, '/items', { ...item, name: 'Other', unitCost: '8.0000' }), 200).name).toBe('As made');
      expect(sent(await post(g, s.c1, '/locations', { ...van, name: 'Other' }), 200).name).toBe('As made');
      sent(await post(g, s.c1, '/replenishments', { ...got, updateCatalogueCost: true }), 200, 'only the flag');
    });
    expect((await get(g, s.c1, `/items/${st.itemId}/costs`)).body.data).toHaveLength(1);
    await sumsHold(h, s.companyId);
  });

  it('G4a-19: two copies of one create and of one receipt at once answer 201 and 200, with one row', async () => {
    const s = await scene(h);
    const st = await stocked(g, s);
    for (const [path, body, id, table] of [
      ['/items', itemBody(), 'itemId', 'stock_items WHERE stock_item_id'],
      ['/replenishments', receipt(st.itemId, st.depot, '2'), 'movementId', 'stock_movements WHERE movement_id'],
    ] as const) {
      const answers = await Promise.all([post(g, s.c1, path, body), post(g, s.c1, path, body)]);
      expect(answers.map((r) => r.status).sort(), path).toEqual([200, 201]);
      expect(await count(h, `SELECT 1 FROM inventory.${table} = $1`, [(body as Body)[id]])).toBe(1);
    }
    expect(await level(h, s.companyId, st.itemId, st.depot)).toBe(12);
    await sumsHold(h, s.companyId);
  });
});

describe('G4a-20 cost changes queue on the item', () => {
  const history = async (item: string) =>
    (await h.ownerQuery<{ c: string }>('SELECT unit_cost::text AS c FROM inventory.stock_item_costs WHERE stock_item_id = $1 ORDER BY set_at', [item])).rows.map((r) => r.c);
  /** Both are held at `lock` (a place comes after the item in 4.13), then let go: the second must see the first. */
  async function heldAt(lock: string, values: unknown[], a: () => PromiseLike<any>, b: () => PromiseLike<any>) {
    const held = await holdRowLock(h, lock, values);
    let both;
    try {
      both = [started(a()), started(b())];
      await waitForLockWaiters(h, 2);
    } finally {
      await held.release();
    }
    return (await Promise.all(both.map((x) => x.answer))).map(outcome);
  }
  const ITEM = 'SELECT 1 FROM inventory.stock_items WHERE stock_item_id = $1 FOR NO KEY UPDATE';
  const PLACE = 'SELECT 1 FROM inventory.stock_locations WHERE location_id = $1 FOR NO KEY UPDATE';

  it('G4a-20 (L): two cost changes held together are both kept in order, and one value twice is one row', async () => {
    const s = await scene(h);
    const st = await stocked(g, s, '0');
    const item = st.itemId;
    const cost = (token: string, unitCost: string) => () => post(g, token, `/items/${item}/cost`, { unitCost });
    expect(await heldAt(ITEM, [item], cost(s.c1, '3.0000'), cost(s.p1, '4.0000'))).toEqual(['200', '200']);
    expect((await history(item)).slice(1).sort()).toEqual(['3.0000', '4.0000']);
    expect(await heldAt(ITEM, [item], cost(s.c1, '5.0000'), cost(s.p1, '5.0000'))).toEqual(['200', '200']);
    expect((await history(item)).slice(3)).toEqual(['5.0000']);
  });

  it('G4a-20 (L): two receipts that update the catalogue to one new cost write one cost row', async () => {
    const s = await scene(h);
    const st = await stocked(g, s, '0');
    const got = (place: string) => receipt(st.itemId, place, '1', { unitCost: '7.0000', updateCatalogueCost: true });
    // Two places, so that no level queues them: only the item can. The first is held as it writes the new cost.
    const pause = await pauseOn(h, 'stock_item_costs', 'INSERT', 'true');
    let both;
    try {
      const first = started(post(g, s.c1, '/replenishments', got(st.depot)));
      await waitForLockWaiters(h, 1);
      const second = started(post(g, s.p1, '/replenishments', got(st.van)));
      await waitForLockWaiters(h, 2);
      both = [first, second];
    } finally {
      await pause.release();
    }
    expect((await Promise.all(both.map((x) => x.answer))).map(outcome)).toEqual(['201', '201']);
    expect(await history(st.itemId)).toEqual(['2.5000', '7.0000']);
    await sumsHold(h, s.companyId);
  });

  it('G4a-20 (L): a cost change against a receipt with the same new cost writes one cost row', async () => {
    const s = await scene(h);
    const st = await stocked(g, s, '0');
    expect(await heldAt(PLACE, [st.depot],
      () => post(g, s.c1, '/replenishments', receipt(st.itemId, st.depot, '1', { unitCost: '6.0000', updateCatalogueCost: true })),
      async () => {
        await waitForLockWaiters(h, 1);
        return post(g, s.p1, `/items/${st.itemId}/cost`, { unitCost: '6.0000' });
      },
    )).toEqual(['201', '200']);
    expect(await history(st.itemId)).toEqual(['2.5000', '6.0000']);
  });
});

describe('G4a-22 no movement without its audit entry', () => {
  it('G4a-22: with the audit append failing, a transfer leaves no movement, level, cost or event', async () => {
    const s = await scene(h);
    const st = await stocked(g, s);
    const body = move(st.itemId, st.depot, st.van, '3');
    await still(h, s.companyId, async () => {
      const res = await withAuditInsertRevoked(h, async () => post(g, s.c1, '/transfers', body));
      expect([res.status >= 500, res.body.data]).toEqual([true, undefined]);
    });
    sent(await post(g, s.c1, '/transfers', body), 201, 'the twin');
    await sumsHold(h, s.companyId);
  });
});

describe('G4a-71 a place or an item closed while a movement is on its way', () => {
  /** `first` is paused at one of its writes, its locks taken; `second` queues behind it. */
  async function order(pauseAt: [string, 'INSERT' | 'UPDATE', string], first: () => PromiseLike<any>, second: () => PromiseLike<any>) {
    const pause = await pauseOn(h, ...pauseAt);
    let both;
    try {
      const one = started(first());
      await waitForLockWaiters(h, 1);
      const two = started(second());
      await waitForLockWaiters(h, 2);
      both = [one, two];
    } finally {
      await pause.release();
    }
    return (await Promise.all(both.map((x) => x.answer))).map(outcome);
  }
  const emptyVan = async (s: Scene) => {
    const st = await stocked(g, s);
    const van = await makeLocation(g, s.c1, vanBody());
    return { st, van };
  };
  const stranded = (s: Scene) =>
    count(h, `SELECT 1 FROM inventory.stock_levels l JOIN inventory.stock_locations p USING (company_id, location_id)
              WHERE l.company_id = $1 AND p.status = 'inactive' AND l.quantity_available <> 0`, [s.companyId]);

  it('G4a-71 (L): the transfer first: the deactivation waits and sees the stock', async () => {
    const s = await scene(h);
    const { st, van } = await emptyVan(s);
    expect(await order(
      ['stock_movements', 'INSERT', `NEW.kind = 'transfer_in' OR NEW.kind = 'transfer_out'`],
      () => post(g, s.c1, '/transfers', move(st.itemId, st.depot, van, '1')),
      () => post(g, s.p1, `/locations/${van}/deactivate`),
    )).toEqual(['201', '409 LOCATION_HOLDS_STOCK']);
    expect(await stranded(s)).toBe(0);
    await sumsHold(h, s.companyId);
  });

  it('G4a-71 (L): the deactivation first: the transfer waits and sees the place closed', async () => {
    const s = await scene(h);
    const { st, van } = await emptyVan(s);
    expect(await order(
      ['stock_locations', 'UPDATE', `NEW.status = 'inactive'`],
      () => post(g, s.p1, `/locations/${van}/deactivate`),
      () => post(g, s.c1, '/transfers', move(st.itemId, st.depot, van, '1')),
    )).toEqual(['200', '422 LOCATION_INACTIVE']);
    expect(await stranded(s)).toBe(0);
    await sumsHold(h, s.companyId);
  });

  const lateCosts = (item: string) =>
    count(h, `SELECT 1 FROM inventory.stock_item_costs c JOIN inventory.stock_items i USING (company_id, stock_item_id)
              WHERE c.stock_item_id = $1 AND c.set_at > i.discontinued_at`, [item]);
  const update = (s: Scene, item: string, depot: string) =>
    post(g, s.c1, '/replenishments', receipt(item, depot, '1', { unitCost: '9.0000', updateCatalogueCost: true }));

  it('G4a-71 (L): the receipt first: the discontinuation waits, and the cost row is from before it', async () => {
    const s = await scene(h);
    const st = await stocked(g, s);
    expect(await order(
      ['stock_movements', 'INSERT', `NEW.kind = 'replenishment'`],
      () => update(s, st.itemId, st.depot),
      () => post(g, s.p1, `/items/${st.itemId}/discontinue`),
    )).toEqual(['201', '200']);
    expect(await lateCosts(st.itemId)).toBe(0);
  });

  it('G4a-71 (L): the discontinuation first: the receipt waits and is ITEM_DISCONTINUED', async () => {
    const s = await scene(h);
    const st = await stocked(g, s);
    expect(await order(
      ['stock_items', 'UPDATE', `NEW.status = 'discontinued'`],
      () => post(g, s.p1, `/items/${st.itemId}/discontinue`),
      () => update(s, st.itemId, st.depot),
    )).toEqual(['200', '422 ITEM_DISCONTINUED']);
    expect((await get(g, s.c1, `/items/${st.itemId}/costs`)).body.data).toHaveLength(1);
    expect([(await patch(g, s.c1, `/items/${st.itemId}`, { name: 'x' })).status, (await replenish(g, s.c1, st.itemId, st.depot, '1')).kind]).toEqual([422, 'replenishment']);
    await makeItem(g, s.c1);
    await makeLocation(g, s.c1, depotBody({ locationId: randomUUID() }));
    await sumsHold(h, s.companyId);
  });
});
