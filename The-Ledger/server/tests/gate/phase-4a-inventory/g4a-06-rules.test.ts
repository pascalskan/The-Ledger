/** Phase 4a gate, part 4a.1: the database's own rules (spec 9.2: G4a-06 to 10). Each refusal has its allowed twin. */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { approvedFor } from '../../support/phase4a/approved.ts';
import { asRole } from '../../support/phase1/db-outcome.ts';
import { scene, type Scene } from '../../support/phase4a/app.ts';
import { atEnd, broke, byGrant, byTrigger, trial } from '../../support/phase4a/db.ts';
import { insert, level, seedItem, seedLocation, seedMovement, seedRequest, snapshot, seedAsset, type SeededAsset } from '../../support/phase4a/seeds.ts';

let h: Harness;
interface Side {
  s: Scene;
  item: string;
  depot: string;
  van: string;
  movement: string;
  request: string;
  held: SeededAsset;
  free: string;
}
let a: Side;
let b: Side;

async function side(): Promise<Side> {
  const s = await scene(h);
  const item = await seedItem(h, s);
  const depot = await seedLocation(h, s, 'depot', { isDefault: true });
  const van = await seedLocation(h, s, 'vehicle');
  const movement = await seedMovement(h, s, { itemId: item, locationId: depot, quantity: '5' });
  const request = await seedRequest(h, s, { itemId: item, locationId: depot, by: s.pm1.userId });
  const held = await seedAsset(h, s, { purchaseCost: '10.00', target: { jobId: s.j1 } });
  const free = (await seedAsset(h, s)).assetId;
  return { s, item, depot, van, movement, request, held, free };
}

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  a = await side();
  b = await side();
});
afterAll(async () => {
  await h?.close();
});

type Row = Record<string, unknown>;
const movementRow = (more: Row = {}): Row => ({
  company_id: a.s.companyId, movement_id: randomUUID(), kind: 'replenishment', stock_item_id: a.item, location_id: a.depot,
  quantity: '1', recorded_by: a.s.ceo.userId, ...more,
});
const usageRow = (more: Row = {}): Row => movementRow({
  kind: 'usage', quantity: '-1', recorded_by: null, job_id: a.s.j1, worker_id: a.s.worker1.userId, submission_id: randomUUID(), source_mutation_id: randomUUID(), ...more,
});
const itemRow = (more: Row = {}): Row => ({
  company_id: a.s.companyId, stock_item_id: randomUUID(), name: 'n', category: 'cleaning_consumables', unit: 'u', created_by: a.s.ceo.userId, ...more,
});

