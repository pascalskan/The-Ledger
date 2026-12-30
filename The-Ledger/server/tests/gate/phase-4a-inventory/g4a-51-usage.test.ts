/** Phase 4a gate, part 4a.4: approved usage, delivered by the real outbox worker (spec 9.5: G4a-51 to 60, 70; 4.4, 4.7). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findUnappliedUsage, type UsageAsked } from '../../../modules/inventory/index.ts';
import { modules as registered } from '../../../modules/registry.ts';
import { createHarness, type Harness, type TestWorker } from '../../support/harness.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { drainOutbox, outboxRow, runUntilIdle, waitUntilDue } from '../../support/outbox-helpers.ts';
import { gateApp, type Gate } from '../../support/phase2/http.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
import {
  archiveSite, get, inventoryGate, makeLocation, patch, post, refused, scene, sent, stocked, writeOff,
  type Scene, type Stocked,
} from '../../support/phase4a/app.ts';
import { atEnd, broke } from '../../support/phase4a/db.ts';
import { holdRowLock, pauseOn, started } from '../../support/phase4a/races.ts';
import { committed, insert, level, seedAsset, sumsHold } from '../../support/phase4a/seeds.ts';
import { approvedBefore, asCeo, deliverAll, equipmentUsed, EQUIPMENT, mutation, record, rolesSeen, run, usageWorker, USED } from '../../support/phase4a/usage.ts';

let h: Harness;
let g: Gate;
let w: TestWorker;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await inventoryGate(h);
  w = await usageWorker(h);
});
afterAll(async () => {
  await w?.stop();
  await h?.close();
});

async function world(quantity = '10') {
  const s = await scene(h);
  const st = await stocked(g, s, quantity);
  const asset = (await seedAsset(h, s)).assetId;
  return { s, st, asset };
}
const moved = (companyId: string) =>
  h.ownerQuery<Record<string, any>>(`SELECT * FROM inventory.stock_movements WHERE company_id = $1 AND kind = 'usage' ORDER BY quantity`, [companyId]).then((r) => r.rows);
const used = (companyId: string) =>
  h.ownerQuery<Record<string, any>>('SELECT * FROM inventory.asset_usage WHERE company_id = $1', [companyId]).then((r) => r.rows);
const errorsNaming = (eventId: string) => h.logs.atLevel('ERROR').filter((l) => JSON.stringify(l).includes(eventId)).length;
/** What Inventory has told and written down for a company: nothing more after an event that was given up. */
const traces = async (companyId: string) => [
  (await recordedEvents(h, companyId)).filter((e) => e.source_module === 'inventory').length,
  (await auditEntries(h, companyId)).length,
];
const counted = async (s: Scene, st: Stocked) => [(await moved(s.companyId)).length, (await used(s.companyId)).length, await level(h, s.companyId, st.itemId, st.depot)];

describe('G4a-51 one of each', () => {
  it('G4a-51: one movement and level change, one usage row, and the level is told', async () => {
    const { s, st, asset } = await world();
    const taken = mutation(s, st, '2.5');
    const hours = equipmentUsed(s, asset);
    expect([await run(h, w, s, USED, taken), await run(h, w, s, EQUIPMENT, hours)]).toEqual(['delivered', 'delivered']);
    const [movement, ...more] = await moved(s.companyId);
    expect(more).toEqual([]);
    expect(movement).toMatchObject({
      quantity: '-2.500', recorded_by: null, source_mutation_id: taken.mutationId, job_id: s.j1, worker_id: s.worker1.userId,
      submission_id: taken.submissionId, stock_item_id: st.itemId, location_id: st.depot,
    });
    expect(await level(h, s.companyId, st.itemId, st.depot)).toBe(7.5);
    expect(await used(s.companyId)).toEqual([
      expect.objectContaining({ equipment_record_id: hours.equipmentRecordId, asset_id: asset, job_id: s.j1, submission_id: hours.submissionId }),
    ]);
    const told = (await recordedEvents(h, s.companyId, { type: 'StockLevelUpdated' })).filter((e) => e.payload.kind === 'usage');
    expect(told).toEqual([expect.objectContaining({ source_module: 'inventory', job_id: s.j1, payload: expect.objectContaining({ quantity: '-2.500', level: '7.500' }) })]);
    expect([...rolesSeen]).toEqual(['ledger_worker']);
    await sumsHold(h, s.companyId);
  });
});

