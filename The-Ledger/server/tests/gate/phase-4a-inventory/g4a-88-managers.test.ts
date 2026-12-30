/** Phase 4a gate: a manager's stores (spec 9.2: G4a-88, 98; D-45, 4.3, 4.13). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { holdThenCommit } from '../../support/phase2/seed.ts';
import { call } from '../../support/phase3/api.ts';
import { ask, inventoryGate, move, post, receipt, refused, replenish, scene, sent, setSitePm, stocked, type Scene, type Stocked } from '../../support/phase4a/app.ts';
import { pauseOn, started } from '../../support/phase4a/races.ts';
import { seedMovement, still, sumsHold } from '../../support/phase4a/seeds.ts';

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

/** Every act a PM may do with a store, each as [label, path, body]. The store holds 5. */
const acts = (st: Stocked, store: string): Array<[string, string, Record<string, unknown>]> => [
  ['replenish', '/replenishments', receipt(st.itemId, store, '1')],
  ['transfer out', '/transfers', move(st.itemId, store, st.depot, '1')],
  ['transfer in', '/transfers', move(st.itemId, st.depot, store, '1')],
  ['ask to write off', '/write-off-requests', ask(st.itemId, store, '1')],
];
async function filled(s: Scene) {
  const st = await stocked(g, s, '50');
  for (const place of [st.store1, st.store2, st.store3, st.van]) await replenish(g, s.c1, st.itemId, place, '5');
  return st;
}

describe('G4a-88 another manager’s store (D-45)', () => {
  it('G4a-88: P1 is refused at S2’s and S3’s stores, whatever the act, and clearing a negative level included', async () => {
    const s = await scene(h);
    const st = await filled(s);
    await still(h, s.companyId, async () => {
      for (const store of [st.store2, st.store3]) {
        for (const [label, path, body] of acts(st, store)) refused(await post(g, s.p1, path, body), 'FORBIDDEN', label);
      }
    });
    await seedMovement(h, s, { itemId: st.itemId, locationId: st.store2, quantity: '-10' });
    await still(h, s.companyId, async () => refused(await post(g, s.p1, '/replenishments', receipt(st.itemId, st.store2, '1', { note: 'n' })), 'FORBIDDEN', 'at −5'));
    await sumsHold(h, s.companyId);
  });

  it('G4a-88: P1 does them all at S1’s store, a depot and a van; P2 and C1 at S2’s; only the CEO at S3’s', async () => {
    const s = await scene(h);
    const st = await filled(s);
    for (const store of [st.store1, st.van]) for (const [label, path, body] of acts(st, store)) sent(await post(g, s.p1, path, body), 201, `${label} ${store}`);
    sent(await post(g, s.p1, '/transfers', move(st.itemId, st.depot, st.van, '1')), 201, 'depot to van');
    sent(await post(g, s.p1, '/write-off-requests', ask(st.itemId, st.depot, '1')), 201, 'at a depot');
    sent(await post(g, s.p1, '/replenishments', receipt(st.itemId, st.depot, '1')), 201);
    for (const [label, path, body] of acts(st, st.store2)) sent(await post(g, s.p2, path, body), 201, `P2 ${label}`);
    for (const store of [st.store2, st.store3]) {
      for (const [label, path, body] of acts(st, store).filter(([, p]) => p !== '/write-off-requests')) sent(await post(g, s.c1, path, body), 201, `C1 ${label}`);
    }
    await sumsHold(h, s.companyId);
  });

  it('G4a-88: after S1 goes to P2, P1’s same request is 200 with nothing written and a new one is refused', async () => {
    const s = await scene(h);
    const st = await filled(s);
    const sentOnce = acts(st, st.store1);
    for (const [label, path, body] of sentOnce) sent(await post(g, s.p1, path, body), 201, label);
    sent(await call(g, 'post', `/sites/${s.s1}/pm`, s.c1, { assignedPmId: s.pm2.userId }), 200);
    await still(h, s.companyId, async () => {
      for (const [label, path, body] of sentOnce) sent(await post(g, s.p1, path, body), 200, `${label} again`);
      for (const [label, path, body] of acts(st, st.store1)) refused(await post(g, s.p1, path, body), 'FORBIDDEN', `${label}, new`);
    });
  });
});

describe('G4a-98 a movement against a change of site manager', () => {
  const cases: Array<[string, string, (st: Stocked) => Record<string, unknown>, string]> = [
    ['a receipt', '/replenishments', (st) => receipt(st.itemId, st.store1, '1'), 'stock_movements'],
    ['a transfer', '/transfers', (st) => move(st.itemId, st.depot, st.store1, '1'), 'stock_movements'],
    ['a write-off request', '/write-off-requests', (st) => ask(st.itemId, st.store1, '1'), 'write_off_requests'],
  ];

  it.each(cases)('G4a-98 (L): the change first: %s waits and is refused', async (_label, path, body) => {
    const s = await scene(h);
    const st = await filled(s);
    await still(h, s.companyId, async () => {
      const change = await holdThenCommit(h, 'SELECT 1 FROM operational.sites WHERE site_id = $1 FOR NO KEY UPDATE', [s.s1]);
      let waiting;
      try {
        waiting = started(post(g, s.p1, path, body(st)));
        await waitForLockWaiters(h, 1);
        await change.commit(['UPDATE operational.sites SET assigned_pm_id = $2, updated_at = now() WHERE site_id = $1', [s.s1, s.pm2.userId]]);
      } finally {
        await change.release();
      }
      refused(await waiting.answer, 'FORBIDDEN');
    });
    await setSitePm(h, s, s.s1, s.pm1.userId);
  });

  it.each(cases)('G4a-98 (L): %s first: it is made and the change waits for it', async (_label, path, body, table) => {
    const s = await scene(h);
    const st = await filled(s);
    const pause = await pauseOn(h, table, 'INSERT', 'true');
    let both;
    try {
      const mine = started(post(g, s.p1, path, body(st)));
      await waitForLockWaiters(h, 1);
      const change = started(call(g, 'post', `/sites/${s.s1}/pm`, s.c1, { assignedPmId: s.pm2.userId }));
      await waitForLockWaiters(h, 2);
      both = [mine, change];
    } finally {
      await pause.release();
    }
    expect((await Promise.all(both.map((x) => x.answer))).map((r) => [r.status, r.body.error])).toEqual([[201, undefined], [200, undefined]]);
    await sumsHold(h, s.companyId);
  });
});
