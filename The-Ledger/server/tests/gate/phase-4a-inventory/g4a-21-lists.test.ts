/**
 * Phase 4a gate, part 4a.1: the low stock alert, the price list, the attention lists, masking and isolation
 * (spec 9.2: G4a-21, 23, 24, 26, 64, 65; 4.4, 4.10, 4.11).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { spyOnStatements } from '../../support/phase1/statement-spy.ts';
import type { Gate } from '../../support/phase2/http.ts';
import {
  aget, apost, newAssetAsk, archiveSite, get, inventoryGate, makeItem, makeLocation, move, pages, patch, post, refused, replenish, scene, sent, stocked,
  storeBody, tokenFor, vanBody, writeOff, depotBody, type Body, type Scene,
} from '../../support/phase4a/app.ts';
import { holdRowLock, started, waitForLockWaiters } from '../../support/phase4a/races.ts';
import { committed, insert, seedAsset, seedItem, seedLocation, seedMovement, seedRequest, still, sumsHold } from '../../support/phase4a/seeds.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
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

const alerts = async (s: Scene) => {
  const audit = await auditEntries(h, s.companyId, { type: 'stock_low_alert_triggered' });
  const events = await recordedEvents(h, s.companyId, { type: 'StockLowAlertTriggered' });
  expect(events.length, 'an entry and an event each').toBe(audit.length);
  return events;
};

describe('G4a-21 the low stock alert: once per crossing', () => {
  it('G4a-21: cross, move below, recover, cross again; changing the threshold and a discontinued item raise nothing', async () => {
    const s = await scene(h);
    const st = await stocked(g, s, '0');
    const item = st.itemId;
    sent(await patch(g, s.c1, `/items/${item}`, { reorderThreshold: 10 }), 200);
    await replenish(g, s.c1, item, st.depot, '20');
    const off = (quantity: string) => async () => { sent(await post(g, s.c1, '/write-offs', writeOff(item, st.depot, quantity)), 201); };
    await off('10')();
    expect(await alerts(s), 'at the threshold is not below it').toEqual([]);
    sent(await post(g, s.c1, '/transfers', move(item, st.depot, st.van, '5')), 201);
    let raised = await alerts(s);
    expect(raised.map((e) => e.payload.reason)).toEqual(['below_threshold']);
    expect(raised[0]!.payload).toMatchObject({ stockItemId: item, locationId: st.depot, threshold: 10 });
    expect(Number(raised[0]!.payload.level)).toBe(5);
    await off('1')();
    expect(await alerts(s), 'further below').toHaveLength(1);
    await replenish(g, s.c1, item, st.depot, '20');
    expect(await alerts(s), 'recovered').toHaveLength(1);
    await off('20')();
    expect(await alerts(s), 'crossed again').toHaveLength(2);
    await replenish(g, s.c1, item, st.depot, '4');
    sent(await patch(g, s.c1, `/items/${item}`, { reorderThreshold: 50 }), 200);
    sent(await patch(g, s.c1, `/items/${item}`, { reorderThreshold: 2 }), 200);
    sent(await patch(g, s.c1, `/items/${item}`, { reorderThreshold: 7 }), 200);
    expect(await alerts(s), 'a threshold changed').toHaveLength(2);
    await replenish(g, s.c1, item, st.depot, '10');
    sent(await post(g, s.c1, `/items/${item}/discontinue`), 200);
    await off('15')();
    expect(await alerts(s), 'a discontinued item').toHaveLength(2);
    await sumsHold(h, s.companyId);
  });

  it('G4a-21 (L): of two movements crossing at once exactly one alerts', async () => {
    const s = await scene(h);
    const st = await stocked(g, s, '0');
    sent(await patch(g, s.c1, `/items/${st.itemId}`, { reorderThreshold: 10 }), 200);
    await replenish(g, s.c1, st.itemId, st.depot, '12');
    const c2 = await tokenFor(h, await seedUser(h, { companyId: s.companyId, role: 'ceo' }));
    const held = await holdRowLock(h, 'SELECT 1 FROM inventory.stock_levels WHERE company_id = $1 AND stock_item_id = $2 FOR NO KEY UPDATE', [s.companyId, st.itemId]);
    let both;
    try {
      both = [s.c1, c2].map((token) => started(post(g, token, '/write-offs', writeOff(st.itemId, st.depot, '2'))));
      await waitForLockWaiters(h, 2);
    } finally {
      await held.release();
    }
    expect((await Promise.all(both.map((x) => x.answer))).map((r) => r.status)).toEqual([201, 201]);
    expect(await alerts(s)).toHaveLength(1);
  });
});

describe('G4a-23 the CEO’s list of unit cost changes', () => {
  it('G4a-23: newest first by time then id, stable across pages, previous value and setter right; a PM is refused', async () => {
    const s = await scene(h);
    await makeLocation(g, s.c1, depotBody());
    const one = await makeItem(g, s.c1, { name: 'One', unitCost: '1.0000' });
    const two = await makeItem(g, s.c1, { name: 'Two', unitCost: '2.0000' });
    for (const [token, item, unitCost] of [[s.p1, one, '1.1000'], [s.c1, two, '2.1000'], [s.c1, one, '1.2000'], [s.p1, two, '2.2000']] as const) {
      sent(await post(g, token, `/items/${item}/cost`, { unitCost }), 200);
    }
    // The same instant on both items, seeded: the id decides.
    const { at } = (await h.ownerQuery<{ at: string }>('SELECT (clock_timestamp() + interval \'1 second\')::text AS at')).rows[0]!;
    for (const [item, unitCost] of [[one, '1.3000'], [two, '2.3000']] as const) {
      await insert(h, 'inventory.stock_item_costs', { company_id: s.companyId, cost_id: randomUUID(), stock_item_id: item, unit_cost: unitCost, currency: 'GBP', set_by: s.pm2.userId, set_at: at });
    }
    const want = (await h.ownerQuery<{ id: string; item: string; cost: string; previous: string | null; by: string }>(
      `SELECT cost_id AS id, stock_item_id AS item, unit_cost::text AS cost, set_by AS by,
              (lag(unit_cost) OVER (PARTITION BY stock_item_id ORDER BY set_at))::text AS previous
         FROM inventory.stock_item_costs WHERE company_id = $1 ORDER BY set_at DESC, cost_id DESC`,
      [s.companyId],
    )).rows;
    for (const limit of [1, 3, 50]) {
      const rows = await pages(g, s.c1, '/price-changes', limit);
      expect(rows.map((r) => [r.id, r.itemId, r.unitCost, r.previous?.unitCost ?? null, r.setBy.userId]), `limit ${limit}`)
        .toEqual(want.map((w) => [w.id, w.item, w.cost, w.previous, w.by]));
    }
    refused(await get(g, s.p1, '/price-changes'), 'FORBIDDEN');
  });
});

// ---------------------------------------------------------------------------
// G4a-24
// ---------------------------------------------------------------------------

const PAGE = 2;
const id = (prefix: string, n: number) => `${prefix}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const prefix = () => randomUUID().slice(0, 8);

describe('G4a-24 the stock lists needing attention', () => {
  it('G4a-24: negative, below threshold and inactive locations list every match once, in order; closed places are not short', async () => {
    const s = await scene(h);
    const depot = await makeLocation(g, s.c1, depotBody());
    const items: string[] = [];
    for (let i = 0; i < 3; i += 1) items.push(await makeItem(g, s.c1, { name: `Item ${i}`, reorderThreshold: 10 }));
    const closedPlace = await makeLocation(g, s.c1, vanBody());
    const archivedStore = await makeLocation(g, s.c1, storeBody(s.s2));
    const liveStoreOff = await makeLocation(g, s.c1, storeBody(s.s1));
    const van = await makeLocation(g, s.c1, vanBody());
    for (const place of [closedPlace, liveStoreOff]) sent(await post(g, s.c1, `/locations/${place}/deactivate`), 200);
    await archiveSite(h, s, s.s2);
    const put = (itemId: string, locationId: string, quantity: string) => seedMovement(h, s, { itemId, locationId, quantity });
    // Short: items 0 and 1 at the depot and item 2 in the van. Not short: at closed places.
    await put(items[0]!, depot, '3');
    await put(items[1]!, depot, '4');
    await put(items[2]!, depot, '30');
    await put(items[2]!, van, '1');
    await put(items[0]!, archivedStore, '12');
    await put(items[1]!, archivedStore, '-2');
    await put(items[0]!, liveStoreOff, '12');
    await put(items[1]!, liveStoreOff, '2');
    await put(items[0]!, closedPlace, '2');
    await put(items[0]!, van, '-1');
    const keys = (rows: any[]) => rows.map((r) => `${r.locationId} ${r.itemId}`);
    const sorted = (pairs: Array<[string, string]>) => pairs.map(([l, i]) => `${l} ${i}`).sort();
    expect(keys(await pages(g, s.c1, '/attention/negative', PAGE))).toEqual(sorted([[archivedStore, items[1]!], [van, items[0]!]]));
    expect(keys(await pages(g, s.c1, '/attention/below-threshold', PAGE)))
      .toEqual(sorted([[depot, items[0]!], [depot, items[1]!], [van, items[2]!], [van, items[0]!]]));
    expect(keys(await pages(g, s.c1, '/attention/inactive-locations', PAGE)))
      .toEqual(sorted([[liveStoreOff, items[0]!], [liveStoreOff, items[1]!], [closedPlace, items[0]!]]));
    const flags = async (place: string) => sent(await get(g, s.c1, `/locations/${place}/levels`), 200).map((r: Body) => r.belowThreshold);
    for (const place of [closedPlace, archivedStore, liveStoreOff]) expect(await flags(place), place).not.toContain(true);
    expect(await flags(depot)).toContain(true);
    // Taking goods out of a closed place across the threshold raises no alert.
    sent(await post(g, s.c1, '/transfers', move(items[0]!, archivedStore, depot, '5')), 201);
    expect(await alerts(s), 'out of an archived site’s store').toEqual([]);
    sent(await post(g, s.c1, '/transfers', move(items[0]!, liveStoreOff, depot, '5')), 201);
    expect(await alerts(s), 'out of the deactivated store of a live site').toEqual([]);
    await sumsHold(h, s.companyId);
  });

  it('G4a-24: stores at archived sites are listed once each in site order, over more than one batch of 200', async () => {
    const s = await scene(h);
    const item = await seedItem(h, s);
    const p = prefix();
    const n = 230;
    const gone = [1, 2, 150, 201, 202, 229];
    await h.ownerQuery(
      `INSERT INTO operational.sites (company_id, site_id, client_id, name, address_street, address_city, address_postcode, address_country, site_type, created_by)
       SELECT $1, ($3 || '-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, $2, 'S' || i, 'x', 'x', 'GA1 1TE', 'GB', 'office', $4 FROM generate_series(1, ${n}) i`,
      [s.companyId, s.clientId, p, s.ceo.userId],
    );
    const stores = new Map<number, string>();
    await committed(h, async (c) => {
      for (let i = 1; i <= n; i += 1) {
        const store = randomUUID();
        stores.set(i, store);
        await insert(c, 'inventory.stock_locations', { company_id: s.companyId, location_id: store, location_type: 'site', name: `St ${i}`, is_default: false, site_id: id(p, i), created_by: s.ceo.userId });
        const movement = randomUUID();
        await insert(c, 'inventory.stock_movements', { company_id: s.companyId, movement_id: movement, kind: 'replenishment', stock_item_id: item, location_id: store, quantity: '1', recorded_by: s.ceo.userId });
        await insert(c, 'inventory.stock_movement_costs', { company_id: s.companyId, movement_id: movement, unit_cost: '1', currency: 'GBP' });
      }
    });
    for (const i of gone) await archiveSite(h, s, id(p, i));
    const rows = await pages(g, s.c1, '/attention/archived-site-stores', PAGE);
    expect(rows.map((r) => [r.siteId, r.locationId, r.siteArchived])).toEqual(gone.map((i) => [id(p, i), stores.get(i), true]));
  });

  it('G4a-24: vans are listed when the holder is no live worker, over more than one batch; `archived` tells which', async () => {
    const s = await scene(h);
    const p = prefix();
    const n = 230;
    // 3 archived, 150 a worker made a project manager, 205 invited, 229 archived.
    const holder = (i: number) => id(p, i);
    await committed(h, async (c) => {
      await c.query(
        `INSERT INTO identity.users (user_id, company_id, display_name, status, activated_at, deactivated_at)
         SELECT ($2 || '-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, $1, 'Holder ' || i,
                CASE WHEN i IN (3, 229) THEN 'deactivated' WHEN i = 205 THEN 'invited' ELSE 'active' END,
                CASE WHEN i <> 205 THEN now() END, CASE WHEN i IN (3, 229) THEN now() END
           FROM generate_series(1, ${n}) i`,
        [s.companyId, p],
      );
      await c.query(
        `INSERT INTO identity.user_roles (company_id, user_id, role)
         SELECT $1, ($2 || '-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, CASE WHEN i = 150 THEN 'pm' ELSE 'worker' END FROM generate_series(1, ${n}) i`,
        [s.companyId, p],
      );
      await c.query(
        `INSERT INTO identity.sign_in_addresses (user_id, company_id, email)
         SELECT ($2 || '-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, $1, 'h' || i || '.' || $2 || '@gate.example.invalid' FROM generate_series(1, ${n}) i`,
        [s.companyId, p],
      );
    });
    const vans = new Map<number, string>();
    for (let i = 1; i <= n; i += 1) vans.set(i, await seedLocation(h, s, 'vehicle', { holder: holder(i) }));
    const rows = await pages(g, s.c1, '/attention/holder-inactive-vans', PAGE);
    expect(rows.map((r) => [r.holder.userId, r.locationId, r.holder.archived]))
      .toEqual([3, 150, 229].map((i) => [holder(i), vans.get(i), i !== 150]));
  });
});

describe('G4a-26 a page of items costs the same statements whatever its size', () => {
  it('G4a-26: one item or fifty with different setters', async () => {
    const counts: number[] = [];
    for (const n of [1, 50]) {
      const s = await scene(h);
      await makeLocation(g, s.c1, depotBody());
      for (let i = 0; i < n; i += 1) {
        const setter = await seedUser(h, { companyId: s.companyId, role: 'pm', password: false, authenticator: false });
        await seedItem(h, s, { by: setter.userId });
      }
      const spy = spyOnStatements();
      try {
        const res = await get(g, s.c1, '/items?limit=50');
        expect(sent(res, 200)).toHaveLength(n);
        counts.push(spy.statements.length);
      } finally {
        spy.restore();
      }
    }
    expect(counts[0]).toBeGreaterThan(0);
    expect(counts[1]).toBe(counts[0]);
  });
});

/** A company with a depot, an item, and usage on both jobs; a receipt by P2. */
async function used(s: Scene) {
  const st = await stocked(g, s);
  const onJ1 = await seedMovement(h, s, { itemId: st.itemId, locationId: st.depot, quantity: '-1', jobId: s.j1, workerId: s.worker1.userId });
  const onJ2 = await seedMovement(h, s, { itemId: st.itemId, locationId: st.depot, quantity: '-2', jobId: s.j2, workerId: s.worker2.userId });
  sent(await post(g, s.p2, '/replenishments', { movementId: randomUUID(), itemId: st.itemId, locationId: st.depot, quantity: '1', unitCost: '2.5000' }), 201);
  return { st, onJ1, onJ2 };
}