describe('G4a-06 a row in A naming something of B (Inv 24)', () => {
  it('G4a-06: every reference to an item, location, user, site, job or movement is a key within the company', async () => {
    const c = () => a.s.companyId;
    const location = (more: Row): Row => ({
      company_id: c(), location_id: randomUUID(), location_type: 'vehicle', name: 'n', created_by: a.s.ceo.userId, is_default: false, ...more,
    });
    const request = (more: Row): Row => ({
      company_id: c(), request_id: randomUUID(), stock_item_id: a.item, location_id: a.van, quantity: '1', reason: 'r', requested_by: a.s.pm2.userId, ...more,
    });
    const now = () => new Date().toISOString();
    const asset = (more: Row): Row => ({ company_id: c(), asset_id: randomUUID(), name: 'n', asset_type: 'other', description: 'd', created_by: a.s.ceo.userId, ...more });
    const rate = (more: Row): Row => ({ company_id: c(), rate_id: randomUUID(), asset_id: a.free, cost_model: 'per_hour', cost_rate: '1', currency: 'GBP', set_by: a.s.ceo.userId, ...more });
    const purchase = (more: Row): Row => ({ company_id: c(), purchase_cost_id: randomUUID(), asset_id: a.free, purchase_cost: '1', currency: 'GBP', set_by: a.s.ceo.userId, ...more });
    const assigned = (more: Row): Row => ({ company_id: c(), assignment_id: randomUUID(), asset_id: a.free, target_type: 'job', job_id: a.s.j1, assigned_by: a.s.ceo.userId, ...more });
    const service = (more: Row): Row => ({ company_id: c(), maintenance_id: randomUUID(), asset_id: a.free, started_by: a.s.ceo.userId, ...more });
    const used = (more: Row): Row => ({ company_id: c(), equipment_record_id: randomUUID(), asset_id: a.free, job_id: a.s.j1, worker_id: a.s.worker1.userId, submission_id: randomUUID(), duration_minutes: 1, ...more });
    const wanted = (more: Row): Row => ({ company_id: c(), request_id: randomUUID(), kind: 'rate', asset_id: a.held.assetId, cost_model: 'per_hour', cost_rate: '2', currency: 'GBP', against_rate_id: a.held.rateId, requested_by: a.s.pm2.userId, ...more });
    const newOne = (more: Row): Row => wanted({ kind: 'new_asset', asset_id: null, new_asset_id: randomUUID(), name: 'n', asset_type: 'security_equipment', against_rate_id: null, ...more });
    const approved = (): Row => ({ status: 'approved', decided_by: a.s.ceo.userId, decided_at: now() });
    const decided = (by: string): Row => ({ status: 'declined', decided_by: by, decided_at: new Date().toISOString(), decision_note: 'n' });
    // [table, column, the key, the row built around one value, A's value, B's value]
    const cases: Array<[string, string, (v: string) => Row, string, string]> = [
      ['stock_items', 'created_by', (v) => itemRow({ created_by: v }), a.s.ceo.userId, b.s.ceo.userId],
      ['stock_items', 'discontinued_by', (v) => itemRow({ status: 'discontinued', discontinued_at: new Date().toISOString(), discontinued_by: v }), a.s.ceo.userId, b.s.ceo.userId],
      ['stock_item_costs', 'stock_item_id', (v) => ({ company_id: c(), cost_id: randomUUID(), stock_item_id: v, unit_cost: '1', currency: 'GBP', set_by: a.s.ceo.userId }), a.item, b.item],
      ['stock_item_costs', 'set_by', (v) => ({ company_id: c(), cost_id: randomUUID(), stock_item_id: a.item, unit_cost: '1', currency: 'GBP', set_by: v }), a.s.ceo.userId, b.s.ceo.userId],
      ['stock_locations', 'site_id', (v) => location({ location_type: 'site', site_id: v }), a.s.s1, b.s.s1],
      ['stock_locations', 'holder_worker_id', (v) => location({ holder_worker_id: v }), a.s.worker1.userId, b.s.worker1.userId],
      ['stock_locations', 'created_by', (v) => location({ created_by: v }), a.s.ceo.userId, b.s.ceo.userId],
      ['stock_levels', 'stock_item_id', (v) => ({ company_id: c(), stock_item_id: v, location_id: a.van, quantity_available: '1' }), a.item, b.item],
      ['stock_levels', 'location_id', (v) => ({ company_id: c(), stock_item_id: a.item, location_id: v, quantity_available: '1' }), a.van, b.van],
      ['stock_movements', 'stock_item_id', (v) => movementRow({ stock_item_id: v }), a.item, b.item],
      ['stock_movements', 'location_id', (v) => movementRow({ location_id: v }), a.depot, b.depot],
      ['stock_movements', 'recorded_by', (v) => movementRow({ recorded_by: v }), a.s.ceo.userId, b.s.ceo.userId],
      ['stock_movements', 'job_id', (v) => usageRow({ job_id: v }), a.s.j1, b.s.j1],
      ['stock_movements', 'worker_id', (v) => usageRow({ worker_id: v }), a.s.worker1.userId, b.s.worker1.userId],
      ['stock_movements', 'requested_by', (v) => movementRow({ kind: 'writeoff', quantity: '-1', note: 'r', write_off_request_id: a.request, requested_by: v }), a.s.pm1.userId, b.s.pm1.userId],
      ['stock_movement_costs', 'movement_id', (v) => ({ company_id: c(), movement_id: v, unit_cost: '1', currency: 'GBP' }), '', b.movement],
      ['write_off_requests', 'stock_item_id', (v) => request({ stock_item_id: v }), a.item, b.item],
      ['write_off_requests', 'location_id', (v) => request({ location_id: v }), a.van, b.van],
      ['write_off_requests', 'requested_by', (v) => request({ requested_by: v }), a.s.pm2.userId, b.s.pm2.userId],
      ['write_off_requests', 'decided_by', (v) => request(decided(v)), a.s.ceo.userId, b.s.ceo.userId],
      ['assets', 'created_by', (v) => asset({ created_by: v }), a.s.ceo.userId, b.s.ceo.userId],
      ['assets', 'location_id', (v) => asset({ location_id: v }), a.depot, b.depot],
      ['assets', 'retired_by', (v) => asset({ status: 'retired', retired_at: now(), retired_by: v }), a.s.ceo.userId, b.s.ceo.userId],
      ['asset_rates', 'asset_id', (v) => rate({ asset_id: v }), a.free, b.free],
      ['asset_rates', 'set_by', (v) => rate({ set_by: v }), a.s.ceo.userId, b.s.ceo.userId],
      ['asset_purchase_costs', 'asset_id', (v) => purchase({ asset_id: v }), a.free, b.free],
      ['asset_purchase_costs', 'set_by', (v) => purchase({ set_by: v }), a.s.ceo.userId, b.s.ceo.userId],
      ['asset_assignments', 'asset_id', (v) => assigned({ asset_id: v }), a.free, b.free],
      ['asset_assignments', 'job_id', (v) => assigned({ job_id: v }), a.s.j1, b.s.j1],
      ['asset_assignments', 'worker_id', (v) => assigned({ target_type: 'worker', job_id: null, worker_id: v }), a.s.worker1.userId, b.s.worker1.userId],
      ['asset_assignments', 'site_id', (v) => assigned({ target_type: 'site', job_id: null, site_id: v }), a.s.s1, b.s.s1],
      ['asset_assignments', 'assigned_by', (v) => assigned({ assigned_by: v }), a.s.ceo.userId, b.s.ceo.userId],
      ['asset_assignments', 'ended_by', (v) => assigned({ ended_at: now(), ended_by: v, end_reason: 'returned' }), a.s.ceo.userId, b.s.ceo.userId],
      ['asset_maintenance', 'asset_id', (v) => service({ asset_id: v }), a.free, b.free],
      ['asset_maintenance', 'started_by', (v) => service({ started_by: v }), a.s.ceo.userId, b.s.ceo.userId],
      ['asset_maintenance', 'completed_by', (v) => service({ completed_at: now(), completed_by: v }), a.s.ceo.userId, b.s.ceo.userId],
      ['asset_maintenance', 'ended_assignment_id', (v) => service({ asset_id: a.held.assetId, ended_assignment_id: v }), a.held.assignmentId!, b.held.assignmentId!],
      ['asset_usage', 'asset_id', (v) => used({ asset_id: v }), a.free, b.free],
      ['asset_usage', 'job_id', (v) => used({ job_id: v }), a.s.j1, b.s.j1],
      ['asset_usage', 'worker_id', (v) => used({ worker_id: v }), a.s.worker1.userId, b.s.worker1.userId],
      ['asset_requests', 'asset_id', (v) => wanted({ kind: 'purchase_cost', asset_id: v, cost_model: null, cost_rate: null, against_rate_id: null, purchase_cost: '1' }), a.free, b.free],
      ['asset_requests', 'location_id', (v) => newOne({ location_id: v }), a.depot, b.depot],
      ['asset_requests', 'requested_by', (v) => wanted({ requested_by: v }), a.s.pm2.userId, b.s.pm2.userId],
      ['asset_requests', 'decided_by', (v) => wanted(decided(v)), a.s.ceo.userId, b.s.ceo.userId],
      ['asset_requests', 'against_rate_id', (v) => wanted({ against_rate_id: v }), a.held.rateId, b.held.rateId],
      ['asset_requests', 'against_purchase_cost_id', (v) => wanted({ kind: 'purchase_cost', cost_model: null, cost_rate: null, against_rate_id: null, purchase_cost: '1', against_purchase_cost_id: v }), a.held.purchaseCostId!, b.held.purchaseCostId!],
      ['asset_requests', 'rate_id', (v) => wanted({ ...approved(), rate_id: v }), a.held.rateId, b.held.rateId],
      ['asset_requests', 'purchase_cost_id', (v) => wanted({ ...approved(), kind: 'purchase_cost', cost_model: null, cost_rate: null, against_rate_id: null, purchase_cost: '1', purchase_cost_id: v }), a.held.purchaseCostId!, b.held.purchaseCostId!],
    ];
    const put = async (table: string, row: (v: string) => Row, value: string) => {
      const made = value === '' ? undefined : row(value);
      // Usage names an approved record (Phase 5): A's own, whatever the row forges.
      if (made !== undefined && (made.source_mutation_id ?? made.equipment_record_id) !== undefined) {
        await approvedFor(h, made, { company_id: c(), job_id: a.s.j1, stock_item_id: a.item, location_id: a.depot, asset_id: a.free });
      }
      return trial(h, async (client: pg.PoolClient) => {
        await client.query(`ALTER TABLE inventory.${table} DISABLE TRIGGER USER`);
        let v = value;
        // A's own movement with no cost yet, made here, for the cost table's twin.
        if (table === 'stock_movement_costs' && v === '') {
          await client.query('ALTER TABLE inventory.stock_movements DISABLE TRIGGER USER');
          const fresh = movementRow();
          await insert(client, 'inventory.stock_movements', fresh);
          v = fresh.movement_id as string;
        }
        await insert(client, `inventory.${table}`, made ?? row(v));
      });
    };
    for (const [table, column, row, mine, theirs] of cases) {
      expect(await put(table, row, mine), `${table}.${column}: A's own`).toEqual({ ok: true });
      broke(await put(table, row, theirs), '23503', `${table}_${column}_fkey`);
    }
  });
});

