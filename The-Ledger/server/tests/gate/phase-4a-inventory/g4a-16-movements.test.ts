/** Phase 4a gate, part 4a.1: costs, receipts, transfers, write-offs and limits (spec 9.2: G4a-16, 17, 18, 25; 4.2). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Gate } from '../../support/phase2/http.ts';
import {
  archiveSite, ask, get, inventoryGate, makeItem, makeLocation, move, post, receipt, refused, replenish, scene, sent, stocked, tokenFor,
  vanBody, writeOff, type Body, type Scene,
} from '../../support/phase4a/app.ts';
import { goneAsFarAsItCan, holdRowLock, pauseOn, started, waitForLockWaiters } from '../../support/phase4a/races.ts';
import { level, seedMovement, still, sumsHold } from '../../support/phase4a/seeds.ts';
import { auditEntries } from '../../support/phase3/part-1.ts';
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

const costs = async (s: Scene, item: string): Promise<string[]> =>
  sent(await get(g, s.c1, `/items/${item}/costs`), 200).map((r: Body) => r.unitCost as string);
const audited = async (s: Scene, type: string) => (await auditEntries(h, s.companyId, { type })).length;
const extraCeo = async (s: Scene) => tokenFor(h, await seedUser(h, { companyId: s.companyId, role: 'ceo' }));
const outcome = (r: { status: number; body: any }) => `${r.status} ${r.body.error?.code ?? ''}`.trim();

describe('G4a-16 the cost history grows only on change', () => {
  it('G4a-16: the same cost writes nothing; a receipt that updates the catalogue writes both entries only when it differs', async () => {
    const s = await scene(h);
    const st = await stocked(g, s, '0');
    const item = st.itemId;
    await still(h, s.companyId, async () => sent(await post(g, s.c1, `/items/${item}/cost`, { unitCost: '2.5000' }), 200));
    expect(sent(await post(g, s.c1, `/items/${item}/cost`, { unitCost: '3.1000' }), 200).unitCost).toBe('3.1000');
    await still(h, s.companyId, async () => sent(await post(g, s.p1, `/items/${item}/cost`, { unitCost: '3.1' }), 200, 'the same amount'));
    expect(await costs(s, item)).toEqual(['3.1000', '2.5000']);
    expect(await audited(s, 'stock_item_cost_changed')).toBe(1);
    await replenish(g, s.c1, item, st.depot, '1', { unitCost: '4.0000' });
    expect(await costs(s, item), 'without the flag').toEqual(['3.1000', '2.5000']);
    await replenish(g, s.c1, item, st.depot, '1', { unitCost: '3.1000', updateCatalogueCost: true });
    expect([await costs(s, item), await audited(s, 'stock_item_cost_changed'), await audited(s, 'stock_replenishment_recorded')])
      .toEqual([['3.1000', '2.5000'], 1, 2]);
    await replenish(g, s.c1, item, st.depot, '1', { unitCost: '5.0000', updateCatalogueCost: true });
    expect([await costs(s, item), await audited(s, 'stock_item_cost_changed'), await audited(s, 'stock_replenishment_recorded')])
      .toEqual([['5.0000', '3.1000', '2.5000'], 2, 3]);
    await sumsHold(h, s.companyId);
  });
});

describe('G4a-17 receipts into what is closed', () => {
  it('G4a-17: a discontinued item is received, but its catalogue cost is not updated; a write-off made by mistake is undone', async () => {
    const s = await scene(h);
    const st = await stocked(g, s);
    sent(await post(g, s.c1, `/items/${st.itemId}/discontinue`), 200);
    await still(h, s.companyId, async () =>
      refused(await post(g, s.c1, '/replenishments', receipt(st.itemId, st.depot, '1', { updateCatalogueCost: true, unitCost: '9.0000' })), 'ITEM_DISCONTINUED'));
    await replenish(g, s.c1, st.itemId, st.depot, '1');
    sent(await post(g, s.c1, '/write-offs', writeOff(st.itemId, st.depot, '11')), 201, 'written off by mistake');
    await replenish(g, s.c1, st.itemId, st.depot, '11');
    expect(await level(h, s.companyId, st.itemId, st.depot)).toBe(11);
    await sumsHold(h, s.companyId);
  });

  it('G4a-17: an inactive location and an archived site’s store take nothing at 0, and at −5 take 5 but not 6', async () => {
    const s = await scene(h);
    const st = await stocked(g, s);
    const van = await makeLocation(g, s.c1, vanBody());
    const twin = await makeLocation(g, s.c1, vanBody());
    for (const id of [van, twin]) sent(await post(g, s.c1, `/locations/${id}/deactivate`), 200);
    await archiveSite(h, s, s.s1);
    await archiveSite(h, s, s.s2);
    const closed = [[van, 'LOCATION_INACTIVE'], [st.store1, 'SITE_ARCHIVED']] as const;
    await still(h, s.companyId, async () => {
      for (const [place, code] of closed) {
        refused(await post(g, s.c1, '/replenishments', receipt(st.itemId, place, '1')), code, 'at 0');
        refused(await post(g, s.c1, '/transfers', move(st.itemId, st.depot, place, '1')), code, 'a transfer at 0');
      }
    });
    // Late usage takes a closed place below zero.
    for (const place of [van, twin, st.store1, st.store2]) await seedMovement(h, s, { itemId: st.itemId, locationId: place, quantity: '-5' });
    await still(h, s.companyId, async () => {
      for (const [place, code] of closed) {
        refused(await post(g, s.c1, '/replenishments', receipt(st.itemId, place, '6', { note: 'n' })), code, '6 at −5');
        refused(await post(g, s.c1, '/transfers', move(st.itemId, st.depot, place, '6')), code, 'a transfer of 6 at −5');
        refused(await post(g, s.c1, '/replenishments', receipt(st.itemId, place, '5')), 'VALIDATION_ERROR', 'no note below 0');
      }
    });
    for (const [place] of closed) await replenish(g, s.c1, st.itemId, place, '5', { note: 'found' });
    for (const place of [twin, st.store2]) sent(await post(g, s.c1, '/transfers', move(st.itemId, st.depot, place, '5')), 201, 'a transfer in of 5, no note');
    for (const place of [van, twin, st.store1, st.store2]) expect(await level(h, s.companyId, st.itemId, place)).toBe(0);
    await sumsHold(h, s.companyId);
  });

  it('G4a-17: a receipt at cost 0, or at a level below 0, needs a note; a transfer in does not', async () => {
    const s = await scene(h);
    const st = await stocked(g, s);
    await still(h, s.companyId, async () => refused(await post(g, s.c1, '/replenishments', receipt(st.itemId, st.van, '1', { unitCost: '0' })), 'VALIDATION_ERROR'));
    await replenish(g, s.c1, st.itemId, st.van, '1', { unitCost: '0', note: 'free sample' });
    await seedMovement(h, s, { itemId: st.itemId, locationId: st.store1, quantity: '-3' });
    await still(h, s.companyId, async () => refused(await post(g, s.c1, '/replenishments', receipt(st.itemId, st.store1, '1')), 'VALIDATION_ERROR'));
    sent(await post(g, s.c1, '/transfers', move(st.itemId, st.depot, st.store1, '1')), 201);
    await replenish(g, s.c1, st.itemId, st.store1, '1', { note: 'counted' });
    await sumsHold(h, s.companyId);
  });
});

describe('G4a-18 nobody takes what is not there', () => {
  it('G4a-18: more than the level, from a level never held, with no reason, or to the same place', async () => {
    const s = await scene(h);
    const st = await stocked(g, s);
    await still(h, s.companyId, async () => {
      refused(await post(g, s.c1, '/transfers', move(st.itemId, st.depot, st.van, '10.001')), 'INSUFFICIENT_STOCK');
      refused(await post(g, s.c1, '/transfers', move(st.itemId, st.van, st.depot, '1')), 'INSUFFICIENT_STOCK', 'never held');
      refused(await post(g, s.c1, '/write-offs', writeOff(st.itemId, st.depot, '11')), 'INSUFFICIENT_STOCK');
      refused(await post(g, s.c1, '/write-offs', writeOff(st.itemId, st.van, '1')), 'INSUFFICIENT_STOCK', 'never held');
      refused(await post(g, s.c1, '/write-offs', writeOff(st.itemId, st.depot, '1', { reason: undefined })), 'VALIDATION_ERROR', 'no reason');
      refused(await post(g, s.c1, '/write-offs', writeOff(st.itemId, st.depot, '1', { reason: '' })), 'VALIDATION_ERROR', 'empty reason');
      refused(await post(g, s.c1, '/transfers', move(st.itemId, st.depot, st.depot, '1')), 'VALIDATION_ERROR', 'the same place');
    });
    sent(await post(g, s.c1, '/transfers', move(st.itemId, st.depot, st.van, '10')), 201, 'all of it');
    sent(await post(g, s.c1, '/write-offs', writeOff(st.itemId, st.van, '10')), 201);
    await sumsHold(h, s.companyId);
  });

  /** Both are held before they read the level, then let go: a check made before the level lock would pass both. */
  async function twoAtOnce(s: Scene, item: string, place: string, a: () => PromiseLike<any>, b: () => PromiseLike<any>) {
    const held = await holdRowLock(
      h, 'SELECT 1 FROM inventory.stock_levels WHERE company_id = $1 AND stock_item_id = $2 AND location_id = $3 FOR NO KEY UPDATE', [s.companyId, item, place],
    );
    let both;
    try {
      both = [started(a()), started(b())];
      await waitForLockWaiters(h, 2);
    } finally {
      await held.release();
    }
    return (await Promise.all(both.map((x) => x.answer))).map(outcome).sort();
  }

  it('G4a-18 (L): of two transfers of the last units one succeeds, and of two write-offs one', async () => {
    const s = await scene(h);
    const st = await stocked(g, s);
    const c2 = await extraCeo(s);
    expect(await twoAtOnce(s, st.itemId, st.depot,
      () => post(g, s.c1, '/transfers', move(st.itemId, st.depot, st.van, '10')),
      () => post(g, s.p1, '/transfers', move(st.itemId, st.depot, st.store1, '10')),
    )).toEqual(['201', '409 INSUFFICIENT_STOCK']);
    await replenish(g, s.c1, st.itemId, st.depot, '4');
    expect(await twoAtOnce(s, st.itemId, st.depot,
      () => post(g, s.c1, '/write-offs', writeOff(st.itemId, st.depot, '4')),
      () => post(g, c2, '/write-offs', writeOff(st.itemId, st.depot, '4')),
    )).toEqual(['201', '409 INSUFFICIENT_STOCK']);
    await sumsHold(h, s.companyId);
  });

  it('G4a-18 (L): opposite transfers at once both finish', async () => {
    const s = await scene(h);
    const st = await stocked(g, s);
    sent(await post(g, s.c1, '/transfers', move(st.itemId, st.depot, st.van, '5')), 201);
    const held = await holdRowLock(h, 'SELECT 1 FROM inventory.stock_items WHERE stock_item_id = $1 FOR NO KEY UPDATE', [st.itemId]);
    let both;
    try {
      both = [started(post(g, s.c1, '/transfers', move(st.itemId, st.depot, st.van, '1'))), started(post(g, s.p1, '/transfers', move(st.itemId, st.van, st.depot, '2')))];
      await waitForLockWaiters(h, 2);
    } finally {
      await held.release();
    }
    expect((await Promise.all(both.map((x) => x.answer))).map(outcome)).toEqual(['201', '201']);
    expect([await level(h, s.companyId, st.itemId, st.depot), await level(h, s.companyId, st.itemId, st.van)]).toEqual([6, 4]);
    await sumsHold(h, s.companyId);
  });

  it('G4a-18 (L): with level A missing, B→A held after its check, a receipt at A and A→B all finish', async () => {
    const s = await scene(h);
    const [a, b] = [randomUUID(), randomUUID()].sort() as [string, string];
    await makeLocation(g, s.c1, { locationId: b, type: 'depot', name: 'B' });
    await makeLocation(g, s.c1, { locationId: a, type: 'vehicle', name: 'A' });
    const item = await makeItem(g, s.c1);
    await replenish(g, s.c1, item, b, '10');
    const c2 = await extraCeo(s);
    // B→A alone inserts a transfer in at A: it waits there, its locks taken and its level checked, nothing written.
    const pause = await pauseOn(h, 'stock_movements', 'INSERT', `NEW.kind = 'transfer_in' AND NEW.location_id = '${a}'`);
    let all;
    try {
      const back = started(post(g, s.c1, '/transfers', move(item, b, a, '3')));
      await waitForLockWaiters(h, 1);
      const receiptAtA = started(post(g, c2, '/replenishments', receipt(item, a, '5')));
      await goneAsFarAsItCan(h, receiptAtA, 2);
      const forth = started(post(g, s.p1, '/transfers', move(item, a, b, '2')));
      await goneAsFarAsItCan(h, forth, receiptAtA.settled() ? 2 : 3);
      all = [back, receiptAtA, forth];
    } finally {
      await pause.release();
    }
    expect((await Promise.all(all.map((x) => x.answer))).map(outcome)).toEqual(['201', '201', '201']);
    expect([await level(h, s.companyId, item, a), await level(h, s.companyId, item, b)]).toEqual([6, 9]);
    await sumsHold(h, s.companyId);
  });
});