describe('G4a-64 a PM does not see who used what on another manager’s job (D-46)', () => {
  it('G4a-64: J2’s usage shows its quantity without job, title, worker or submission; `jobId=J2` is 404; `madeBy=people` has makers and no usage', async () => {
    const s = await scene(h);
    const { st, onJ1, onJ2 } = await used(s);
    const titles = new Map<string, string>();
    for (const [jobId, title] of [[s.j1, 'Gate title of the first job'], [s.j2, 'Gate title of the other manager’s job']] as const) {
      await h.ownerQuery('UPDATE operational.jobs SET title = $2 WHERE job_id = $1', [jobId, title]);
      titles.set(jobId, title);
    }
    for (const path of ['/movements', `/movements?itemId=${st.itemId}`, `/movements?locationId=${st.depot}`]) {
      const rows = await pages(g, s.p1, path, 2);
      const theirs = rows.find((r) => r.movementId === onJ2);
      expect(theirs, path).toMatchObject({ kind: 'usage', quantity: '-2.000', locationId: st.depot, jobId: null, jobTitle: null, worker: null, submissionId: null });
      const mine = rows.find((r) => r.movementId === onJ1);
      expect([mine.jobId, mine.jobTitle, mine.worker.userId, typeof mine.submissionId], path).toEqual([s.j1, titles.get(s.j1), s.worker1.userId, 'string']);
      expect(JSON.stringify(rows.filter((r) => r.movementId === onJ2))).not.toContain(s.j2);
      const ceo = (await pages(g, s.c1, path, 50)).find((r) => r.movementId === onJ2);
      expect([ceo.jobId, ceo.jobTitle, ceo.worker.userId]).toEqual([s.j2, titles.get(s.j2), s.worker2.userId]);
      expect(ceo.worker.displayName.length).toBeGreaterThan(0);
      for (const hidden of [titles.get(s.j2)!, ceo.worker.displayName, s.worker2.userId]) expect(JSON.stringify(rows), path).not.toContain(hidden);
    }
    refused(await get(g, s.p1, `/movements?jobId=${s.j2}`), 'NOT_FOUND');
    refused(await get(g, s.p1, `/movements?jobId=${randomUUID()}`), 'NOT_FOUND', 'as an unknown one');
    expect((await pages(g, s.p1, `/movements?jobId=${s.j1}`, 50)).map((r) => r.movementId)).toEqual([onJ1]);
    expect((await pages(g, s.p2, `/movements?jobId=${s.j2}`, 50)).map((r) => r.movementId)).toEqual([onJ2]);
    const people = await pages(g, s.p1, '/movements?madeBy=people', 2);
    expect(people.map((r) => r.kind)).toEqual(['replenishment', 'replenishment']);
    expect(people.map((r) => r.recordedBy.userId)).toEqual([s.pm2.userId, s.ceo.userId]);
  });
});

