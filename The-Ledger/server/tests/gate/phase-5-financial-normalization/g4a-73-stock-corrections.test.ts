/**
 * Phase 4a gate rows that Phase 5 part 5.4 brings: the count follows a correction (4a spec 4.16, 9.9: G4a-73 to 78),
 * delivered by the real outbox worker. A correction is written by the owner as part 5.4's approval writes it, and its
 * event recorded as the approval records it. The payload's quantity is the signed change to the count.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findUnappliedUsage, type UsageAsked } from '../../../modules/inventory/index.ts';
import { createHarness, type Harness, type TestWorker } from '../../support/harness.ts';
import { asRole } from '../../support/phase1/db-outcome.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { recordedEvents } from '../../support/phase3/part-1.ts';
import { get, inventoryGate, makeLocation, patch, post, scene, sent, stocked, type Scene, type Stocked } from '../../support/phase4a/app.ts';
import { atEnd, broke } from '../../support/phase4a/db.ts';
import { committed, insert, level, sumsHold } from '../../support/phase4a/seeds.ts';
import { approvedBefore, asCeo, deliverAll, mutation, record, rolesSeen, run, usageWorker, USED } from '../../support/phase4a/usage.ts';
import * as p5 from '../../support/phase5/seeds.ts';

let h: Harness;
let g: Gate;
let w: TestWorker;
let w2: TestWorker;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await inventoryGate(h);
  w = await usageWorker(h);
  w2 = await usageWorker(h);
});
afterAll(async () => {
  await w?.stop();
  await w2?.stop();
  await h?.close();
});

const VOIDED = 'VoidRecordCreated';
const ADJUSTED = 'AdjustmentRecordCreated';

async function world(quantity = '10') {
  const s = await scene(h);
  return { s, st: await stocked(g, s, quantity) };
}
type Taken = ReturnType<typeof mutation>;

/** An approved usage of `quantity`, delivered. */
async function usedUp(s: Scene, st: Stocked, quantity: string, more: Record<string, unknown> = {}): Promise<Taken> {
  const taken = mutation(s, st, quantity, more);
  expect(await run(h, w, s, USED, taken)).toBe('delivered');
  return taken;
}

/** The next approved correction of this record, written by the owner; its id. `values` are the `new_*` columns. */
async function corrected(s: Scene, recordId: string, values: Record<string, unknown> | 'void'): Promise<string> {
  const before = await h.ownerQuery('SELECT 1 FROM financial.correction_records WHERE company_id = $1 AND record_id = $2', [s.companyId, recordId]);
  return committed(h, async (c) => {
    const made = await p5.correct(c, {
      companyId: s.companyId, recordId, kind: values === 'void' ? 'void' : 'adjustment', requestedBy: s.ceo.userId, approvedBy: s.ceo.userId,
      baseSequence: before.rowCount ?? 0, ...(values === 'void' ? {} : { values }),
    });
    return made.correctionId;
  });
}

/** The payload of a correction of a material record; `change` is the signed change to the count, or `null` for none. */
const correction = (s: Scene, taken: Taken, correctionId: string, change: string | null) => ({
  correctionId, recordId: taken.mutationId, recordType: 'inventory_mutation', jobId: taken.jobId, workerId: taken.workerId as string | null,
  submissionId: taken.submissionId,
  stock: change === null ? null : { stockItemId: taken.stockItemId, locationId: taken.locationId, quantity: change },
});

const movements = (companyId: string) =>
  h.ownerQuery<Record<string, any>>(`SELECT * FROM inventory.stock_movements WHERE company_id = $1 AND kind = 'correction' ORDER BY recorded_at, movement_id`, [companyId])
    .then((r) => r.rows);
const told = async (companyId: string) => (await recordedEvents(h, companyId, { type: 'StockLevelUpdated' })).filter((e) => e.payload.kind === 'correction');
const alerts = async (companyId: string) =>
  (await recordedEvents(h, companyId, { type: 'StockLowAlertTriggered' })).map((e) => [e.payload.reason, e.payload.level]);
const at = (s: Scene, st: Stocked, locationId = st.depot) => level(h, s.companyId, st.itemId, locationId);

