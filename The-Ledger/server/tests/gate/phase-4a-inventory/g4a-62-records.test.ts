/**
 * Phase 4a gate, part 4a.1: what every command leaves in the audit log and the outbox, and what never appears in a
 * log, an event or an error (spec 9.2: G4a-62, 27; §7, §8, 4.12). Values are looked for, not their keys: the
 * specification names what is recorded, not how the object is spelled. Part 4a.2 adds G4a-63's equipment commands.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { auditEntries, recordedEvents, type AuditRow } from '../../support/phase3/part-1.ts';
import {
  ask, depotBody, get, inventoryGate, itemBody, makeItem, makeLocation, move, patch, post, receipt, refused, replenish, scene, sent, stocked, vanBody, writeOff,
  type Scene,
} from '../../support/phase4a/app.ts';
import { sumsHold } from '../../support/phase4a/seeds.ts';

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

/** Every value in the entry's two value objects, numbers normalised so that 2.5000 and "2.5" are one. */
function values(entry: AuditRow): unknown[] {
  const out: unknown[] = [];
  const walk = (v: unknown): void => {
    if (v !== null && typeof v === 'object') Object.values(v).forEach(walk);
    else out.push(norm(v));
  };
  walk(entry.previous_value);
  walk(entry.new_value);
  return out;
}
const norm = (v: unknown) => (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);

interface Expected {
  /** Audit entries, by type; source type; source id (null: any); values that must be among them. */
  readonly audit: Array<[string, string, string | null, unknown[]]>;
  readonly events: string[];
}

async function records(s: Scene, label: string, actor: { userId: string; role: string }, want: Expected, command: () => Promise<unknown>) {
  const audited = (await auditEntries(h, s.companyId)).length;
  const recorded = (await recordedEvents(h, s.companyId)).length;
  await command();
  const entries = (await auditEntries(h, s.companyId)).slice(audited);
  const events = (await recordedEvents(h, s.companyId)).slice(recorded);
  expect([label, entries.map((e) => e.entry_type).sort()]).toEqual([label, want.audit.map((a) => a[0]).sort()]);
  for (const [type, sourceType, sourceId, holds] of want.audit) {
    const matching = entries.filter((e) => e.entry_type === type && (sourceId === null || e.source_object_id === sourceId));
    expect(matching.length, `${label}: ${type} with its source`).toBeGreaterThan(0);
    const entry = matching[0]!;
    expect([label, entry.source_object_type, entry.actor_id, entry.actor_role, entry.job_id]).toEqual([label, sourceType, actor.userId, actor.role, null]);
    const have = matching.flatMap(values);
    expect(holds.map(norm).filter((v) => !have.includes(v)), `${label}: ${type} values ${JSON.stringify(matching.map((e) => [e.previous_value, e.new_value]))}`).toEqual([]);
  }
  expect([label, events.map((e) => e.event_type).sort()]).toEqual([label, [...want.events].sort()]);
  for (const event of events) {
    expect([label, event.source_module, event.actor_id, event.job_id]).toEqual([label, 'inventory', actor.userId, null]);
    // The alert's `reason` is which threshold it crossed (§7), not anyone's words.
    const free = event.event_type === 'StockLowAlertTriggered' ? /cost|rate|price|name|note/i : /cost|rate|price|name|note|reason/i;
    expect(Object.keys(event.payload).filter((k) => free.test(k)), label).toEqual([]);
  }
}