describe('G4a-52 once, however often it arrives', () => {
  const again = (eventId: string) =>
    h.ownerQuery(
      `UPDATE intelligence.event_outbox SET status = 'pending', delivered_at = NULL, delivered_subscribers = '{}', next_attempt_at = now() WHERE event_id = $1`,
      [eventId],
    );

  it('G4a-52: the same event again, and the same mutation in a second event: the level moves once', async () => {
    const { s, st, asset } = await world();
    const taken = mutation(s, st, '4');
    const hours = equipmentUsed(s, asset);
    await drainOutbox(h);
    const ids = [await record(w, s, USED, taken), await record(w, s, EQUIPMENT, hours)];
    expect(await deliverAll(h, [w], ids)).toEqual(['delivered', 'delivered']);
    for (const id of ids) await again(id);
    expect(await deliverAll(h, [w], ids)).toEqual(['delivered', 'delivered']);
    expect([await run(h, w, s, USED, taken), await run(h, w, s, EQUIPMENT, hours)]).toEqual(['delivered', 'delivered']);
    expect(await counted(s, st)).toEqual([1, 1, 6]);
  });

  it.each(['two events of one mutation', 'one event reclaimed'])('G4a-52 (L): two workers at once, %s: the level moves once', async (kind) => {
    const { s, st } = await world();
    const taken = mutation(s, st, '4');
    const reclaimed = kind === 'one event reclaimed';
    // A lock is stale almost at once for the second worker, so it takes the event the first still holds.
    const second = await usageWorker(h, reclaimed ? { staleLockMs: 1, maxAttempts: 5 } : { batchSize: 1 });
    const first = await usageWorker(h, { batchSize: 1, maxAttempts: 5 });
    const running: Promise<unknown>[] = [];
    const pause = await pauseOn(h, 'stock_movements', 'INSERT', 'true');
    try {
      await drainOutbox(h);
      const ids = [await record(w, s, USED, taken)];
      if (!reclaimed) ids.push(await record(w, s, USED, taken));
      running.push(first.worker.runOnce());
      await waitForLockWaiters(h, 1);
      if (reclaimed) {
        // One cycle gives the stale lock up as a failure; the event is due again after its backoff.
        await second.worker.runOnce();
        await waitUntilDue(h, ids[0]!);
      }
      running.push(second.worker.runOnce());
      // Both are now inside the handler, at the insert of the movement.
      await waitForLockWaiters(h, 2);
      await pause.release();
      await Promise.all(running);
      await runUntilIdle([w], h, ids, 60);
      for (const id of ids) expect((await outboxRow(h, id))!.status).toBe('delivered');
    } finally {
      await pause.release();
      await Promise.allSettled(running);
      await first.stop();
      await second.stop();
    }
    expect(await counted(s, st)).toEqual([1, 0, 6]);
    await sumsHold(h, s.companyId);
  });
});