describe('G4a-07 a level changes only through a movement (Gate 2)', () => {
  it('G4a-07: a direct INSERT or UPDATE is refused to the app, the worker and the owner, despite the grants', async () => {
    const { s, item, depot, van } = a;
    const before = await snapshot(h, s.companyId);
    const inserted = `INSERT INTO inventory.stock_levels (company_id, stock_item_id, location_id, quantity_available) VALUES ($1, $2, $3, 100)`;
    const updated = `UPDATE inventory.stock_levels SET quantity_available = 100 WHERE company_id = $1 AND stock_item_id = $2 AND location_id = $3`;
    for (const role of ['ledger_app', 'ledger_worker'] as const) {
      for (const [sql, location] of [[inserted, van], [updated, depot]] as const) {
        byTrigger(await asRole(h, role, sql, [s.companyId, item, location]), 'stock_levels_from_movements_only', `${role} ${sql.slice(0, 6)}`);
      }
    }
    for (const [sql, location] of [[inserted, van], [updated, depot]] as const) {
      byTrigger(await trial(h, (c) => c.query(sql, [s.companyId, item, location])), 'stock_levels_from_movements_only', `owner ${sql.slice(0, 6)}`);
    }
    expect(await snapshot(h, s.companyId)).toEqual(before);
    expect(await level(h, s.companyId, item, depot)).toBe(5);
  });
});

