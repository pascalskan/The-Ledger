/**
 * Phase 4a gate, part 4a.2: what every equipment command leaves in the audit log and the outbox, and what never
 * appears in a log, an event or an error (spec 9.3: G4a-63, 27; §7, §8). G4a-62's shape, for assets.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { auditEntries, recordedEvents, type AuditRow } from '../../support/phase3/part-1.ts';
import {
  apatch, apost, assetBody, assignment, complete, endIt, inventoryGate, maintain, newAssetAsk, rateAsk, refused, retire, scene, sent, type Scene,
} from '../../support/phase4a/app.ts';
import { seedAsset } from '../../support/phase4a/seeds.ts';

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

const norm = (v: unknown) => (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);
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

/** An audit entry: type, values among its old and new, and its job (`undefined`: not judged). */
type Entry = [string, unknown[]?, (string | null)?];
interface Expected {
  readonly sourceType: 'asset' | 'asset_request';
  readonly sourceId: string;
  readonly audit: Entry[];
  readonly events: string[];
  /** The job on every event. */
  readonly job?: string;
}

async function records(s: Scene, label: string, actor: { userId: string; role: string }, want: Expected, command: () => Promise<unknown>) {
  const audited = (await auditEntries(h, s.companyId)).length;
  const recorded = (await recordedEvents(h, s.companyId)).length;
  await command();
  const entries = (await auditEntries(h, s.companyId)).slice(audited);
  const events = (await recordedEvents(h, s.companyId)).slice(recorded);
  expect([label, entries.map((e) => e.entry_type).sort()]).toEqual([label, want.audit.map((a) => a[0]).sort()]);
  for (const [type, holds, job] of want.audit) {
    const entry = entries.find((e) => e.entry_type === type)!;
    // An approval's command entries are the asset's; the request's own entry is the request's.
    const own = type.startsWith('asset_request');
    expect([label, type, own ? 'asset_request' : 'asset', entry.actor_id, entry.actor_role]).toEqual([label, type, entry.source_object_type, actor.userId, actor.role]);
    if (own === (want.sourceType === 'asset_request')) expect([label, type, entry.source_object_id]).toEqual([label, type, want.sourceId]);
    if (job !== undefined) expect([label, type, entry.job_id]).toEqual([label, type, job]);
    const have = values(entry);
    expect((holds ?? []).map(norm).filter((v) => !have.includes(v)), `${label}: ${type} ${JSON.stringify([entry.previous_value, entry.new_value])}`).toEqual([]);
  }
  expect([label, events.map((e) => e.event_type).sort()]).toEqual([label, [...want.events].sort()]);
  for (const event of events) {
    expect([label, event.source_module, event.actor_id]).toEqual([label, 'inventory', actor.userId]);
    if (want.job !== undefined) expect([label, event.event_type, event.job_id]).toEqual([label, event.event_type, want.job]);
    // `reason` on the ended assignment is its end reason (§7), a code.
    const free = event.event_type === 'AssetAssignmentEnded' ? /cost|rate|price|name|note|serial/i : /cost|rate|price|name|note|serial|reason/i;
    expect(Object.keys(event.payload).filter((k) => free.test(k)), label).toEqual([]);
  }
}