describe('G4a-62 every stock command and what it records', () => {
  it('G4a-62: items and locations: type, actor, source and values; no event; none on a repeat', async () => {
    const s = await scene(h);
    const ceo = { userId: s.ceo.userId, role: 'ceo' };
    const pm = { userId: s.pm1.userId, role: 'pm' };
    const depot = depotBody();
    const item = itemBody({ reorderThreshold: 3, sku: 'SKU-1' });
    const id = item.itemId as string;
    const depotId = depot.locationId as string;
    const van = vanBody();
    const vanId = van.locationId as string;
    await records(s, 'first depot', ceo, { audit: [['stock_location_created', 'stock_location', depotId, ['depot', true]]], events: [] },
      async () => sent(await post(g, s.c1, '/locations', depot), 201));
    await records(s, 'van', pm, { audit: [['stock_location_created', 'stock_location', vanId, ['vehicle', false]]], events: [] },
      async () => sent(await post(g, s.p1, '/locations', van), 201));
    await records(s, 'item', pm, { audit: [['stock_item_created', 'stock_item', id, ['cleaning_consumables', 'bottle', 3, 2.5]]], events: [] },
      async () => sent(await post(g, s.p1, '/items', item), 201));
    await records(s, 'repeat of the item', pm, { audit: [], events: [] }, async () => sent(await post(g, s.p1, '/items', item), 200));
    await records(s, 'edit', ceo, { audit: [['stock_item_updated', 'stock_item', id, ['Gate item', 'Renamed', 'SKU-1', 'SKU-2', 3, 5]]], events: [] },
      async () => sent(await patch(g, s.c1, `/items/${id}`, { name: 'Renamed', sku: 'SKU-2', reorderThreshold: 5 }), 200));
    await records(s, 'edit to the same', ceo, { audit: [], events: [] }, async () => sent(await patch(g, s.c1, `/items/${id}`, { name: 'Renamed' }), 200));
    await records(s, 'cost', ceo, { audit: [['stock_item_cost_changed', 'stock_item', id, [2.5, 3.75]]], events: [] },
      async () => sent(await post(g, s.c1, `/items/${id}/cost`, { unitCost: '3.7500' }), 200));
    await records(s, 'van holder', ceo, { audit: [['stock_location_updated', 'stock_location', vanId, [s.worker1.userId]]], events: [] },
      async () => sent(await patch(g, s.c1, `/locations/${vanId}`, { holderWorkerId: s.worker1.userId }), 200));
    await records(s, 'deactivate', ceo, { audit: [['stock_location_updated', 'stock_location', vanId, ['active', 'inactive']]], events: [] },
      async () => sent(await post(g, s.c1, `/locations/${vanId}/deactivate`), 200));
    await records(s, 'reactivate', ceo, { audit: [['stock_location_updated', 'stock_location', vanId, ['inactive', 'active']]], events: [] },
      async () => sent(await post(g, s.c1, `/locations/${vanId}/reactivate`), 200));
    const other = await makeLocation(g, s.c1, depotBody());
    await records(s, 'move the default', ceo, { audit: [['stock_location_updated', 'stock_location', depotId, [true, false]], ['stock_location_updated', 'stock_location', other, [false, true]]], events: [] },
      async () => sent(await post(g, s.c1, `/locations/${other}/make-default`), 200));
    await records(s, 'discontinue', ceo, { audit: [['stock_item_discontinued', 'stock_item', id, ['active', 'discontinued']]], events: [] },
      async () => sent(await post(g, s.c1, `/items/${id}/discontinue`), 200));
    await records(s, 'discontinue again', ceo, { audit: [], events: [] }, async () => sent(await post(g, s.c1, `/items/${id}/discontinue`), 200));
  });

  it('G4a-62: movements and requests: values with the levels before and after, the events of §7, none on a repeat', async () => {
    const s = await scene(h);
    const ceo = { userId: s.ceo.userId, role: 'ceo' };
    const pm = { userId: s.pm1.userId, role: 'pm' };
    const st = await stocked(g, s);
    const { itemId, depot, van } = st;
    const got = receipt(itemId, depot, '5', { unitCost: '4.0000' });
    await records(s, 'receipt', ceo, {
      audit: [['stock_replenishment_recorded', 'stock_movement', got.movementId as string, [itemId, depot, 5, 4, 10, 15]]],
      events: ['StockLevelUpdated', 'StockReplenishmentRecorded'],
    }, async () => sent(await post(g, s.c1, '/replenishments', got), 201));
    const recorded = await recordedEvents(h, s.companyId, { sourceObjectId: got.movementId as string });
    const level = recorded.find((e) => e.event_type === 'StockLevelUpdated')!.payload;
    expect(level).toMatchObject({ movementId: got.movementId, stockItemId: itemId, locationId: depot, kind: 'replenishment' });
    expect([Number(level.quantity), Number(level.level)]).toEqual([5, 15]);
    await records(s, 'receipt again', ceo, { audit: [], events: [] }, async () => sent(await post(g, s.c1, '/replenishments', got), 200));
    await records(s, 'receipt that updates the cost', ceo, {
      audit: [['stock_replenishment_recorded', 'stock_movement', null, [1, 6, 15, 16]], ['stock_item_cost_changed', 'stock_item', itemId, [2.5, 6]]],
      events: ['StockLevelUpdated', 'StockReplenishmentRecorded'],
    }, async () => replenish(g, s.c1, itemId, depot, '1', { unitCost: '6.0000', updateCatalogueCost: true }));
    const moved = move(itemId, depot, van, '2');
    await records(s, 'transfer', pm, {
      audit: [['stock_transfer_recorded', 'stock_movement', null, [itemId, depot, van, 2, 16, 14, 0, 2]]],
      events: ['StockLevelUpdated', 'StockLevelUpdated'],
    }, async () => sent(await post(g, s.p1, '/transfers', moved), 201));
    const [out] = await auditEntries(h, s.companyId, { type: 'stock_transfer_recorded' });
    const sides = await h.ownerQuery<{ id: string }>('SELECT movement_id AS id FROM inventory.stock_movements WHERE transfer_id = $1 ORDER BY kind DESC', [moved.transferId]);
    expect(out!.metadata, '§8: metadata').toMatchObject({ transferId: moved.transferId, movementIds: sides.rows.map((r) => r.id) });
    await records(s, 'transfer again', pm, { audit: [], events: [] }, async () => sent(await post(g, s.p1, '/transfers', moved), 200));
    const lost = writeOff(itemId, depot, '3', { reason: 'broken in the rain' });
    await records(s, 'write-off', ceo, {
      audit: [['stock_writeoff_approved', 'stock_movement', lost.movementId as string, [itemId, depot, 3, 6, 'broken in the rain', 14, 11]]],
      events: ['StockLevelUpdated', 'StockWriteOffApproved'],
    }, async () => sent(await post(g, s.c1, '/write-offs', lost), 201));
    const request = ask(itemId, depot, '2', { reason: 'missing from shelf' });
    const rid = request.requestId as string;
    await records(s, 'ask', pm, { audit: [['stock_writeoff_requested', 'write_off_request', rid, [itemId, depot, 2, 'missing from shelf', 'pending']]], events: [] },
      async () => sent(await post(g, s.p1, '/write-off-requests', request), 201));
    await records(s, 'approve', ceo, {
      audit: [['stock_writeoff_approved', 'stock_movement', null, [itemId, depot, 2, 6, 'missing from shelf', 11, 9]]],
      events: ['StockLevelUpdated', 'StockWriteOffApproved'],
    }, async () => sent(await post(g, s.c1, `/write-off-requests/${rid}/approve`, { note: 'agreed by phone' }), 200));
    expect(JSON.stringify(await auditEntries(h, s.companyId)), 'a decision’s note is not copied').not.toContain('agreed by phone');
    for (const [kind, token, actor, body] of [['declined', s.c1, ceo, { note: 'found it' }], ['withdrawn', s.p1, pm, {}]] as const) {
      const id = randomUUID();
      sent(await post(g, s.p1, '/write-off-requests', ask(itemId, depot, '1', { requestId: id })), 201);
      const verb = kind === 'declined' ? 'decline' : 'withdraw';
      await records(s, verb, actor, { audit: [[`stock_writeoff_${kind}`, 'write_off_request', id, ['pending', kind, itemId, depot, 1]]], events: [] },
        async () => sent(await post(g, token, `/write-off-requests/${id}/${verb}`, body), 200));
      await records(s, `${verb} again`, actor, { audit: [], events: [] }, async () => sent(await post(g, token, `/write-off-requests/${id}/${verb}`, body), 200));
    }
    await sumsHold(h, s.companyId);
  });

  it('G4a-62: a crossing adds the alert’s entry and event beside the movement’s', async () => {
    const s = await scene(h);
    const st = await stocked(g, s, '0');
    sent(await patch(g, s.c1, `/items/${st.itemId}`, { reorderThreshold: 10 }), 200);
    await replenish(g, s.c1, st.itemId, st.depot, '12');
    const lost = writeOff(st.itemId, st.depot, '4');
    await records(s, 'crossing write-off', { userId: s.ceo.userId, role: 'ceo' }, {
      audit: [
        ['stock_writeoff_approved', 'stock_movement', lost.movementId as string, [4]],
        ['stock_low_alert_triggered', 'stock_movement', lost.movementId as string, [12, 8]],
      ],
      events: ['StockLevelUpdated', 'StockWriteOffApproved', 'StockLowAlertTriggered'],
    }, async () => sent(await post(g, s.c1, '/write-offs', lost), 201));
    const [alert] = await auditEntries(h, s.companyId, { type: 'stock_low_alert_triggered' });
    expect(Number(alert!.metadata.threshold), '§8: metadata').toBe(10);
    expect(alert!.metadata.reason).toBe('below_threshold');
  });
});