describe('G4a-73 the level follows a correction', () => {
  it('G4a-73: adjust down, up, void, adjust after the void: each signed change, the sum of movements, as `ledger_worker`', async () => {
    const { s, st } = await world();
    const taken = await usedUp(s, st, '3');
    rolesSeen.clear();
    const ids: string[] = [];
    for (const [values, change, level7] of [
      [{ new_quantity: '2' }, '1', 8], [{ new_quantity: '5' }, '-3', 5], ['void', '5', 10], [{ new_quantity: '4' }, '-4', 6],
    ] as const) {
      const id = await corrected(s, taken.mutationId, values);
      expect(await run(h, w, s, values === 'void' ? VOIDED : ADJUSTED, correction(s, taken, id, change))).toBe('delivered');
      expect([change, await at(s, st)]).toEqual([change, level7]);
      await sumsHold(h, s.companyId);
      ids.push(id);
    }
    const made = await movements(s.companyId);
    expect(made.map((m) => [m.source_correction_id, m.quantity])).toEqual([[ids[0], '1.000'], [ids[1], '-3.000'], [ids[2], '5.000'], [ids[3], '-4.000']]);
    expect(made[0]).toMatchObject({
      job_id: s.j1, worker_id: s.worker1.userId, submission_id: taken.submissionId, stock_item_id: st.itemId, location_id: st.depot,
      recorded_by: null, note: null, source_mutation_id: null,
    });
    expect((await told(s.companyId)).map((e) => [e.payload.quantity, e.payload.level])).toEqual([
      ['1.000', '8.000'], ['-3.000', '5.000'], ['5.000', '10.000'], ['-4.000', '6.000'],
    ]);
    expect([...rolesSeen]).toEqual(['ledger_worker']);
  });
});

describe('G4a-74 a correction that changes no count', () => {
  it('G4a-74: cost only, a timesheet, a void and an adjustment of a direct cost: delivered, no movement, nothing told', async () => {
    const { s, st } = await world();
    const taken = await usedUp(s, st, '3');
    const cost = await corrected(s, taken.mutationId, { new_unit_value: '2.0000' });
    const bare = (recordType: string, workerId: string | null) => ({
      correctionId: randomUUID(), recordId: randomUUID(), recordType, jobId: s.j1, workerId, submissionId: randomUUID(), stock: null,
    });
    const cases = [
      [ADJUSTED, correction(s, taken, cost, null)], [ADJUSTED, bare('timesheet_entry', s.worker1.userId)],
      [VOIDED, bare('expense_entry', null)], [ADJUSTED, bare('expense_entry', null)],
    ] as const;
    for (const [type, payload] of cases) expect([payload.recordType, await run(h, w, s, type, payload)]).toEqual([payload.recordType, 'delivered']);
    expect(await movements(s.companyId)).toEqual([]);
    expect(await told(s.companyId)).toEqual([]);
    expect(await at(s, st)).toBe(7);
  });
});

describe('G4a-75 once, and only what parses', () => {
  it('G4a-75: told again, and to two workers at once: applied once', async () => {
    const { s, st } = await world();
    const taken = await usedUp(s, st, '3');
    const id = await corrected(s, taken.mutationId, { new_quantity: '2' });
    const payload = correction(s, taken, id, '1');
    const both = [await record(w, s, ADJUSTED, payload), await record(w, s, ADJUSTED, payload)];
    expect(await deliverAll(h, [w, w2], both)).toEqual(['delivered', 'delivered']);
    expect(await run(h, w, s, ADJUSTED, payload)).toBe('delivered');
    expect([(await movements(s.companyId)).length, await at(s, st)]).toEqual([1, 8]);
  });

  it('G4a-75: another quantity under the same id, an extra field, 0, 4 decimals, another company’s place: dead letters, level unchanged', async () => {
    const { s, st } = await world();
    const b = await world();
    const fresh = async () => {
      const taken = mutation(s, st, '1');
      await approvedBefore(h, taken);
      return { taken, id: await corrected(s, taken.mutationId, 'void') };
    };
    const done = await fresh();
    expect(await run(h, w, s, VOIDED, correction(s, done.taken, done.id, '1'))).toBe('delivered');
    const one = async (label: string, change: (p: any) => object) => {
      const { taken, id } = await fresh();
      return [label, change(correction(s, taken, id, '1'))] as const;
    };
    const cases = [
      ['another quantity', correction(s, done.taken, done.id, '2')] as const,
      await one('an extra field', (p) => ({ ...p, note: 'x' })),
      await one('quantity 0', (p) => ({ ...p, stock: { ...p.stock, quantity: '0' } })),
      await one('4 decimals', (p) => ({ ...p, stock: { ...p.stock, quantity: '0.0001' } })),
      await one('another company’s place', (p) => ({ ...p, stock: { ...p.stock, locationId: b.st.depot } })),
      await one('stock with no worker', (p) => ({ ...p, workerId: null })),
    ];
    for (const [label, payload] of cases) expect([label, await run(h, w, s, VOIDED, payload)]).toEqual([label, 'dead_lettered']);
    expect([(await movements(s.companyId)).length, await at(s, st)]).toEqual([1, 11]);
    await sumsHold(h, s.companyId);
  });
});

