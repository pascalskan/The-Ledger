/** Phase 4a gate, part 4a.1: depots, stores, vans and items (spec 9.2: G4a-13, 14, 15; 4.2, 4.3, 4.5, 6.4). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Gate } from '../../support/phase2/http.ts';
import {
  archiveSite, depotBody, get, inventoryGate, itemBody, makeItem, makeLocation, patch, post, refused, replenish, scene, sent, storeBody,
  tokenFor, vanBody, type Scene,
} from '../../support/phase4a/app.ts';
import { byTrigger, trial } from '../../support/phase4a/db.ts';
import { holdRowLock, started, waitForLockWaiters } from '../../support/phase4a/races.ts';
import { count, seedItem, snapshot, still, sumsHold } from '../../support/phase4a/seeds.ts';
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

const defaults = (s: Scene) =>
  count(h, 'SELECT 1 FROM inventory.stock_locations WHERE company_id = $1 AND is_default', [s.companyId]);
const secondCeo = async (s: Scene) => tokenFor(h, await seedUser(h, { companyId: s.companyId, role: 'ceo' }));
/** Both requests are held where they write a location, after whatever they checked, and then let go together. */
async function together(a: () => PromiseLike<any>, b: () => PromiseLike<any>) {
  const held = await holdRowLock(h, 'LOCK TABLE inventory.stock_locations IN SHARE MODE');
  let both;
  try {
    both = [started(a()), started(b())];
    await waitForLockWaiters(h, 2);
  } finally {
    await held.release();
  }
  return Promise.all(both.map((x) => x.answer));
}

describe('G4a-13 the default depot', () => {
  it('G4a-13: no item before a depot; the first depot becomes the default; it cannot be deactivated; only the CEO moves it', async () => {
    const s = await scene(h);
    await still(h, s.companyId, async () => refused(await post(g, s.c1, '/items', itemBody()), 'NO_DEPOT'));
    await makeLocation(g, s.c1, vanBody());
    await still(h, s.companyId, async () => refused(await post(g, s.c1, '/items', itemBody()), 'NO_DEPOT', 'a van is no depot'));
    const first = await makeLocation(g, s.p1, depotBody({ name: 'First' }));
    const second = await makeLocation(g, s.p1, depotBody({ name: 'Second' }));
    expect([(await get(g, s.c1, `/locations/${first}`)).body.data.isDefault, (await get(g, s.c1, `/locations/${second}`)).body.data.isDefault])
      .toEqual([true, false]);
    await makeItem(g, s.c1);
    await still(h, s.companyId, async () => {
      refused(await post(g, s.c1, `/locations/${first}/deactivate`), 'DEFAULT_LOCATION');
      refused(await post(g, s.p1, `/locations/${second}/make-default`), 'FORBIDDEN');
      refused(await post(g, s.c1, `/locations/${await makeVanOnce(s)}/make-default`), 'NOT_A_DEPOT', 'a van');
    });
    expect(sent(await post(g, s.c1, `/locations/${second}/make-default`), 200).isDefault).toBe(true);
    expect(await defaults(s)).toBe(1);
    await still(h, s.companyId, async () => sent(await post(g, s.c1, `/locations/${second}/make-default`), 200, 'already it'));
    sent(await post(g, s.c1, `/locations/${first}/deactivate`), 200, 'the old default can go now');
    await still(h, s.companyId, async () => refused(await post(g, s.c1, `/locations/${first}/make-default`), 'NOT_A_DEPOT', 'an inactive depot'));
  });
  async function makeVanOnce(s: Scene): Promise<string> {
    const found = await h.ownerQuery<{ id: string }>("SELECT location_id AS id FROM inventory.stock_locations WHERE company_id = $1 AND location_type = 'vehicle' LIMIT 1", [s.companyId]);
    return found.rows[0]!.id;
  }

  it('G4a-13: two first depots at once both answer 201 and one of them is the default', async () => {
    const s = await scene(h);
    const [a, b] = await together(() => post(g, s.c1, '/locations', depotBody()), () => post(g, s.p1, '/locations', depotBody()));
    expect([a.status, b.status]).toEqual([201, 201]);
    expect([a.body.data.isDefault, b.body.data.isDefault].sort()).toEqual([false, true]);
    expect(await defaults(s)).toBe(1);
  });

  it('G4a-13: two moves of the default at once both answer and leave one default', async () => {
    const s = await scene(h);
    const c2 = await secondCeo(s);
    const first = await makeLocation(g, s.c1, depotBody());
    const b = await makeLocation(g, s.c1, depotBody());
    const c = await makeLocation(g, s.c1, depotBody());
    const held = await holdRowLock(h, 'SELECT 1 FROM inventory.stock_locations WHERE location_id = $1 FOR NO KEY UPDATE', [first]);
    let both;
    try {
      both = [started(post(g, s.c1, `/locations/${b}/make-default`)), started(post(g, c2, `/locations/${c}/make-default`))];
      await waitForLockWaiters(h, 2);
    } finally {
      await held.release();
    }
    const answers = await Promise.all(both.map((x) => x.answer));
    expect(answers.map((r) => [r.status, r.body.error])).toEqual([[200, undefined], [200, undefined]]);
    expect(await defaults(s)).toBe(1);
  });
});