/** An insert as one of the roles, with the deferred rules asked at the end; only the columns given are named. */
const as = (role: 'ledger_app' | 'ledger_worker', row: Row) =>
  atEnd(h, async (client) => {
    await client.query(`SET LOCAL ROLE ${role}`);
    const given = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null && v !== undefined));
    await insert(client, 'inventory.stock_movements', given);
  });

describe('G4a-08 the two roles cannot make each other’s movements (Gate 2)', () => {
  it('G4a-08: the app inserts no usage movement', async () => {
    broke(await as('ledger_app', movementRow({ kind: 'usage', quantity: '-1' })), '23514', 'stock_movements_usage_check');
    broke(await as('ledger_app', movementRow({ kind: 'usage', quantity: '-1', recorded_by: null })), '23514', 'stock_movements_usage_check');
    byGrant(await as('ledger_app', usageRow()), 'with its four columns');
    expect((await as('ledger_app', movementRow({ kind: 'transfer_out', quantity: '-1' }))).ok, 'a transfer leg with no id').toBe(false);
  });

  it('G4a-08: the worker inserts usage, and no replenishment, write-off or note', async () => {
    const approvedUsage = usageRow();
    await approvedFor(h, approvedUsage);
    expect(await as('ledger_worker', approvedUsage), 'the twin: usage is allowed').toEqual({ ok: true });
    byGrant(await as('ledger_worker', movementRow()), 'a replenishment with its maker');
    broke(await as('ledger_worker', movementRow({ recorded_by: null })), '23514', 'stock_movements_usage_check', 'a replenishment');
    byGrant(await as('ledger_worker', movementRow({ kind: 'writeoff', quantity: '-1', recorded_by: null, note: 'r' })), 'a write-off with its reason');
    const bare = await as('ledger_worker', movementRow({ kind: 'writeoff', quantity: '-1', recorded_by: null }));
    expect([bare.ok, bare.code, ['stock_movements_note_check', 'stock_movements_usage_check'].includes(bare.constraint ?? '')]).toEqual([false, '23514', true]);
    byGrant(await as('ledger_worker', usageRow({ note: 'n' })), 'usage with a note');
  });
});