describe('G4a-65 lists hold nothing of another company', () => {
  it('G4a-65: items, locations, levels, movements, attention, requests, price changes and catalogue of A hold no id of B', async () => {
    const a = await scene(h);
    const b = await scene(h);
    const worlds = [];
    for (const s of [a, b]) {
      const made = await used(s);
      sent(await patch(g, s.c1, `/items/${made.st.itemId}`, { reorderThreshold: 50 }), 200);
      sent(await post(g, s.c1, `/items/${made.st.itemId}/cost`, { unitCost: '3.0000' }), 200);
      await seedRequest(h, s, { itemId: made.st.itemId, locationId: made.st.depot, by: s.pm1.userId });
      await seedMovement(h, s, { itemId: made.st.itemId, locationId: made.st.van, quantity: '-1' });
      await makeLocation(g, s.c1, vanBody({ holderWorkerId: s.worker2.userId }));
      worlds.push(made);
    }
    const [mine, theirs] = worlds as [typeof worlds[number], typeof worlds[number]];
    const foreign = [b.companyId, theirs.st.itemId, theirs.st.depot, theirs.st.van, theirs.st.store1, theirs.onJ1, theirs.onJ2, b.j1, b.ceo.userId, b.pm1.userId, b.worker1.userId];
    const paths = [
      '/items', '/locations', `/items/${mine.st.itemId}/levels`, `/items/${mine.st.itemId}/costs`, `/locations/${mine.st.depot}/levels`, '/movements',
      '/write-off-requests', '/price-changes', '/catalogue', `/catalogue?ids=${theirs.st.itemId}`,
      '/attention/negative', '/attention/below-threshold', '/attention/archived-site-stores', '/attention/holder-inactive-vans', '/attention/inactive-locations',
    ];
    for (const path of paths) {
      const rows = await pages(g, a.c1, path, 50);
      const text = JSON.stringify(rows);
      expect(foreign.filter((x) => text.includes(x)), path).toEqual([]);
    }
    const changes = await pages(g, a.c1, '/price-changes', 1);
    expect(changes.map((r) => r.previous?.unitCost ?? null)).toEqual(['2.5000', null]);
  });
});