describe('G4a-63 every equipment command and what it records', () => {
  it('G4a-63: the register, assignments, maintenance and retirement; nothing on a repeat or a refusal', async () => {
    const s = await scene(h);
    const ceo = { userId: s.ceo.userId, role: 'ceo' };
    const pm = { userId: s.pm1.userId, role: 'pm' };
    const body = assetBody({ purchaseCost: '80.00' });
    const id = body.assetId as string;
    const of = (audit: Entry[], events: string[] = [], job?: string): Expected => ({ sourceType: 'asset', sourceId: id, audit, events, ...(job ? { job } : {}) });
    await records(s, 'create', ceo, of([['asset_created', ['security_equipment', 'available', 'per_hour', '4.50', '80.00'], null]], ['AssetCreated']), async () => sent(await apost(g, s.c1, '/', body), 201));
    await records(s, 'create again', ceo, of([]), async () => sent(await apost(g, s.c1, '/', body), 200));
    await records(s, 'edit', ceo, of([['asset_updated', ['Renamed', 'S-9'], null]]), async () => sent(await apatch(g, s.c1, `/${id}`, { name: 'Renamed', serialNumber: 'S-9' }), 200));
    await records(s, 'rate', ceo, of([['asset_cost_changed', ['per_use', '6.00', '4.50'], null]]), async () => sent(await apost(g, s.c1, `/${id}/rate`, { costModel: 'per_use', costRate: '6.00' }), 200));
    await records(s, 'purchase cost', ceo, of([['asset_cost_changed', ['90.00'], null]]), async () => sent(await apost(g, s.c1, `/${id}/purchase-cost`, { purchaseCost: '90.00' }), 200));
    const toJob = assignment({ jobId: s.j1 });
    await records(s, 'assign to a job', pm, of([['asset_assigned_to_job', [s.j1], s.j1], ['asset_status_changed', ['assigned'], s.j1]], ['AssetAssigned'], s.j1),
      async () => sent(await apost(g, s.p1, `/${id}/assignments`, toJob), 201));
    await records(s, 'assign again', pm, of([]), async () => sent(await apost(g, s.p1, `/${id}/assignments`, toJob), 200));
    const toWorker = assignment({ workerId: s.worker1.userId }, { replaces: toJob.assignmentId });
    await records(s, 'move to a worker', pm, of([['asset_assignment_ended', ['moved']], ['asset_assigned_to_worker', [s.worker1.userId]]], ['AssetAssignmentEnded', 'AssetAssigned']),
      async () => sent(await apost(g, s.p1, `/${id}/assignments`, toWorker), 201));
    await records(s, 'return', ceo, of([['asset_assignment_ended', ['returned'], null], ['asset_status_changed', ['available'], null]], ['AssetAssignmentEnded']),
      async () => sent(await endIt(g, s.c1, id, toWorker.assignmentId as string), 200));
    await records(s, 'return again', ceo, of([]), async () => sent(await endIt(g, s.c1, id, toWorker.assignmentId as string), 200));
    await records(s, 'assign to a site', pm, of([['asset_assigned_to_site', [s.s1], null], ['asset_status_changed', ['assigned']]], ['AssetAssigned']),
      async () => sent(await apost(g, s.p1, `/${id}/assignments`, assignment({ siteId: s.s1 })), 201));
    const maintenanceId = randomUUID();
    await records(s, 'maintain', pm, of([['asset_assignment_ended', ['maintenance']], ['asset_maintenance_started', [maintenanceId]], ['asset_status_changed', ['maintenance']]], ['AssetAssignmentEnded', 'AssetMaintenanceStarted']),
      async () => sent(await maintain(g, s.p1, id, { maintenanceId }), 201));
    await records(s, 'complete', pm, of([['asset_maintenance_completed', [maintenanceId]], ['asset_status_changed', ['available']]], ['AssetMaintenanceCompleted']),
      async () => sent(await complete(g, s.p1, id, maintenanceId), 200));
    const second = randomUUID();
    sent(await maintain(g, s.c1, id, { maintenanceId: second }), 201);
    await records(s, 'retire', ceo, of([['asset_maintenance_completed', [second]], ['asset_retired', ['retired']], ['asset_status_changed', ['retired']]], ['AssetMaintenanceCompleted', 'AssetRetired']),
      async () => sent(await retire(g, s.c1, id), 200));
    await records(s, 'retire again', ceo, of([]), async () => sent(await retire(g, s.c1, id), 200));
    await records(s, 'a refusal', ceo, of([]), async () => refused(await maintain(g, s.c1, id), 'ASSET_RETIRED'));
  });

  it('G4a-63: ending a job assignment names the job, on both entries and the event', async () => {
    const s = await scene(h);
    const seeded = await seedAsset(h, s, { target: { jobId: s.j1 } });
    await records(
      s, 'return from a job', { userId: s.pm1.userId, role: 'pm' },
      { sourceType: 'asset', sourceId: seeded.assetId, job: s.j1, events: ['AssetAssignmentEnded'], audit: [['asset_assignment_ended', ['returned'], s.j1], ['asset_status_changed', ['available'], s.j1]] },
      async () => sent(await endIt(g, s.p1, seeded.assetId, seeded.assignmentId!), 200),
    );
  });

  it('G4a-63: asset requests: asked, declined, withdrawn and approved; asking and ending one record no event', async () => {
    const s = await scene(h);
    const ceo = { userId: s.ceo.userId, role: 'ceo' };
    const pm = { userId: s.pm1.userId, role: 'pm' };
    const seeded = await seedAsset(h, s, { rate: '4.00' });
    const request = (requestId: unknown, audit: Entry[], events: string[] = []): Expected => ({ sourceType: 'asset_request', sourceId: requestId as string, audit, events });
    const rate = rateAsk(seeded.assetId, seeded.rateId);
    await records(s, 'ask', pm, request(rate.requestId, [['asset_requested', ['rate', 'pending', '9.00']]]), async () => sent(await apost(g, s.p1, '/requests', rate), 201));
    await records(s, 'ask again', pm, request(rate.requestId, []), async () => sent(await apost(g, s.p1, '/requests', rate), 200));
    await records(s, 'decline', ceo, request(rate.requestId, [['asset_request_declined', ['pending', 'declined']]]), async () => sent(await apost(g, s.c1, `/requests/${rate.requestId}/decline`, { note: 'No' }), 200));
    const second = rateAsk(seeded.assetId, seeded.rateId, { costRate: '8.00' });
    sent(await apost(g, s.p1, '/requests', second), 201);
    await records(s, 'withdraw', pm, request(second.requestId, [['asset_request_withdrawn', ['pending', 'withdrawn']]]), async () => sent(await apost(g, s.p1, `/requests/${second.requestId}/withdraw`), 200));
    const third = rateAsk(seeded.assetId, seeded.rateId, { costRate: '7.00' });
    sent(await apost(g, s.p1, '/requests', third), 201);
    await records(s, 'approve a rate', ceo, request(third.requestId, [['asset_cost_changed', ['7.00']], ['asset_request_approved', ['pending', 'approved']]]),
      async () => sent(await apost(g, s.c1, `/requests/${third.requestId}/approve`), 200));
    const fresh = newAssetAsk();
    sent(await apost(g, s.p1, '/requests', fresh), 201);
    await records(s, 'approve a new asset', ceo, request(fresh.requestId, [['asset_created', ['available']], ['asset_request_approved', ['approved']]], ['AssetCreated']),
      async () => sent(await apost(g, s.c1, `/requests/${fresh.requestId}/approve`), 200));
  });
});