describe('G4a-14 one store a site, one van a holder, a PM’s own stores', () => {
  it('G4a-14: a second store, a second van, a holder who is no live worker and an archived site are refused', async () => {
    const s = await scene(h);
    await makeLocation(g, s.c1, depotBody());
    await makeLocation(g, s.c1, storeBody(s.s1));
    await makeLocation(g, s.c1, vanBody({ holderWorkerId: s.worker1.userId }));
    const gone = await seedUser(h, { companyId: s.companyId, role: 'worker', status: 'deactivated' });
    const invited = await seedUser(h, { companyId: s.companyId, role: 'worker', status: 'invited' });
    await archiveSite(h, s, s.s3);
    await still(h, s.companyId, async () => {
      refused(await post(g, s.c1, '/locations', storeBody(s.s1)), 'SITE_HAS_STORE');
      refused(await post(g, s.c1, '/locations', vanBody({ holderWorkerId: s.worker1.userId })), 'HOLDER_HAS_VAN');
      for (const holder of [s.pm1.userId, s.ceo.userId, gone.userId]) refused(await post(g, s.c1, '/locations', vanBody({ holderWorkerId: holder })), 'HOLDER_NOT_ALLOWED');
      refused(await post(g, s.c1, '/locations', storeBody(s.s3)), 'SITE_ARCHIVED');
    });
    // The twins: another site, a second worker, an invited worker, a van with no holder.
    await makeLocation(g, s.c1, storeBody(s.s2));
    await makeLocation(g, s.c1, vanBody({ holderWorkerId: s.worker2.userId }));
    await makeLocation(g, s.c1, vanBody({ holderWorkerId: invited.userId }));
    await makeLocation(g, s.c1, vanBody());
  });

  it('G4a-14: P1 reads C1’s store on S2 and may change nothing there (403), nor make one there', async () => {
    const s = await scene(h);
    await makeLocation(g, s.c1, depotBody());
    const theirs = await makeLocation(g, s.c1, storeBody(s.s2));
    const closed = await makeLocation(g, s.c1, storeBody(s.s3));
    sent(await post(g, s.c1, `/locations/${closed}/deactivate`), 200);
    sent(await get(g, s.p1, `/locations/${theirs}`), 200);
    await still(h, s.companyId, async () => {
      refused(await patch(g, s.p1, `/locations/${theirs}`, { name: 'Taken' }), 'FORBIDDEN', 'rename');
      refused(await post(g, s.p1, `/locations/${theirs}/deactivate`), 'FORBIDDEN', 'deactivate');
      refused(await post(g, s.p1, `/locations/${closed}/reactivate`), 'FORBIDDEN', 'reactivate, a site with no manager');
      refused(await post(g, s.p1, '/locations', storeBody(s.s3)), 'FORBIDDEN', 'a store on S3');
    });
    const t = await scene(h);
    await makeLocation(g, t.c1, depotBody());
    await still(h, t.companyId, async () => refused(await post(g, t.p1, '/locations', storeBody(t.s2)), 'FORBIDDEN', 'a store on S2'));
    // The twins: P2 does them all on their own site; P1 on theirs.
    sent(await patch(g, s.p2, `/locations/${theirs}`, { name: 'Mine' }), 200);
    sent(await post(g, s.p2, `/locations/${theirs}/deactivate`), 200);
    sent(await post(g, s.p2, `/locations/${theirs}/reactivate`), 200);
    await makeLocation(g, t.p1, storeBody(t.s1));
  });

  it('G4a-14: a place with stock is not deactivated, and a newer store keeps the old one closed', async () => {
    const s = await scene(h);
    await makeLocation(g, s.c1, depotBody());
    const old = await makeLocation(g, s.c1, storeBody(s.s1));
    const item = await makeItem(g, s.c1);
    await replenish(g, s.c1, item, old, '1');
    await still(h, s.companyId, async () => refused(await post(g, s.c1, `/locations/${old}/deactivate`), 'LOCATION_HOLDS_STOCK'));
    sent(await post(g, s.c1, '/write-offs', { movementId: randomUUID(), itemId: item, locationId: old, quantity: '1', reason: 'r' }), 201);
    sent(await post(g, s.c1, `/locations/${old}/deactivate`), 200);
    await still(h, s.companyId, async () => sent(await post(g, s.c1, `/locations/${old}/deactivate`), 200, 'again'));
    await makeLocation(g, s.c1, storeBody(s.s1));
    await still(h, s.companyId, async () => refused(await post(g, s.c1, `/locations/${old}/reactivate`), 'SITE_HAS_STORE'));
    await sumsHold(h, s.companyId);
  });

  it('G4a-14 (L): two vans given one holder at once: one succeeds, the other is HOLDER_HAS_VAN', async () => {
    const s = await scene(h);
    const a = await makeLocation(g, s.c1, vanBody());
    const b = await makeLocation(g, s.c1, vanBody());
    const holder = { holderWorkerId: s.worker1.userId };
    const answers = await together(() => patch(g, s.c1, `/locations/${a}`, holder), () => patch(g, s.p1, `/locations/${b}`, holder));
    expect(answers.map((r) => `${r.status} ${r.body.error?.code ?? ''}`).sort()).toEqual(['200 ', '409 HOLDER_HAS_VAN']);
    expect(await count(h, 'SELECT 1 FROM inventory.stock_locations WHERE company_id = $1 AND holder_worker_id IS NOT NULL', [s.companyId])).toBe(1);
  });

  it('G4a-14 (L): reactivating a site store while another is created: one succeeds, the other is SITE_HAS_STORE', async () => {
    const s = await scene(h);
    const old = await makeLocation(g, s.c1, storeBody(s.s1));
    sent(await post(g, s.c1, `/locations/${old}/deactivate`), 200);
    const answers = await together(() => post(g, s.c1, `/locations/${old}/reactivate`), () => post(g, s.p1, '/locations', storeBody(s.s1)));
    const codes = answers.map((r) => `${r.status} ${r.body.error?.code ?? ''}`);
    expect(codes.filter((c) => c.startsWith('2'))).toHaveLength(1);
    expect(codes).toContain('409 SITE_HAS_STORE');
  });
});