describe('G4a-27 no cost and no free text in a log, an event or an error', () => {
  it('G4a-27: after the part’s commands, refusals included, the markers are nowhere but in rows, views and the audit', async () => {
    const s = await scene(h);
    const COST = '7391.1700';
    const TEXT = 'MARKERTEXT';
    const logged = h.logs.raw().length;
    const errors: unknown[] = [];
    const bad = (res: Parameters<typeof refused>[0], code: Parameters<typeof refused>[1], label: string) => {
      refused(res, code, label);
      errors.push(res.body.error);
    };
    const depot = await makeLocation(g, s.c1, depotBody({ name: `${TEXT} depot` }));
    const van = await makeLocation(g, s.c1, vanBody({ name: `${TEXT} van` }));
    const item = await makeItem(g, s.c1, { name: `${TEXT} item`, sku: `${TEXT}-sku`, description: `${TEXT} desc`, unitCost: COST });
    await replenish(g, s.c1, item, depot, '10', { unitCost: COST, note: `${TEXT} note`, updateCatalogueCost: true });
    sent(await post(g, s.p1, '/transfers', move(item, depot, van, '1', { note: `${TEXT} transfer` })), 201);
    sent(await post(g, s.c1, '/write-offs', writeOff(item, depot, '1', { reason: `${TEXT} reason` })), 201);
    const request = ask(item, depot, '1', { reason: `${TEXT} asked` });
    sent(await post(g, s.p1, '/write-off-requests', request), 201);
    sent(await post(g, s.c1, `/write-off-requests/${request.requestId}/decline`, { note: `${TEXT} declined` }), 200);
    sent(await post(g, s.c1, `/items/${item}/cost`, { unitCost: '7391.1800' }), 200);
    bad(await post(g, s.c1, '/write-offs', writeOff(item, depot, '999', { reason: `${TEXT} too many` })), 'INSUFFICIENT_STOCK', 'too many');
    bad(await post(g, s.c1, '/items', itemBody({ name: `${TEXT} `.repeat(40), unitCost: COST })), 'VALIDATION_ERROR', 'a long name');
    bad(await post(g, s.c1, '/items', itemBody({ itemId: item, unit: `${TEXT}-far-too-long-unit`, unitCost: COST })), 'VALIDATION_ERROR', 'a long unit');
    bad(await post(g, s.c1, '/replenishments', receipt(item, depot, '1', { unitCost: COST, note: `${TEXT} `.repeat(80) })), 'VALIDATION_ERROR', 'a long note');
    bad(await post(g, s.p1, '/write-offs', writeOff(item, depot, '1', { reason: `${TEXT} forbidden` })), 'FORBIDDEN', 'a PM writes off');
    bad(await post(g, s.c1, '/replenishments', { ...receipt(item, depot, '1', { unitCost: COST }), extra: `${TEXT} extra` }), 'VALIDATION_ERROR', 'an unknown field');
    expect((await get(g, s.c1, `/items/${item}`)).body.data.unitCost, 'the marker did reach the database').toBe('7391.1800');
    expect(errors).toHaveLength(6);
    const events = await h.ownerQuery('SELECT t::text AS row FROM intelligence.event_outbox t WHERE company_id = $1', [s.companyId]);
    const places = { errors, events: events.rows, logs: h.logs.raw().slice(logged) };
    for (const [where, list] of Object.entries(places)) {
      const text = JSON.stringify(list);
      expect([where, /MARKERTEXT|7391\.1[78]/.test(text)]).toEqual([where, false]);
    }
    expect(places.logs.length).toBeGreaterThan(0);
    // The twin: the audit log holds what §4.12 says it does.
    expect(JSON.stringify(await auditEntries(h, s.companyId))).toContain(`${TEXT} reason`);
  });
});