describe('G4a-53 what cannot be applied is given up, and seen', () => {
  it('G4a-53: another content under a known id, an unknown item, a malformed payload: dead letter, ERROR line, nothing changed', async () => {
    const { s, st, asset } = await world();
    const taken = mutation(s, st, '2');
    const hours = equipmentUsed(s, asset);
    expect([await run(h, w, s, USED, taken), await run(h, w, s, EQUIPMENT, hours)]).toEqual(['delivered', 'delivered']);
    const { quantity: _omitted, ...missing } = mutation(s, st, '1');
    const cases: Array<[string, string, object]> = [
      ['another quantity', USED, { ...taken, quantity: '3' }],
      ['another job', USED, { ...taken, jobId: s.j2 }],
      ['another submission', USED, { ...taken, submissionId: randomUUID() }],
      ['another duration', EQUIPMENT, { ...hours, durationMinutes: 46 }],
      ['unknown item', USED, { ...mutation(s, st, '1'), stockItemId: randomUUID() }],
      ['no quantity', USED, missing],
      ['a number for the quantity', USED, { ...mutation(s, st, '1'), quantity: 1 }],
      ['not an id', USED, { ...mutation(s, st, '1'), mutationId: 'x' }],
      ['a fraction of a minute', EQUIPMENT, { ...equipmentUsed(s, asset), durationMinutes: 1.5 }],
      ['unknown asset', EQUIPMENT, { ...equipmentUsed(s, asset), assetId: randomUUID() }],
    ];
    const before = await traces(s.companyId);
    for (const [label, type, payload] of cases) {
      const id = await record(w, s, type, payload);
      expect([label, await deliverAll(h, [w], [id])]).toEqual([label, ['dead_lettered']]);
      expect([label, errorsNaming(id) > 0]).toEqual([label, true]);
    }
    expect(await counted(s, st)).toEqual([1, 1, 8]);
    expect(await traces(s.companyId)).toEqual(before);
    await sumsHold(h, s.companyId);
  });
});

describe('G4a-54 nothing is refused for a business reason', () => {
  it('G4a-54: a discontinued item, an inactive location, an archived store, a closed job, below zero twice: all apply', async () => {
    const { s, st } = await world('1');
    const spare = await makeLocation(g, s.c1, { locationId: randomUUID(), type: 'depot', name: 'Spare' });
    // Approved while the item, the places and the job were still open: what happens to them afterwards stops nothing.
    const usages = [spare, st.store1, st.depot, st.depot].map((locationId) => mutation(s, st, '2', { locationId }));
    for (const usage of usages) await approvedBefore(h, usage);
    sent(await post(g, s.c1, `/items/${st.itemId}/discontinue`), 200);
    sent(await post(g, s.c1, `/locations/${spare}/deactivate`), 200);
    await archiveSite(h, s, s.s1);
    await h.ownerQuery(`UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'Gate', updated_at = now() WHERE job_id = $1`, [s.j1, s.ceo.userId]);
    for (const [i, usage] of usages.entries()) {
      expect([i, await run(h, w, s, USED, usage)]).toEqual([i, 'delivered']);
    }
    expect([await level(h, s.companyId, st.itemId, spare), await level(h, s.companyId, st.itemId, st.store1), await level(h, s.companyId, st.itemId, st.depot)]).toEqual([-2, -2, -3]);
    const alerts = (await recordedEvents(h, s.companyId, { type: 'StockLowAlertTriggered' })).filter((e) => e.payload.locationId === st.depot);
    expect(alerts.map((e) => [e.payload.reason, e.payload.level])).toEqual([['negative', '-1.000'], ['negative', '-3.000']]);
    const audited = await auditEntries(h, s.companyId, { type: 'stock_low_alert_triggered' });
    expect(audited).toHaveLength(4);
    await sumsHold(h, s.companyId);
  });

  it('G4a-54: usage crossing a threshold, still above zero, alerts once as `below_threshold`', async () => {
    const { s, st } = await world('10');
    sent(await patch(g, s.c1, `/items/${st.itemId}`, { reorderThreshold: 8 }), 200);
    for (const quantity of ['3', '1']) expect(await run(h, w, s, USED, mutation(s, st, quantity))).toBe('delivered');
    const alerts = await recordedEvents(h, s.companyId, { type: 'StockLowAlertTriggered' });
    expect(alerts.map((e) => e.payload.reason)).toEqual(['below_threshold']);
  });
});