describe('G4a-15 what never changes in an item', () => {
  it('G4a-15: no unit change, no edit or cost of a discontinued item, `other` needs a description, and no way back', async () => {
    const s = await scene(h);
    await makeLocation(g, s.c1, depotBody());
    const item = await makeItem(g, s.c1);
    await still(h, s.companyId, async () => {
      refused(await patch(g, s.c1, `/items/${item}`, { unit: 'crate' }), 'VALIDATION_ERROR', 'unit');
      refused(await post(g, s.c1, '/items', itemBody({ category: 'other' })), 'VALIDATION_ERROR', 'other, no description');
      refused(await patch(g, s.c1, `/items/${item}`, { category: 'other' }), 'VALIDATION_ERROR', 'made other');
    });
    sent(await patch(g, s.c1, `/items/${item}`, { category: 'other', description: 'What it is' }), 200);
    await makeItem(g, s.c1, { category: 'other', description: 'Also' });
    const before = await snapshot(h, s.companyId);
    byTrigger(await trial(h, (c) => c.query(`UPDATE inventory.stock_items SET unit = 'crate' WHERE stock_item_id = $1`, [item])), 'stock_items_enforce_rules');
    expect(await snapshot(h, s.companyId)).toEqual(before);
    expect(sent(await post(g, s.c1, `/items/${item}/discontinue`), 200).status).toBe('discontinued');
    await still(h, s.companyId, async () => {
      refused(await patch(g, s.c1, `/items/${item}`, { name: 'x' }), 'ITEM_DISCONTINUED');
      refused(await post(g, s.c1, `/items/${item}/cost`, { unitCost: '9.0000' }), 'ITEM_DISCONTINUED');
      sent(await post(g, s.c1, `/items/${item}/discontinue`), 200, 'again');
    });
    byTrigger(
      await trial(h, (c) => c.query(`UPDATE inventory.stock_items SET status = 'active', discontinued_at = NULL, discontinued_by = NULL WHERE stock_item_id = $1`, [item])),
      'stock_items_enforce_rules', 'set back',
    );
    const seeded = await seedItem(h, s);
    sent(await patch(g, s.c1, `/items/${seeded}`, { name: 'Twin' }), 200);
  });
});