describe('G4a-27 no amount and no free text of equipment in a log, an event or an error', () => {
  it('G4a-27: after the commands, refusals included, the markers are nowhere but in rows, views and the audit', async () => {
    const s = await scene(h);
    const COST = '7391.17';
    const TEXT = 'MARKERTEXT';
    const logged = h.logs.raw().length;
    const errors: unknown[] = [];
    const bad = (res: Parameters<typeof refused>[0], code: Parameters<typeof refused>[1], label: string) => {
      refused(res, code, label);
      errors.push(res.body.error);
    };
    const body = assetBody({ name: `${TEXT} name`, serialNumber: `${TEXT}-serial`, costRate: COST, purchaseCost: COST });
    const id = body.assetId as string;
    sent(await apost(g, s.c1, '/', body), 201);
    sent(await apatch(g, s.c1, `/${id}`, { name: `${TEXT} renamed` }), 200);
    sent(await apost(g, s.p1, `/${id}/assignments`, assignment({ jobId: s.j1 })), 201);
    bad(await apost(g, s.p2, `/${id}/assignments`, assignment({ jobId: s.j2 })), 'ASSET_ALREADY_ASSIGNED', 'already');
    bad(await retire(g, s.c1, id), 'ASSIGNMENT_OPEN', 'open');
    const maintenanceId = randomUUID();
    sent(await maintain(g, s.c1, id, { maintenanceId }), 201);
    sent(await complete(g, s.c1, id, maintenanceId, { notes: `${TEXT} notes` }), 200);
    const asked = newAssetAsk({ name: `${TEXT} asked`, costRate: COST, purchaseCost: COST });
    sent(await apost(g, s.p1, '/requests', asked), 201);
    sent(await apost(g, s.c1, `/requests/${asked.requestId}/decline`, { note: `${TEXT} declined` }), 200);
    bad(await apost(g, s.c1, '/', assetBody({ name: `${TEXT} `.repeat(60), costRate: COST })), 'VALIDATION_ERROR', 'a long name');
    bad(await apost(g, s.p1, '/', assetBody({ name: `${TEXT} forbidden`, costRate: COST })), 'FORBIDDEN', 'a PM creates');
    bad(await apost(g, s.c1, '/', { ...assetBody({ costRate: COST }), extra: `${TEXT} extra` }), 'VALIDATION_ERROR', 'an unknown field');
    bad(await apost(g, s.c1, '/', assetBody({ serialNumber: `${TEXT} `.repeat(60), costRate: COST })), 'VALIDATION_ERROR', 'a long serial number');
    expect(errors).toHaveLength(6);
    const events = await h.ownerQuery('SELECT t::text AS row FROM intelligence.event_outbox t WHERE company_id = $1', [s.companyId]);
    const places = { errors, events: events.rows, logs: h.logs.raw().slice(logged) };
    for (const [where, list] of Object.entries(places)) expect([where, /MARKERTEXT|7391\.1/.test(JSON.stringify(list))]).toEqual([where, false]);
    expect(places.logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(await auditEntries(h, s.companyId)), 'the twin').toContain(TEXT);
  });
});

describe('G4a-66 no context but a person’s runs a command', () => {
  it.todo('G4a-66: every §5.3 and §5.3a command and read in a system and a subscriber context (no seam: commands are not exported; a portal token is G4a-11)');
});
