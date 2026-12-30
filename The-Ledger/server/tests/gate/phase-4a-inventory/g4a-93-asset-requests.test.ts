/** Phase 4a gate, part 4a.2: requests for equipment (spec 9.3: G4a-93 to 95, and G4a-92 across both tables; 4.17). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
import {
  aget, apost, ask, assignment, assetBody, inventoryGate, makeAsset, makeLocation, newAssetAsk, post, purchaseAsk, rateAsk, readAsset, refused, retire,
  scene, sent, stocked, tokenFor, vanBody, type Body, type Scene,
} from '../../support/phase4a/app.ts';
import { atEnd, broke, byTrigger, trial } from '../../support/phase4a/db.ts';
import { pauseOn, started } from '../../support/phase4a/races.ts';
import { count, insert, seedAsset, seedRequest, snapshot, still } from '../../support/phase4a/seeds.ts';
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

const outcome = (r: { status: number; body: any }) => `${r.status} ${r.body.error?.code ?? ''}`.trim();
const extraCeo = async (s: Scene) => tokenFor(h, await seedUser(h, { companyId: s.companyId, role: 'ceo' }));
const raise = async (token: string, body: Body) => {
  sent(await apost(g, token, '/requests', body), 201, 'ask');
  return body.requestId as string;
};
const approve = (token: string, id: string, body: Body = {}) => apost(g, token, `/requests/${id}/approve`, body);
const decline = (token: string, id: string) => apost(g, token, `/requests/${id}/decline`, { note: 'No' });
const withdraw = (token: string, id: string) => apost(g, token, `/requests/${id}/withdraw`);
const statusOf = async (id: string) =>
  (await h.ownerQuery<{ status: string }>('SELECT status FROM inventory.asset_requests WHERE request_id = $1', [id])).rows[0]!.status;
const assetsOf = (companyId: string) => count(h, 'SELECT 1 FROM inventory.assets WHERE company_id = $1', [companyId]);
const setRate = (token: string, asset: string, costRate: string) => apost(g, token, `/${asset}/rate`, { costModel: 'per_hour', costRate });
const setCost = (token: string, asset: string, purchaseCost: string) => apost(g, token, `/${asset}/purchase-cost`, { purchaseCost });

describe('G4a-93 a new-asset request', () => {
  it('G4a-93: nothing exists until approval; then one asset with the reserved id, its values and its records', async () => {
    const s = await scene(h);
    const body = newAssetAsk({ purchaseCost: '80.00', serialNumber: 'N-1' });
    await raise(s.p1, body);
    const waiting = await h.ownerQuery<{ new_asset_id: string }>('SELECT new_asset_id FROM inventory.asset_requests WHERE request_id = $1', [body.requestId]);
    const newId = waiting.rows[0]!.new_asset_id;
    expect(await assetsOf(s.companyId)).toBe(0);
    for (const table of ['asset_rates', 'asset_purchase_costs']) expect(await count(h, `SELECT 1 FROM inventory.${table} WHERE company_id = $1`, [s.companyId]), table).toBe(0);
    expect((await recordedEvents(h, s.companyId)).length).toBe(0);
    for (const token of [s.c1, s.p1]) {
      expect(sent(await aget(g, token, '/'), 200)).toEqual([]);
      expect(sent(await aget(g, token, '/catalogue'), 200)).toEqual([]);
      for (const part of ['', '/rates', '/purchase-costs']) refused(await aget(g, token, `/${newId}${part}`), 'NOT_FOUND', part);
      refused(await apost(g, token, `/${newId}/assignments`, assignment({ jobId: s.j1 })), 'NOT_FOUND', 'assign the reserved id');
    }
    const audited = (await auditEntries(h, s.companyId)).length;
    expect(sent(await approve(s.c1, body.requestId as string), 200).status).toBe('approved');
    const asset = await readAsset(g, s.c1, newId);
    expect(asset).toMatchObject({ name: body.name, type: body.type, serialNumber: 'N-1', status: 'available', rate: { costRate: '5.00' }, purchaseCost: { purchaseCost: '80.00' } });
    const made = await h.ownerQuery<{ created_by: string }>('SELECT created_by FROM inventory.assets WHERE asset_id = $1', [newId]);
    expect(made.rows[0]!.created_by).toBe(s.ceo.userId);
    const entries = (await auditEntries(h, s.companyId)).slice(audited);
    expect(entries.map((e) => e.entry_type).sort()).toEqual(['asset_created', 'asset_request_approved']);
    const meta = await h.ownerQuery<{ metadata: any }>(`SELECT metadata FROM audit.audit_entries WHERE company_id = $1 AND entry_type = 'asset_created'`, [s.companyId]);
    expect(meta.rows[0]!.metadata).toMatchObject({ assetRequestId: body.requestId, requestedBy: s.pm1.userId });
    expect((await recordedEvents(h, s.companyId)).map((e) => e.event_type)).toEqual(['AssetCreated']);
    await still(h, s.companyId, async () => sent(await approve(s.c1, body.requestId as string), 200, 'approved again'));
    expect(await assetsOf(s.companyId)).toBe(1);
  });

  it('G4a-93: a place deactivated first: 422, still pending; a declined one makes no asset', async () => {
    const s = await scene(h);
    const van = await makeLocation(g, s.c1, vanBody());
    const id = await raise(s.p1, newAssetAsk({ locationId: van }));
    sent(await post(g, s.c1, `/locations/${van}/deactivate`), 200);
    await still(h, s.companyId, async () => refused(await approve(s.c1, id), 'LOCATION_NOT_AVAILABLE'));
    expect(await statusOf(id)).toBe('pending');
    const second = await raise(s.p1, newAssetAsk());
    expect(sent(await decline(s.c1, second), 200).status).toBe('declined');
    expect(await assetsOf(s.companyId)).toBe(0);
  });
});

describe('G4a-94 rate and purchase-cost requests', () => {
  it('G4a-94: the old value is in force while waiting; approval writes one row, set by the CEO', async () => {
    const s = await scene(h);
    const seeded = await seedAsset(h, s, { rate: '4.00', purchaseCost: '100.00' });
    const rate = await raise(s.p1, rateAsk(seeded.assetId, seeded.rateId));
    const cost = await raise(s.p1, purchaseAsk(seeded.assetId, seeded.purchaseCostId));
    expect(await readAsset(g, s.p1, seeded.assetId)).toMatchObject({ rate: { costRate: '4.00' }, purchaseCost: { purchaseCost: '100.00' } });
    sent(await approve(s.c1, rate), 200);
    sent(await approve(s.c1, cost), 200);
    expect(await readAsset(g, s.p1, seeded.assetId)).toMatchObject({ rate: { costRate: '9.00', setBy: { userId: s.ceo.userId } }, purchaseCost: { purchaseCost: '250.00' } });
    expect(await count(h, 'SELECT 1 FROM inventory.asset_rates WHERE asset_id = $1', [seeded.assetId])).toBe(2);
    const meta = await h.ownerQuery<{ metadata: any }>(`SELECT metadata FROM audit.audit_entries WHERE company_id = $1 AND entry_type = 'asset_cost_changed'`, [s.companyId]);
    expect(meta.rows.map((r) => r.metadata.assetRequestId).sort()).toEqual([rate, cost].sort());
  });

  it('G4a-94: an against-id not in force, `null` where a cost exists, and the values in force, are refused when asked', async () => {
    const s = await scene(h);
    const seeded = await seedAsset(h, s, { rate: '4.00', purchaseCost: '100.00' });
    await still(h, s.companyId, async () => {
      refused(await apost(g, s.p1, '/requests', rateAsk(seeded.assetId, randomUUID())), 'RATE_CHANGED', 'rate');
      refused(await apost(g, s.p1, '/requests', purchaseAsk(seeded.assetId, randomUUID())), 'RATE_CHANGED', 'cost');
      refused(await apost(g, s.p1, '/requests', purchaseAsk(seeded.assetId, null)), 'RATE_CHANGED', 'null, with a cost');
      const omitted = purchaseAsk(seeded.assetId, null);
      delete (omitted as Record<string, unknown>).againstPurchaseCostId;
      refused(await apost(g, s.p1, '/requests', omitted), 'VALIDATION_ERROR', 'omitted');
      refused(await apost(g, s.p1, '/requests', rateAsk(seeded.assetId, seeded.rateId, { costRate: '4.00' })), 'REQUEST_NOT_NEEDED', 'rate in force');
      refused(await apost(g, s.p1, '/requests', purchaseAsk(seeded.assetId, seeded.purchaseCostId, { purchaseCost: '100.00' })), 'REQUEST_NOT_NEEDED', 'cost in force');
    });
  });

  it('G4a-94: a value changed while waiting, the first purchase cost included: 409, still pending', async () => {
    const s = await scene(h);
    const rated = await seedAsset(h, s, { rate: '4.00' });
    const bare = await seedAsset(h, s);
    const rate = await raise(s.p1, rateAsk(rated.assetId, rated.rateId));
    const first = await raise(s.p1, purchaseAsk(bare.assetId, null));
    sent(await setRate(s.c1, rated.assetId, '5.00'), 200);
    sent(await setCost(s.c1, bare.assetId, '30.00'), 200);
    await still(h, s.companyId, async () => {
      refused(await approve(s.c1, rate), 'RATE_CHANGED', 'rate');
      refused(await approve(s.c1, first), 'RATE_CHANGED', 'first cost');
    });
    expect([await statusOf(rate), await statusOf(first)]).toEqual(['pending', 'pending']);
  });

  it('G4a-94: an existing purchase cost changed while waiting: 409, still pending', async () => {
    const s = await scene(h);
    const seeded = await seedAsset(h, s, { purchaseCost: '100.00' });
    const id = await raise(s.p1, purchaseAsk(seeded.assetId, seeded.purchaseCostId));
    sent(await setCost(s.c1, seeded.assetId, '120.00'), 200);
    await still(h, s.companyId, async () => refused(await approve(s.c1, id), 'RATE_CHANGED'));
    expect(await statusOf(id)).toBe('pending');
  });

  it('G4a-94: on a retired asset approval is 422; declining and withdrawing still work', async () => {
    const s = await scene(h);
    const one = await seedAsset(h, s);
    const two = await seedAsset(h, s);
    const declined = await raise(s.p1, rateAsk(one.assetId, one.rateId));
    const withdrawn = await raise(s.p1, rateAsk(two.assetId, two.rateId));
    sent(await retire(g, s.c1, one.assetId), 200);
    sent(await retire(g, s.c1, two.assetId), 200);
    await still(h, s.companyId, async () => refused(await approve(s.c1, declined), 'ASSET_RETIRED'));
    expect(sent(await decline(s.c1, declined), 200).status).toBe('declined');
    expect(sent(await withdraw(s.p1, withdrawn), 200).status).toBe('withdrawn');
  });
});

describe('G4a-95 the attacks on asset requests', () => {
  it('G4a-95: decisions once, by the CEO; withdrawal by the asker; one waiting rate per asset; no direct create or re-rate', async () => {
    const s = await scene(h);
    const seeded = await seedAsset(h, s);
    const newBody = newAssetAsk();
    const fresh = await raise(s.p1, newBody);
    const rate = await raise(s.p1, rateAsk(seeded.assetId, seeded.rateId));
    await still(h, s.companyId, async () => {
      for (const id of [fresh, rate]) {
        refused(await apost(g, s.c1, `/requests/${id}/decline`, {}), 'VALIDATION_ERROR', 'no reason');
        refused(await approve(s.p1, id), 'FORBIDDEN', 'P1 approves');
        refused(await decline(s.p1, id), 'FORBIDDEN', 'P1 declines');
        refused(await aget(g, s.p2, `/requests/${id}`), 'NOT_FOUND', 'P2 reads');
        refused(await withdraw(s.p2, id), 'NOT_FOUND', 'P2 withdraws');
        refused(await withdraw(s.c1, id), 'FORBIDDEN', 'C1 withdraws');
      }
      refused(await apost(g, s.c1, '/requests', newAssetAsk()), 'FORBIDDEN', 'C1 asks');
      refused(await apost(g, s.p1, '/requests', rateAsk(seeded.assetId, seeded.rateId, { costRate: '8.00' })), 'REQUEST_PENDING');
      refused(await apost(g, s.p1, '/', assetBody()), 'FORBIDDEN', 'P1 creates');
      refused(await setRate(s.p1, seeded.assetId, '8.00'), 'FORBIDDEN', 'P1 re-rates');
      sent(await apost(g, s.p1, '/requests', newBody), 200, 'resent');
      refused(await apost(g, s.p1, '/requests', { ...newBody, name: 'Another' }), 'ID_IN_USE', 'changed');
      refused(await apost(g, s.p2, '/requests', newBody), 'ID_IN_USE', 'another sender');
    });
    sent(await decline(s.c1, fresh), 200);
    sent(await withdraw(s.p1, rate), 200);
    await still(h, s.companyId, async () => {
      sent(await decline(s.c1, fresh), 200, 'declined again');
      refused(await approve(s.c1, fresh), 'REQUEST_NOT_PENDING');
      sent(await withdraw(s.p1, rate), 200, 'withdrawn again');
      refused(await approve(s.c1, rate), 'REQUEST_NOT_PENDING');
    });
    byTrigger(await trial(h, (c) => c.query(`UPDATE inventory.asset_requests SET decision_note = 'x' WHERE request_id = $1`, [fresh])), 'asset_requests_enforce_rules');
  });

  it('G4a-95: P2 sees none of P1’s, a manager gets no `current`, and a manager made CEO may approve their own', async () => {
    const s = await scene(h);
    const seeded = await seedAsset(h, s, { rate: '4.00', purchaseCost: '100.00' });
    const id = await raise(s.p1, rateAsk(seeded.assetId, seeded.rateId));
    const listed = async (token: string) => sent(await aget(g, token, '/requests'), 200).map((r: any) => r.requestId);
    expect([await listed(s.p2), await listed(s.p1), await listed(s.c1)]).toEqual([[], [id], [id]]);
    const mine = sent(await aget(g, s.p1, `/requests/${id}`), 200);
    expect(Object.keys(mine)).not.toContain('current');
    expect(JSON.stringify(mine)).not.toMatch(/"4\.00"|"100\.00"/);
    expect(sent(await aget(g, s.c1, `/requests/${id}`), 200).current).toMatchObject({ rate: { costRate: '4.00' }, purchaseCost: { purchaseCost: '100.00' } });
    await h.ownerQuery(`UPDATE identity.user_roles SET role = 'ceo' WHERE company_id = $1 AND user_id = $2`, [s.companyId, s.pm1.userId]);
    const promoted = await tokenFor(h, { ...s.pm1, role: 'ceo' });
    expect(sent(await approve(promoted, id), 200).status).toBe('approved');
  });

  it('G4a-95: the database holds a purchase-cost approval to the asked amount and decider', async () => {
    const s = await scene(h);
    const seeded = await seedAsset(h, s);
    const id = await raise(s.p1, purchaseAsk(seeded.assetId, null));
    const c2 = await seedUser(h, { companyId: s.companyId, role: 'ceo' });
    const paired = (more: Body) =>
      atEnd(h, async (c) => {
        const costId = randomUUID();
        await insert(c, 'inventory.asset_purchase_costs', { company_id: s.companyId, purchase_cost_id: costId, asset_id: seeded.assetId, purchase_cost: '250.00', currency: 'GBP', set_by: s.ceo.userId, ...more });
        await c.query(`UPDATE inventory.asset_requests SET status = 'approved', decided_by = $2, decided_at = now(), purchase_cost_id = $3 WHERE request_id = $1`, [id, s.ceo.userId, costId]);
      });
    broke(await paired({ purchase_cost: '250.01' }), '42501', 'asset_request_paired', 'another amount');
    broke(await paired({ set_by: c2.userId }), '42501', 'asset_request_paired', 'another decider');
    expect(await paired({}), 'the twin').toEqual({ ok: true });
  });

  it('G4a-95 (L): two approvals of one new-asset request make one asset', async () => {
    const s = await scene(h);
    const id = await raise(s.p1, newAssetAsk());
    const c2 = await extraCeo(s);
    const pause = await pauseOn(h, 'assets', 'INSERT', 'true');
    let both;
    try {
      const a = started(approve(s.c1, id));
      await waitForLockWaiters(h, 1);
      const b = started(approve(c2, id));
      await waitForLockWaiters(h, 2);
      both = [a, b];
    } finally {
      await pause.release();
    }
    expect((await Promise.all(both.map((x) => x.answer))).map(outcome)).toEqual(['200', '409 REQUEST_NOT_PENDING']);
    expect(await assetsOf(s.companyId)).toBe(1);
  });

  it.each([
    ['setting the rate', 'asset_rates', 'INSERT', '409 RATE_CHANGED'],
    ['retiring', 'assets', 'UPDATE', '422 ASSET_RETIRED'],
  ] as const)('G4a-95 (L): an approval against %s, the direct one first: it is refused, never 500', async (kind, table, event, want) => {
    const s = await scene(h);
    const seeded = await seedAsset(h, s);
    const id = await raise(s.p1, rateAsk(seeded.assetId, seeded.rateId));
    const c2 = await extraCeo(s);
    const direct = () => (kind === 'retiring' ? retire(g, c2, seeded.assetId) : setRate(c2, seeded.assetId, '5.00'));
    const pause = await pauseOn(h, table, event, 'true');
    let both;
    try {
      const a = started(direct());
      await waitForLockWaiters(h, 1);
      const b = started(approve(s.c1, id));
      await waitForLockWaiters(h, 2);
      both = [a, b];
    } finally {
      await pause.release();
    }
    expect((await Promise.all(both.map((x) => x.answer))).map(outcome)).toEqual(['200', want]);
    expect(await statusOf(id)).toBe('pending');
  });

  it('G4a-95: the database holds an approval to the asked asset, model, amount and decider', async () => {
    const s = await scene(h);
    const mine = await seedAsset(h, s);
    const other = await seedAsset(h, s);
    const id = await raise(s.p1, rateAsk(mine.assetId, mine.rateId));
    const before = await snapshot(h, s.companyId);
    const approved = `UPDATE inventory.asset_requests SET status = 'approved', decided_by = $2, decided_at = now(), rate_id = $3 WHERE request_id = $1`;
    const c2 = await seedUser(h, { companyId: s.companyId, role: 'ceo' });
    const paired = (more: Body) =>
      atEnd(h, async (c) => {
        const rateId = randomUUID();
        await insert(c, 'inventory.asset_rates', { company_id: s.companyId, rate_id: rateId, asset_id: mine.assetId, cost_model: 'per_hour', cost_rate: '9.00', currency: 'GBP', set_by: s.ceo.userId, ...more });
        await c.query(approved, [id, s.ceo.userId, rateId]);
      });
    broke(await paired({ cost_rate: '9.01' }), '42501', 'asset_request_paired', 'another amount');
    broke(await paired({ cost_model: 'per_use' }), '42501', 'asset_request_paired', 'another model');
    broke(await paired({ set_by: c2.userId }), '42501', 'asset_request_paired', 'another decider');
    broke(await trial(h, (c) => c.query(approved, [id, s.ceo.userId, other.rateId])), '23503', 'asset_requests_rate_id_fkey', 'another asset’s rate');
    expect(await paired({}), 'the twin').toEqual({ ok: true });
    expect(await snapshot(h, s.companyId)).toEqual(before);
  });
});

describe('G4a-92 the limit is one, across both request tables', () => {
  it.each(['write-off', 'asset'] as const)('G4a-92: 49 of one table and the 50th of the other are allowed; the 51st (%s) is refused', async (last) => {
    const s = await scene(h);
    const st = await stocked(g, s);
    const at = new Date(Date.now() - 3600_000).toISOString();
    const seedAssetAsk = (i: number) =>
      h.ownerQuery(
        `INSERT INTO inventory.asset_requests (company_id, request_id, kind, new_asset_id, name, asset_type, cost_model, cost_rate, currency, requested_by, requested_at, status, decided_by, decided_at, decision_note)
         VALUES ($1, $2, 'new_asset', $3, 'Seeded', 'security_equipment', 'per_hour', 1, 'GBP', $4, $5, 'declined', $6, $5, 'no')`,
        [s.companyId, randomUUID(), randomUUID(), s.pm1.userId, at, s.ceo.userId],
      );
    for (let i = 0; i < 25; i += 1) await seedRequest(h, s, { itemId: st.itemId, locationId: st.depot, by: s.pm1.userId, at, status: 'declined' });
    for (let i = 0; i < 24; i += 1) await seedAssetAsk(i);
    const writeOffAsk = () => post(g, s.p1, '/write-off-requests', ask(st.itemId, st.depot, '1'));
    const assetAsk = () => apost(g, s.p1, '/requests', newAssetAsk());
    const [fiftieth, over] = last === 'asset' ? [writeOffAsk, assetAsk] : [assetAsk, writeOffAsk];
    sent(await fiftieth(), 201, 'the 50th');
    await still(h, s.companyId, async () => refused(await over(), 'REQUEST_LIMIT'));
    sent(await apost(g, s.p2, '/requests', newAssetAsk()), 201, 'another manager');
  });
});