describe('G4a-55 order', () => {
  it('G4a-55: ten events shuffled give the level of ten in turn', async () => {
    const { s, st } = await world('100');
    const all = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'].map((q) => mutation(s, st, q));
    await drainOutbox(h);
    const ids: string[] = [];
    for (const i of [7, 2, 9, 0, 5, 3, 8, 1, 6, 4]) ids.push(await record(w, s, USED, all[i]!));
    expect(await deliverAll(h, [w], ids)).toEqual(ids.map(() => 'delivered'));
    expect(await counted(s, st)).toEqual([10, 0, 45]);
    await sumsHold(h, s.companyId);
  });
});

describe('G4a-56 a level past the width of a line', () => {
  it('G4a-56: usage applies to a level above `numeric(15,3)`', async () => {
    const { s, st } = await world('1');
    await committed(h, async (c) => {
      await c.query('ALTER TABLE inventory.stock_levels DISABLE TRIGGER USER');
      await c.query('UPDATE inventory.stock_levels SET quantity_available = 9999999999999.000 WHERE company_id = $1 AND stock_item_id = $2 AND location_id = $3', [s.companyId, st.itemId, st.depot]);
      await c.query('ALTER TABLE inventory.stock_levels ENABLE TRIGGER USER');
    });
    expect(await run(h, w, s, USED, mutation(s, st, '999999999.999'))).toBe('delivered');
    const found = await h.ownerQuery<{ q: string }>('SELECT quantity_available AS q FROM inventory.stock_levels WHERE company_id = $1 AND stock_item_id = $2 AND location_id = $3', [s.companyId, st.itemId, st.depot]);
    expect(found.rows[0]!.q).toBe('9998999999999.001');
  });
});

describe('G4a-57 a write-off against usage of the same units', () => {
  const LEVEL = 'SELECT 1 FROM inventory.stock_levels WHERE company_id = $1 AND stock_item_id = $2 AND location_id = $3 FOR NO KEY UPDATE';

  it.each(['write-off first', 'usage first'])('G4a-57 (L): %s: usage applies; the write-off is refused only if second', async (order) => {
    const { s, st } = await world('10');
    await drainOutbox(h);
    const id = await record(w, s, USED, mutation(s, st, '10'));
    const held = await holdRowLock(h, LEVEL, [s.companyId, st.itemId, st.depot]);
    const write = () => post(g, s.c1, '/write-offs', writeOff(st.itemId, st.depot, '10'));
    let off: ReturnType<typeof started> | undefined;
    let cycle: Promise<unknown> | undefined;
    try {
      if (order === 'write-off first') off = started(write());
      else cycle = w.worker.runOnce();
      await waitForLockWaiters(h, 1);
      if (order === 'write-off first') cycle = w.worker.runOnce();
      else off = started(write());
      await waitForLockWaiters(h, 2);
    } finally {
      await held.release();
    }
    const res = (await off!.answer) as any;
    await cycle;
    expect((await outboxRow(h, id))!.status).toBe('delivered');
    if (order === 'write-off first') expect([res.status, await level(h, s.companyId, st.itemId, st.depot)]).toEqual([201, -10]);
    else {
      refused(res, 'INSUFFICIENT_STOCK');
      expect(await level(h, s.companyId, st.itemId, st.depot)).toBe(0);
    }
    await sumsHold(h, s.companyId);
  });
});