describe('G4a-65 equipment lists hold nothing of another company', () => {
  it('G4a-65: assets, their attention lists, requests, rate changes with `previous` and both catalogue reads of A hold nothing of B', async () => {
    const worlds = [];
    for (const marker of ['1111.11', '7373.73']) {
      const s = await scene(h);
      const job = await seedAsset(h, s, { rate: marker, purchaseCost: marker, target: { jobId: s.j1 } });
      const held = await seedAsset(h, s, { rate: marker, target: { workerId: s.worker1.userId } });
      const sited = await seedAsset(h, s, { rate: marker, target: { siteId: s.s2 } });
      sent(await apost(g, s.p1, '/requests', newAssetAsk({ costRate: marker })), 201);
      sent(await apost(g, s.c1, `/${job.assetId}/rate`, { costModel: 'per_use', costRate: '2.00' }), 200);
      await h.ownerQuery(`UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'Gate', updated_at = now() WHERE job_id = $1`, [s.j1, s.ceo.userId]);
      await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now(), updated_at = now() WHERE user_id = $1`, [s.worker1.userId]);
      await archiveSite(h, s, s.s2);
      worlds.push({ s, ids: [s.companyId, job.assetId, held.assetId, sited.assetId, job.rateId, s.j1, s.s2, s.ceo.userId, s.pm1.userId, s.worker1.userId] });
    }
    const [mine, theirs] = worlds as [typeof worlds[number], typeof worlds[number]];
    const foreignAsset = theirs.ids[1]!;
    const paths = [
      '/', '/requests', '/rate-changes', '/catalogue', `/catalogue?ids=${foreignAsset}`, `/?workerId=${theirs.s.worker1.userId}`, `/?siteId=${theirs.s.s2}`,
      '/attention/job-over', '/attention/holder-inactive', '/attention/site-archived',
    ];
    for (const path of paths) {
      const res = await aget(g, mine.s.c1, path);
      const text = JSON.stringify(res.status === 200 ? res.body.data : []);
      expect([path, [200, 404].includes(res.status)]).toEqual([path, true]);
      expect(theirs.ids.filter((x) => text.includes(x)), path).toEqual([]);
      expect([path, text.includes('7373.73')]).toEqual([path, false]);
    }
    expect(sent(await aget(g, mine.s.c1, '/attention/job-over'), 200), 'the twin').toHaveLength(1);
  });
});