describe('G4a-09 a transfer is two legs (at commit, as owner)', () => {
  const legs = (rows: Row[]) =>
    atEnd(h, async (client) => {
      for (const row of rows) await insert(client, 'inventory.stock_movements', row);
    });
  const out = (id: string, more: Row = {}) => movementRow({ kind: 'transfer_out', quantity: '-2', transfer_id: id, location_id: a.depot, ...more });
  const into = (id: string, more: Row = {}) => movementRow({ kind: 'transfer_in', quantity: '2', transfer_id: id, location_id: a.van, ...more });

  it('G4a-09: one leg, two items, one place or a sum that is not zero is refused; the pair is not', async () => {
    const other = await seedItem(h, a.s);
    const id = randomUUID();
    expect(await legs([out(id), into(id)])).toEqual({ ok: true });
    const bad: Array<[string, Row[]]> = [
      ['only the leg out', [out(id)]],
      ['only the leg in', [into(id)]],
      ['two items', [out(id), into(id, { stock_item_id: other })]],
      ['one location', [out(id), into(id, { location_id: a.depot })]],
      ['quantities not summing to zero', [out(id), into(id, { quantity: '3' })]],
    ];
    for (const [label, rows] of bad) broke(await legs(rows), '42501', 'stock_movements_transfer_pair', label);
  });
});

describe('G4a-10 a movement and its cost (as owner)', () => {
  const cost = (movementId: unknown): Row => ({ company_id: a.s.companyId, movement_id: movementId, unit_cost: '1', currency: 'GBP' });
  const run = (rows: Array<[string, Row]>) =>
    atEnd(h, async (client) => {
      for (const [table, row] of rows) await insert(client, `inventory.${table}`, row);
    });

  it('G4a-10: a receipt or write-off with no cost row is refused at commit', async () => {
    for (const more of [{}, { kind: 'writeoff', quantity: '-1', note: 'r' }] as Row[]) {
      const row = movementRow(more);
      broke(await run([['stock_movements', row]]), '42501', 'stock_movements_cost_present', String(row.kind));
      expect(await run([['stock_movements', row], ['stock_movement_costs', cost(row.movement_id)]]), `${row.kind} with its cost`).toEqual({ ok: true });
    }
  });

  it('G4a-10: no cost row for an earlier movement, or for a transfer', async () => {
    const earlier = randomUUID();
    // Made in its own transaction without a cost, triggers off, so that only the insert rule is left to refuse the row.
    await h.ownerQuery('ALTER TABLE inventory.stock_movements DISABLE TRIGGER stock_movements_cost_present');
    try {
      await insert(h, 'inventory.stock_movements', movementRow({ movement_id: earlier }));
    } finally {
      await h.ownerQuery('ALTER TABLE inventory.stock_movements ENABLE TRIGGER stock_movements_cost_present');
    }
    broke(await run([['stock_movement_costs', cost(earlier)]]), '42501', 'stock_movement_costs_insert_rule', 'an earlier movement');
    const id = randomUUID();
    const out = movementRow({ kind: 'transfer_out', quantity: '-1', transfer_id: id });
    const into = movementRow({ kind: 'transfer_in', quantity: '1', transfer_id: id, location_id: a.van });
    broke(await run([['stock_movements', out], ['stock_movements', into], ['stock_movement_costs', cost(out.movement_id)]]), '42501', 'stock_movement_costs_insert_rule', 'a transfer');
  });

  it('G4a-10: an item with no cost is refused at commit', async () => {
    broke(await run([['stock_items', itemRow()]]), '42501', 'stock_items_cost_present');
    const row = itemRow();
    expect(await run([['stock_items', row], ['stock_item_costs', { company_id: a.s.companyId, cost_id: randomUUID(), stock_item_id: row.stock_item_id, unit_cost: '0', currency: 'GBP', set_by: a.s.ceo.userId }]])).toEqual({ ok: true });
  });
});