describe('G4a-25 quantities', () => {
  it('G4a-25: 0, a negative, four decimals, above the width and a number are 400 in every movement and request', async () => {
    const s = await scene(h);
    const st = await stocked(g, s);
    const bodies: Array<[string, (q: unknown) => Body, string]> = [
      ['/replenishments', (q) => ({ ...receipt(st.itemId, st.depot, '1'), quantity: q }), s.c1],
      ['/transfers', (q) => ({ ...move(st.itemId, st.depot, st.van, '1'), quantity: q }), s.c1],
      ['/write-offs', (q) => ({ ...writeOff(st.itemId, st.depot, '1'), quantity: q }), s.c1],
      ['/write-off-requests', (q) => ({ ...ask(st.itemId, st.depot, '1'), quantity: q }), s.p1],
    ];
    await still(h, s.companyId, async () => {
      for (const [path, body, token] of bodies) {
        for (const quantity of ['0', '-1', '1.0001', '1000000000', 1, '1e3', 'ten', '']) {
          refused(await post(g, token, path, body(quantity)), 'VALIDATION_ERROR', `${path} ${JSON.stringify(quantity)}`);
        }
      }
    });
    await replenish(g, s.c1, st.itemId, st.depot, '999999999.999');
    await replenish(g, s.c1, st.itemId, st.depot, '0.001');
    await sumsHold(h, s.companyId);
  });
});