describe('G4a-58 usage never applied (F4a-5)', () => {
  const asked = (s: Scene, what: UsageAsked) =>
    w.registries.runner.forModule('gate_finance')(asCeo(s), (uow) => findUnappliedUsage(uow, what));

  it('G4a-58: exactly the records of this company with no row, or a row that differs', async () => {
    const a = await world();
    const b = await world();
    const applied = mutation(a.s, a.st, '1');
    const hours = equipmentUsed(a.s, a.asset);
    const theirs = mutation(b.s, b.st, '1');
    const theirHours = equipmentUsed(b.s, b.asset);
    for (const [s, type, payload] of [[a.s, USED, applied], [a.s, EQUIPMENT, hours], [b.s, USED, theirs], [b.s, EQUIPMENT, theirHours]] as const) {
      expect(await run(h, w, s, type, payload)).toBe('delivered');
    }
    const lost = { ...mutation(a.s, a.st, '1'), stockItemId: randomUUID() };
    expect(await run(h, w, a.s, USED, lost)).toBe('dead_lettered');
    const lostHours = equipmentUsed(a.s, a.asset);
    const altered = { ...applied, quantity: '2' };
    const alteredHours = { ...hours, durationMinutes: 1 };
    // At least: Phase 5 part 5.4 adds the corrections' answer beside these.
    expect(await asked(a.s, { mutations: [applied], equipmentRecords: [hours] })).toMatchObject({ mutationIds: [], equipmentRecordIds: [] });
    for (const one of [lost, altered, theirs]) {
      expect((await asked(a.s, { mutations: [one], equipmentRecords: [] })).mutationIds).toEqual([one.mutationId]);
    }
    for (const one of [lostHours, alteredHours, theirHours]) {
      expect((await asked(a.s, { mutations: [], equipmentRecords: [one] })).equipmentRecordIds).toEqual([one.equipmentRecordId]);
    }
    expect((await asked(a.s, { mutations: [applied, lost, theirs], equipmentRecords: [hours, lostHours] }))).toMatchObject({
      mutationIds: [lost.mutationId, theirs.mutationId], equipmentRecordIds: [lostHours.equipmentRecordId],
    });
  });

  it('G4a-58: 200 are answered and 201 are refused, of each kind', async () => {
    const { s, st, asset } = await world();
    const many = <T>(n: number, one: () => T) => Array.from({ length: n }, one);
    const answer = await asked(s, { mutations: many(200, () => mutation(s, st, '1')), equipmentRecords: many(200, () => equipmentUsed(s, asset)) });
    expect([answer.mutationIds.length, answer.equipmentRecordIds.length]).toEqual([200, 200]);
    await expect(asked(s, { mutations: many(201, () => mutation(s, st, '1')), equipmentRecords: [] })).rejects.toThrow();
    await expect(asked(s, { mutations: [], equipmentRecords: many(201, () => equipmentUsed(s, asset)) })).rejects.toThrow();
  });
});

describe('G4a-59 the real registry', () => {
  it('G4a-59: the API and the worker start', async () => {
    const { s } = await world();
    const api = await gateApp(h, { modules: () => [...registered] });
    sent(await get(api, s.c1, '/items'), 200);
    await drainOutbox(h);
    const worker = await h.createTestWorker({ modules: registered });
    try {
      await worker.worker.runOnce();
    } finally {
      await worker.stop();
    }
  });
});

describe('G4a-60 a suspended company', () => {
  it('G4a-60: usage approved before the suspension is applied after it', async () => {
    const { s, st, asset } = await world();
    await drainOutbox(h);
    const ids = [await record(w, s, USED, mutation(s, st, '3')), await record(w, s, EQUIPMENT, equipmentUsed(s, asset))];
    await h.ownerQuery(`UPDATE tenant.companies SET status = 'suspended', lifecycle_version = lifecycle_version + 1, status_changed_at = clock_timestamp() WHERE company_id = $1`, [s.companyId]);
    expect(await deliverAll(h, [w], ids)).toEqual(['delivered', 'delivered']);
    expect(await counted(s, st)).toEqual([1, 1, 7]);
  });
});