describe('G4a-76 whatever the order and the state of things', () => {
  it('G4a-76: a correction before its usage gives the same sum', async () => {
    const { s, st } = await world();
    const taken = mutation(s, st, '3');
    await approvedBefore(h, taken);
    const id = await corrected(s, taken.mutationId, { new_quantity: '2' });
    expect(await run(h, w, s, ADJUSTED, correction(s, taken, id, '1'))).toBe('delivered');
    expect(await at(s, st)).toBe(11);
    expect(await run(h, w, s, USED, taken)).toBe('delivered');
    expect(await at(s, st)).toBe(8);
    await sumsHold(h, s.companyId);
  });

  it('G4a-76: on an inactive location, a discontinued item and a suspended company: all apply', async () => {
    const { s, st } = await world();
    const spare = await makeLocation(g, s.c1, { locationId: randomUUID(), type: 'depot', name: 'Spare' });
    const taken = [mutation(s, st, '1', { locationId: spare }), mutation(s, st, '2')];
    for (const one of taken) await approvedBefore(h, one);
    const ids = [await corrected(s, taken[0]!.mutationId, 'void'), await corrected(s, taken[1]!.mutationId, 'void')];
    sent(await post(g, s.c1, `/locations/${spare}/deactivate`), 200);
    sent(await post(g, s.c1, `/items/${st.itemId}/discontinue`), 200);
    await h.ownerQuery(
      `UPDATE tenant.companies SET status = 'suspended', lifecycle_version = lifecycle_version + 1, status_changed_at = clock_timestamp() WHERE company_id = $1`,
      [s.companyId],
    );
    expect(await run(h, w, s, VOIDED, correction(s, taken[0]!, ids[0]!, '1'))).toBe('delivered');
    expect(await run(h, w, s, VOIDED, correction(s, taken[1]!, ids[1]!, '2'))).toBe('delivered');
    expect([await at(s, st, spare), await at(s, st)]).toEqual([1, 12]);
    await sumsHold(h, s.companyId);
  });
});

describe('G4a-77 alerts', () => {
  it('G4a-77: a correction through the threshold, then below zero, alerts; one that puts goods back above does not', async () => {
    const { s, st } = await world();
    sent(await patch(g, s.c1, `/items/${st.itemId}`, { reorderThreshold: 8 }), 200);
    const taken = await usedUp(s, st, '1');
    for (const [values, change] of [[{ new_quantity: '3' }, '-2'], [{ new_quantity: '12' }, '-9'], [{ new_quantity: '1' }, '11']] as const) {
      const id = await corrected(s, taken.mutationId, values);
      expect(await run(h, w, s, ADJUSTED, correction(s, taken, id, change))).toBe('delivered');
    }
    expect(await at(s, st)).toBe(9);
    expect(await alerts(s.companyId)).toEqual([['below_threshold', '7.000'], ['negative', '-2.000']]);
  });
});

describe('G4a-78 what the ledger of goods holds and tells', () => {
  /** A movement of kind `correction`, as the owner sees it. */
  const row = (s: Scene, taken: Taken, correctionId: string | null) => ({
    company_id: s.companyId, movement_id: randomUUID(), kind: 'correction', stock_item_id: taken.stockItemId, location_id: taken.locationId,
    quantity: '1', job_id: taken.jobId, worker_id: taken.workerId, submission_id: taken.submissionId, source_correction_id: correctionId,
  });

  it('G4a-78: the app may not insert one; a correction needs its id; an unknown id breaks the key, and its event is given up', async () => {
    const { s, st } = await world();
    const taken = await usedUp(s, st, '3');
    const columns = 'company_id, movement_id, kind, stock_item_id, location_id, quantity, job_id, worker_id, submission_id';
    const values = [s.companyId, randomUUID(), 'correction', st.itemId, st.depot, '1', s.j1, s.worker1.userId, taken.submissionId];
    const asApp = await asRole(h, 'ledger_app',
      `INSERT INTO inventory.stock_movements (${columns}, source_correction_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [...values, randomUUID()]);
    expect([asApp.ok, asApp.code]).toEqual([false, '42501']);
    broke(await atEnd(h, (c) => insert(c, 'inventory.stock_movements', row(s, taken, null))), '23514', 'stock_movements_correction_check');
    broke(await atEnd(h, (c) => insert(c, 'inventory.stock_movements', row(s, taken, randomUUID()))), '23503', 'stock_movements_source_correction_id_fkey');
    expect(await run(h, w, s, ADJUSTED, correction(s, taken, randomUUID(), '1'))).toBe('dead_lettered');
    expect([(await movements(s.companyId)).length, await at(s, st)]).toEqual([0, 7]);
  });

  it('G4a-78: another job’s correction tells a manager no job, worker or submission, and `madeBy=people` leaves it out', async () => {
    const { s, st } = await world();
    const taken = await usedUp(s, st, '3', { jobId: s.j2 });
    const id = await corrected(s, taken.mutationId, { new_quantity: '2' });
    expect(await run(h, w, s, ADJUSTED, correction(s, taken, id, '1'))).toBe('delivered');
    const listed = async (token: string, query = '') =>
      (sent(await get(g, token, `/movements?itemId=${st.itemId}&limit=100${query}`), 200) as any[]).filter((m) => m.kind === 'correction');
    const [theirs] = await listed(s.p1);
    expect([theirs.quantity, theirs.jobId ?? null, theirs.jobTitle ?? null, theirs.worker ?? null, theirs.submissionId ?? null])
      .toEqual(['1.000', null, null, null, null]);
    expect((await listed(s.c1))[0]).toMatchObject({ jobId: s.j2, submissionId: taken.submissionId });
    expect(await listed(s.c1, '&madeBy=people')).toEqual([]);
  });

  it('G4a-78: `findUnappliedUsage` answers the unapplied, the altered, and a movement on a correction that changed no stock', async () => {
    const { s, st } = await world();
    const asked = (corrections: NonNullable<UsageAsked['corrections']>) =>
      w.registries.runner.forModule('gate_finance')(asCeo(s), (uow) => findUnappliedUsage(uow, { mutations: [], equipmentRecords: [], corrections }));
    const taken = await usedUp(s, st, '3');
    const applied = correction(s, taken, await corrected(s, taken.mutationId, { new_quantity: '2' }), '1');
    expect(await run(h, w, s, ADJUSTED, applied)).toBe('delivered');
    const lost = correction(s, taken, await corrected(s, taken.mutationId, { new_quantity: '1' }), '1');
    const costOnly = correction(s, taken, await corrected(s, taken.mutationId, { new_unit_value: '3.0000' }), null);
    const planted = correction(s, taken, await corrected(s, taken.mutationId, { new_unit_value: '4.0000' }), null);
    await committed(h, (c) => insert(c, 'inventory.stock_movements', row(s, taken, planted.correctionId)));
    const altered = { ...applied, stock: { ...applied.stock!, quantity: '2' } };
    expect((await asked([applied, costOnly])).correctionIds).toEqual([]);
    for (const one of [lost, altered, planted]) expect((await asked([one])).correctionIds).toEqual([one.correctionId]);
    expect((await asked([applied, lost, costOnly, planted])).correctionIds).toEqual([lost.correctionId, planted.correctionId]);
  });
});