describe('G4a-70 another company’s ids and impossible figures', () => {
  it('G4a-70: B’s item, location, asset, job and worker, quantities 0, -1 and of 4 decimals, and an extra field: dead letters', async () => {
    const a = await world();
    const b = await world();
    const cases: Array<[string, string, object, string?]> = [
      ['B’s item', USED, { ...mutation(a.s, a.st, '1'), stockItemId: b.st.itemId }, 'stock_movements_stock_item_id_fkey'],
      ['B’s location', USED, { ...mutation(a.s, a.st, '1'), locationId: b.st.depot }, 'stock_movements_location_id_fkey'],
      ['B’s job', USED, { ...mutation(a.s, a.st, '1'), jobId: b.s.j1 }, 'stock_movements_job_id_fkey'],
      ['B’s worker', USED, { ...mutation(a.s, a.st, '1'), workerId: b.s.worker1.userId }, 'stock_movements_worker_id_fkey'],
      ['B’s asset', EQUIPMENT, { ...equipmentUsed(a.s, a.asset), assetId: b.asset }, 'asset_usage_asset_id_fkey'],
      ['B’s job, asset usage', EQUIPMENT, { ...equipmentUsed(a.s, a.asset), jobId: b.s.j1 }, 'asset_usage_job_id_fkey'],
      ['B’s worker, asset usage', EQUIPMENT, { ...equipmentUsed(a.s, a.asset), workerId: b.s.worker1.userId }, 'asset_usage_worker_id_fkey'],
      ['quantity 0', USED, { ...mutation(a.s, a.st, '1'), quantity: '0' }],
      ['quantity -1', USED, { ...mutation(a.s, a.st, '1'), quantity: '-1' }],
      ['4 decimals', USED, { ...mutation(a.s, a.st, '1'), quantity: '1.0001' }],
      ['past numeric(12,3)', USED, { ...mutation(a.s, a.st, '1'), quantity: '1000000000' }],
      ['duration 0', EQUIPMENT, { ...equipmentUsed(a.s, a.asset), durationMinutes: 0 }],
      ['an unknown field', USED, { ...mutation(a.s, a.st, '1'), unitCost: '1.00' }],
      ['an unknown field, asset usage', EQUIPMENT, { ...equipmentUsed(a.s, a.asset), costRate: '1.00' }],
    ];
    const before = await traces(a.s.companyId);
    for (const [label, type, payload, key] of cases) {
      const id = await record(w, a.s, type, payload);
      expect([label, await deliverAll(h, [w], [id])]).toEqual([label, ['dead_lettered']]);
      const row = await outboxRow(h, id);
      const seen = `${row!.last_error} ${JSON.stringify(h.logs.atLevel('ERROR').filter((l) => JSON.stringify(l).includes(id)))}`;
      // A foreign id is stopped by its key (23503); the rest by the schema, before the database is asked.
      if (key !== undefined) expect([label, seen.includes('23503')], seen.slice(0, 400)).toEqual([label, true]);
      else expect([label, /_check|_fkey|_key\b|constraint/.exec(seen)?.[0] ?? null]).toEqual([label, null]);
    }
    expect([await counted(a.s, a.st), await counted(b.s, b.st)]).toEqual([[0, 0, 10], [0, 0, 10]]);
    // The worker's `last_error` and log carry the code only, so each key is named by the same row put to the table.
    for (const [label, type, payload, key] of cases) {
      if (key === undefined) continue;
      const p = payload as Record<string, string | number>;
      const shared = { company_id: a.s.companyId, job_id: p.jobId, worker_id: p.workerId, submission_id: p.submissionId };
      const result = await atEnd(h, (client) =>
        type === USED
          ? insert(client, 'inventory.stock_movements', {
              ...shared, movement_id: randomUUID(), kind: 'usage', stock_item_id: p.stockItemId, location_id: p.locationId,
              quantity: `-${p.quantity}`, source_mutation_id: p.mutationId,
            })
          : insert(client, 'inventory.asset_usage', {
              ...shared, equipment_record_id: p.equipmentRecordId, asset_id: p.assetId, duration_minutes: p.durationMinutes,
            }),
      );
      broke(result, '23503', key, `${label}: ${key}`);
    }
    expect(await traces(a.s.companyId)).toEqual(before);
  });
});
