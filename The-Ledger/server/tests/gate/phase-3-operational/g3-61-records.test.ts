/**
 * G3-61, 62, 63, 66, 67, 68, 69 and 71: creating twice, the audit log, events, logs and personal data. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.8, 4.11, 7, 8, 9.9, 9.10.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModuleRegistration, UnitOfWork } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { withRevoked } from '../../support/phase1/revoke.ts';
import type { Gate } from '../../support/phase2/http.ts';
import {
  ADDRESS, call, expectStatus, nameOf, newClient, newContact, newSite, once, operationalGate, send, tokenOf, unchanged, world, WRITES,
  type World,
} from '../../support/phase3/api.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
import { operationalRunner } from '../../support/phase3/runner.ts';
import { withAuditInsertRevoked } from '../../support/unit-helpers.ts';
import { seedUser } from '../../support/users.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

const app = once<Gate>(() => operationalGate(h));
const fresh = async (): Promise<{ gate: Gate; w: World }> => {
  const gate = await app();
  return { gate, w: await world(h, gate) };
};

const count = async (table: string, column: string, id: string): Promise<number> =>
  (await h.ownerQuery<{ n: number }>(`SELECT count(*)::int AS n FROM operational.${table} WHERE ${column} = $1`, [id])).rows[0]!.n;

interface Create {
  readonly path: string;
  readonly body: unknown;
  /** Rows made by the create, by table. */
  readonly rows: ReadonlyArray<[table: string, column: string, id: string]>;
  /** The audit entries it writes, and the object they are read by. */
  readonly audit: ReadonlyArray<[type: string, sourceObjectId: string]>;
  readonly events: ReadonlyArray<[type: string, sourceObjectId: string]>;
}

const CREATES: ReadonlyArray<[string, (w: World) => Create]> = [
  ['a client', () => {
    const body = newClient();
    return { path: '/clients', body, rows: [['clients', 'client_id', body.clientId]], audit: [['client_created', body.clientId]], events: [['ClientCreated', body.clientId]] };
  }],
  ['a site', (w) => {
    const body = newSite(w.clientId);
    return { path: '/sites', body, rows: [['sites', 'site_id', body.siteId]], audit: [['site_created', body.siteId]], events: [['SiteCreated', body.siteId]] };
  }],
  ['a contact', (w) => {
    const body = newContact();
    return { path: `/sites/${w.siteId}/contacts`, body, rows: [['site_contacts', 'contact_id', body.contactId]], audit: [['site_updated', w.siteId]], events: [] };
  }],
  ['a worker profile', (w) => ({
    path: '/workers',
    body: { userId: w.worker2.userId, classification: 'contractor', rate: '21.50' },
    rows: [['worker_profiles', 'user_id', w.worker2.userId], ['worker_rates', 'worker_id', w.worker2.userId]],
    audit: [['worker_created', w.worker2.userId], ['worker_rate_changed', w.worker2.userId]],
    events: [],
  })],
];

async function expectOnce(w: World, made: Create): Promise<void> {
  for (const [table, column, id] of made.rows) expect([table, await count(table, column, id)]).toEqual([table, 1]);
  for (const [type, id] of made.audit) expect([type, (await auditEntries(h, w.companyId, { type, sourceObjectId: id })).length]).toEqual([type, 1]);
  for (const [type, id] of made.events) expect([type, (await recordedEvents(h, w.companyId, { type, sourceObjectId: id })).length]).toEqual([type, 1]);
}

describe('G3-61 each create sent twice', () => {
  it.each(CREATES)('G3-61: %s, one after the other: 201 then 200, one row, one audit set, one event', async (_what, make) => {
    const { gate, w } = await fresh();
    const made = make(w);
    const first = await call(gate, 'post', made.path, w.tokens.ceo, made.body);
    expectStatus(first, 201);
    const second = await call(gate, 'post', made.path, w.tokens.ceo, made.body);
    expectStatus(second, 200);
    expect(second.body.data).toEqual(first.body.data);
    await expectOnce(w, made);
  });

  it.each(CREATES)('G3-61: %s, twice at once: one 201 and one 200, one row, one audit set, one event', async (_what, make) => {
    const { gate, w } = await fresh();
    const made = make(w);
    const answers = await Promise.all([0, 1].map(() => call(gate, 'post', made.path, w.tokens.ceo, made.body).then((res) => res)));
    expect(answers.map((r) => r.status).sort()).toEqual([200, 201]);
    await expectOnce(w, made);
  });
});

describe('G3-62 a repeat after another user edited the row', () => {
  it('G3-62: a client, a site and a contact answer 200 with the present row', async () => {
    const { gate, w } = await fresh();
    const client = newClient();
    const site = newSite(client.clientId);
    const contact = newContact();
    const rows: Array<[string, unknown, string]> = [
      ['/clients', client, `/clients/${client.clientId}`],
      ['/sites', site, `/sites/${site.siteId}`],
      [`/sites/${site.siteId}/contacts`, contact, `/sites/${site.siteId}/contacts/${contact.contactId}`],
    ];
    for (const [path, body] of rows) expectStatus(await call(gate, 'post', path, w.tokens.pm1, body), 201, path);
    for (const [, , item] of rows) expectStatus(await call(gate, 'patch', item, w.tokens.ceo, { name: 'Gate Edited Since' }), 200, item);
    await unchanged(h, [w.companyId], async () => {
      for (const [path, body] of rows) {
        const res = await call(gate, 'post', path, w.tokens.pm1, body);
        expectStatus(res, 200, path);
        expect([path, res.body.data.name]).toEqual([path, 'Gate Edited Since']);
      }
    });
  });

  it.each<[string, string, unknown]>([
    ['classification', 'classification', { classification: 'employee' }],
    ['rate', 'rate', { rate: '30.00' }],
  ])('G3-62: a worker profile whose %s changed since is 409 PROFILE_EXISTS', async (_what, route, change) => {
    const { gate, w } = await fresh();
    const body = { userId: w.worker2.userId, classification: 'contractor', rate: '21.50' };
    expectStatus(await call(gate, 'post', '/workers', w.tokens.ceo, body), 201);
    expectStatus(await call(gate, 'post', `/workers/${w.worker2.userId}/${route}`, w.tokens.ceo, change), 200);
    await unchanged(h, [w.companyId], async () => {
      const res = await call(gate, 'post', '/workers', w.tokens.ceo, body);
      expect([res.status, res.body.error?.code, res.body.data]).toEqual([409, 'PROFILE_EXISTS', undefined]);
    });
  });
});

describe('G3-63 the same id, another creator or parent', () => {
  it('G3-63: each is 409 ID_IN_USE and shows nothing of the row', async () => {
    const { gate, w } = await fresh();
    const second = await seedUser(h, { companyId: w.companyId, role: 'ceo' });
    const other = await tokenOf(gate, second);
    const client = newClient({ name: 'Gate Hidden Client' });
    const site = newSite(client.clientId, { name: 'Gate Hidden Site' });
    const contact = newContact({ name: 'Gate Hidden Contact' });
    const profile = { userId: w.worker2.userId, classification: 'contractor', rate: '21.50' };
    const contacts = `/sites/${site.siteId}/contacts`;
    for (const [path, body] of [['/clients', client], ['/sites', site], [contacts, contact], ['/workers', profile]] as const) {
      expectStatus(await call(gate, 'post', path, w.tokens.ceo, body), 201, path);
    }
    const attempts: Array<[string, string, string, unknown, string]> = [
      ['client, another creator', other, '/clients', client, 'ID_IN_USE'],
      ['site, another creator', other, '/sites', site, 'ID_IN_USE'],
      ['site, another client', w.tokens.ceo, '/sites', { ...site, clientId: w.clientId }, 'ID_IN_USE'],
      ['contact, another creator', other, contacts, contact, 'ID_IN_USE'],
      ['contact, another site', w.tokens.ceo, `/sites/${w.siteId}/contacts`, contact, 'ID_IN_USE'],
      ['profile, another creator', other, '/workers', profile, 'PROFILE_EXISTS'],
    ];
    await unchanged(h, [w.companyId], async () => {
      for (const [what, token, path, body, code] of attempts) {
        const res = await call(gate, 'post', path, token, body);
        expect([what, res.status, res.body.error?.code, res.body.data]).toEqual([what, 409, code, undefined]);
        expect([what, JSON.stringify(res.body).includes('Gate Hidden')]).toEqual([what, false]);
      }
    });
  });

  it.todo('G3-61, G3-63 (waits for 3.2): jobs and requests');
  it.todo('G3-61, G3-63 (waits for 3.4): milestones and deliverables');
});

/** 8.1 and 8.2, the types of part 3.1; every one has `jobRequired` false. */
const TYPES_31 = [
  'client_created', 'client_updated', 'client_status_changed', 'site_created', 'site_updated', 'site_status_changed', 'site_pm_reassigned',
  'worker_created', 'worker_classification_changed', 'worker_rate_changed', 'worker_profile_updated', 'pm_profile_updated',
];
const EVENTS_31 = ['ClientCreated', 'SiteCreated', 'SiteStatusChanged'];
/** Registered with part 3.1, written from part 3.2 on (the archive route). */
const REGISTERED_ONLY = { audit: ['site_archived'], events: ['SiteArchived'] };

describe('G3-66 each command and what it records', () => {
  it('G3-66: the types of part 3.1 and their events are registered to the module, none with a job', async () => {
    const { operationalModule } = (await operationalRunner(h)).index;
    const audit = operationalModule.auditEntryTypes ?? [];
    const events = operationalModule.producesEvents ?? [];
    expect(operationalModule.name).toBe('operational');
    for (const [registered, wanted] of [[audit, [...TYPES_31, ...REGISTERED_ONLY.audit]], [events, [...EVENTS_31, ...REGISTERED_ONLY.events]]] as const) {
      expect(wanted.filter((t) => !registered.some((r) => r.type === t))).toEqual([]);
      expect(registered.filter((r) => wanted.includes(r.type) && r.jobRequired)).toEqual([]);
    }
  });

  it('G3-66: each command writes its entry, by the actor, on its object, with the values; events as section 7', async () => {
    const { gate, w } = await fresh();
    const client = newClient();
    const site = newSite(client.clientId, { assignedPmId: w.pm1.userId });
    const contact = newContact();
    const at = `/sites/${site.siteId}`;
    const worker = w.worker2.userId;
    type Values = Record<string, unknown> | null;
    interface Step {
      readonly method: 'post' | 'patch';
      readonly path: string;
      readonly body?: unknown;
      /** Entries the step adds: [type, source object type and id, client, site, previous value, new value]. */
      readonly entries: ReadonlyArray<[string, string, string, string | null, string | null, Values, Values]>;
      readonly events?: ReadonlyArray<[string, string, Record<string, unknown>]>;
      /** By PM1 instead of the CEO. */
      readonly byPm?: true;
    }
    const c = client.clientId;
    const s = site.siteId;
    const pm = w.pm2.userId;
    const status = (value: string) => ({ status: value });
    const contacted = (changedFields: string[]) => ({ contactId: contact.contactId, changedFields });
    const steps: Step[] = [
      {
        method: 'post', path: '/clients', body: { ...client, paymentTermsDays: 20 }, events: [['ClientCreated', c, { clientId: c }]],
        entries: [['client_created', 'Client', c, c, null, null, { status: 'active', paymentTermsDays: 20 }]],
      },
      { method: 'patch', path: `/clients/${c}`, body: { name: 'Gate Other Name' }, entries: [['client_updated', 'Client', c, c, null, null, { changedFields: ['name'] }]] },
      {
        method: 'patch', path: `/clients/${c}`, body: { paymentTermsDays: 45 },
        entries: [['client_updated', 'Client', c, c, null, { paymentTermsDays: 20 }, { changedFields: ['paymentTermsDays'], paymentTermsDays: 45 }]],
      },
      { method: 'post', path: `/clients/${c}/status`, body: status('inactive'), entries: [['client_status_changed', 'Client', c, c, null, status('active'), status('inactive')]] },
      { method: 'post', path: `/clients/${c}/status`, body: status('active'), entries: [['client_status_changed', 'Client', c, c, null, status('inactive'), status('active')]] },
      {
        method: 'post', path: '/sites', body: site, events: [['SiteCreated', s, { siteId: s, clientId: c }]],
        entries: [['site_created', 'Site', s, c, s, null, { status: 'active', siteType: 'office', assignedPmId: w.pm1.userId }]],
      },
      { method: 'patch', path: at, body: { name: 'Gate Other Site' }, entries: [['site_updated', 'Site', s, c, s, null, { changedFields: ['name'] }]] },
      {
        method: 'patch', path: at, body: { siteType: 'retail' },
        entries: [['site_updated', 'Site', s, c, s, { siteType: 'office' }, { changedFields: ['siteType'], siteType: 'retail' }]],
      },
      // The position is two fields of the body, and each is named.
      { method: 'patch', path: at, body: { latitude: 51, longitude: -2 }, entries: [['site_updated', 'Site', s, c, s, null, { changedFields: ['latitude', 'longitude'] }]] },
      {
        method: 'post', path: `${at}/status`, body: status('inactive'), entries: [['site_status_changed', 'Site', s, c, s, status('active'), status('inactive')]],
        events: [['SiteStatusChanged', s, { siteId: s, clientId: c, previousStatus: 'active', newStatus: 'inactive' }]],
      },
      { method: 'patch', path: at, body: { name: 'Gate By The PM' }, byPm: true, entries: [['site_updated', 'Site', s, c, s, null, { changedFields: ['name'] }]] },
      { method: 'post', path: `${at}/pm`, body: { assignedPmId: pm }, entries: [['site_pm_reassigned', 'Site', s, c, s, { assignedPmId: w.pm1.userId }, { assignedPmId: pm }]] },
      { method: 'post', path: `${at}/contacts`, body: contact, entries: [['site_updated', 'Site', s, c, s, null, contacted(['kind', 'name'])]] },
      { method: 'patch', path: `${at}/contacts/${contact.contactId}`, body: { role: 'Warden' }, entries: [['site_updated', 'Site', s, c, s, null, contacted(['role'])]] },
      { method: 'post', path: `${at}/contacts/${contact.contactId}/remove`, entries: [['site_updated', 'Site', s, c, s, null, contacted(['removed'])]] },
      {
        method: 'post', path: '/workers', body: { userId: worker, classification: 'contractor', rate: '21.50' },
        entries: [
          ['worker_created', 'WorkerProfile', worker, null, null, null, { classification: 'contractor' }],
          ['worker_rate_changed', 'WorkerProfile', worker, null, null, null, { rate: 21.5, currency: 'GBP' }],
        ],
      },
      {
        method: 'post', path: `/workers/${worker}/classification`, body: { classification: 'employee' },
        entries: [['worker_classification_changed', 'WorkerProfile', worker, null, null, { classification: 'contractor' }, { classification: 'employee' }]],
      },
      {
        method: 'post', path: `/workers/${worker}/rate`, body: { rate: '22.75' },
        entries: [['worker_rate_changed', 'WorkerProfile', worker, null, null, { rate: 21.5, currency: 'GBP' }, { rate: 22.75, currency: 'GBP' }]],
      },
      { method: 'patch', path: `/workers/${worker}`, body: { profileLabel: 'Gate' }, entries: [['worker_profile_updated', 'WorkerProfile', worker, null, null, null, { changedFields: ['profileLabel'] }]] },
      { method: 'post', path: `/workers/managers/${pm}`, body: { profileLabel: 'Gate' }, entries: [['pm_profile_updated', 'PmProfile', pm, null, null, null, { changedFields: ['profileLabel'] }]] },
    ];
    /** An amount compared as a number (its scale is not part of the value), and the names of fields in no order. */
    const same = (value: unknown): unknown => {
      if (value === null || typeof value !== 'object') return value ?? null;
      const out = { ...(value as Record<string, unknown>) };
      if (out.rate !== undefined) out.rate = Number(out.rate);
      if (Array.isArray(out.changedFields)) out.changedFields = [...out.changedFields].sort();
      return out;
    };
    let auditSeen = (await auditEntries(h, w.companyId)).length;
    let eventsSeen = (await recordedEvents(h, w.companyId)).length;
    for (const step of steps) {
      const label = `${step.method} ${step.path.replace(/[0-9a-f-]{36}/g, ':id')}`;
      const actor = step.byPm ? w.pm1 : w.ceo;
      const res = await call(gate, step.method, step.path, step.byPm ? w.tokens.pm1 : w.tokens.ceo, step.body);
      expect([label, res.body.error, [200, 201].includes(res.status)]).toEqual([label, undefined, true]);
      const entries = (await auditEntries(h, w.companyId)).slice(auditSeen);
      auditSeen += entries.length;
      // A type this part does not pin is ignored until G4 (11.3).
      const pinned = entries.filter((e) => TYPES_31.includes(e.entry_type));
      expect([label, pinned.map((e) => e.entry_type).sort()]).toEqual([label, step.entries.map((e) => e[0]).sort()]);
      for (const [type, objectType, source, clientId, siteId, previous, next] of step.entries) {
        const entry = entries.find((e) => e.entry_type === type)!;
        expect([label, entry.actor_id, entry.actor_role, entry.source_object_type, entry.source_object_id, entry.client_id, entry.site_id, entry.job_id]).toEqual([
          label, actor.userId, step.byPm ? 'pm' : 'ceo', objectType, source, clientId, siteId, null,
        ]);
        expect([label, type, same(entry.previous_value), same(entry.new_value)]).toEqual([label, type, previous, next]);
      }
      const recorded = (await recordedEvents(h, w.companyId)).slice(eventsSeen);
      eventsSeen += recorded.length;
      const events = recorded.filter((e) => EVENTS_31.includes(e.event_type));
      expect([label, events.map((e) => [e.event_type, e.source_object_id, e.payload])]).toEqual([label, step.events ?? []]);
      for (const event of events) expect([event.source_module, event.actor_id, event.job_id]).toEqual(['operational', actor.userId, null]);
    }
  });

  it.todo('G3-66 (waits for 3.2, 3.3, 3.4): job, request, shift, late-hours and milestone types, and site_archived');
});

describe('G3-67 a failed audit or outbox write', () => {
  it.each(WRITES.map((r) => [nameOf(r), r] as const))('G3-67: %s changes nothing when the audit write fails', async (_name, r) => {
    const { gate, w } = await fresh();
    await unchanged(h, [w.companyId], async () => {
      const res = await withAuditInsertRevoked(h, async () => send(gate, r, w, w.tokens.ceo).then((x) => x));
      expect([res.status, res.body.data]).toEqual([500, undefined]);
    });
  });

  it.each<[string, (w: World) => [string, unknown]]>([
    ['creating a client', () => ['/clients', newClient()]],
    ['creating a site', (w) => ['/sites', newSite(w.clientId)]],
    ['a site status change', (w) => [`/sites/${w.siteId}/status`, { status: 'inactive' }]],
  ])('G3-67: %s changes nothing when the outbox write fails', async (_what, make) => {
    const { gate, w } = await fresh();
    const [path, body] = make(w);
    await unchanged(h, [w.companyId], async () => {
      const res = await withRevoked(h, 'intelligence.event_outbox', 'INSERT', async () => call(gate, 'post', path, w.tokens.ceo, body).then((x) => x));
      expect([res.status, res.body.data]).toEqual([500, undefined]);
    });
    expect([200, 201]).toContain((await call(gate, 'post', path, w.tokens.ceo, body)).status);
  });
});

describe('G3-68 personal data stays in its columns', () => {
  it('G3-68: no name, label, contact, access note or address is in the audit log, an event, a log line or an error', async () => {
    const { gate, w } = await fresh();
    const tag = randomUUID().slice(0, 8);
    const mark = (what: string) => `Zq${what}${tag}`;
    const email = `zq.${tag}@gate.example.invalid`;
    const phone = '+44 7700 900123';
    const markers = [
      mark('Client'), mark('Billing'), mark('Site'), mark('Street'), mark('Notes'), mark('Contact'), mark('Role'), mark('Label'),
      mark('Second'), email, phone, `zq2.${tag}@gate.example.invalid`, '+44 7700 900456', `zq3.${tag}@gate.example.invalid`, '+44 7700 900789',
      mark('Hired'),
    ];
    const client = newClient({ name: mark('Client'), billingAddress: mark('Billing'), email, phone });
    const site = newSite(client.clientId, { name: mark('Site'), address: { ...ADDRESS, street: mark('Street') }, accessNotes: mark('Notes') });
    const contact = newContact({ name: mark('Contact'), role: mark('Role'), email, phone });
    const at = `/sites/${site.siteId}`;
    const writes: Array<['post' | 'patch', string, unknown]> = [
      ['post', '/clients', client],
      ['post', '/sites', site],
      ['post', `${at}/contacts`, contact],
      ['patch', `/clients/${client.clientId}`, { name: mark('Second'), billingAddress: mark('Second') }],
      ['patch', at, { accessNotes: mark('Second'), address: { ...ADDRESS, street: mark('Second') } }],
      ['patch', `${at}/contacts/${contact.contactId}`, { name: mark('Second') }],
      ['patch', `/workers/${w.worker1.userId}`, { profileLabel: mark('Label') }],
      ['post', `/workers/managers/${w.pm1.userId}`, { profileLabel: mark('Label') }],
      ['patch', `/clients/${client.clientId}`, { email: `zq2.${tag}@gate.example.invalid`, phone: '+44 7700 900456' }],
      ['patch', `${at}/contacts/${contact.contactId}`, { email: `zq3.${tag}@gate.example.invalid`, phone: '+44 7700 900789' }],
      ['post', '/workers', { userId: w.worker2.userId, classification: 'employee', rate: '10.00', profileLabel: mark('Hired') }],
    ];
    const bodies: string[] = [];
    for (const [method, path, body] of writes) {
      const res = await call(gate, method, path, w.tokens.ceo, body);
      expect([path, res.body.error]).toEqual([path, undefined]);
    }
    // Refusals that carry the values in: a bad body, a reused id, a PM with no right.
    const refused = [
      await call(gate, 'post', '/clients', w.tokens.ceo, { ...client, clientId: randomUUID(), email: `${mark('Client')} at nowhere` }),
      await call(gate, 'patch', at, w.tokens.ceo, { accessNotes: `${mark('Notes')}\u0001` }),
      await call(gate, 'post', '/sites', w.tokens.ceo, { ...site, clientId: w.clientId }),
      await call(gate, 'patch', at, w.tokens.pm2, { name: mark('Site') }),
    ];
    expect(refused.map((r) => r.status)).toEqual([400, 400, 409, 403]);
    bodies.push(...refused.map((r) => JSON.stringify([r.body, r.headers])));
    const held = JSON.stringify([await auditEntries(h, w.companyId), await recordedEvents(h, w.companyId), bodies]);
    expect(markers.filter((m) => held.includes(m))).toEqual([]);
    expect(h.logs.leaks(markers)).toEqual([]);
  });

  it.todo('G3-68 (waits for 3.2, 3.3): titles, reasons, request notes, entry and decision reasons');
});

describe("G3-69 another module and Operational's types", () => {
  const probe: ModuleRegistration = {
    name: 'gate_probe',
    auditEntryTypes: [{ type: 'gate_probe_written', jobRequired: false }],
    producesEvents: [{ type: 'GateProbeWritten', jobRequired: false }],
  };

  it.each<[string, (uow: UnitOfWork, type: string) => Promise<string>, string, string]>([
    ['audit type', (uow, entryType) => uow.audit.append({ entryType, sourceObjectType: 'Gate', sourceObjectId: randomUUID() }), 'client_created', 'gate_probe_written'],
    ['event', (uow, eventType) => uow.events.record({ eventType, sourceObjectType: 'Gate', sourceObjectId: randomUUID(), payload: {} }), 'ClientCreated', 'GateProbeWritten'],
  ])("G3-69: a module writing Operational's %s is refused; its own is written", async (_what, write, theirs, own) => {
    const { unit } = await operationalRunner(h, [probe]);
    const actor = await seedUser(h, { companyId: h.ids.companyA, role: 'ceo' });
    const before = [await auditEntries(h, h.ids.companyA), await recordedEvents(h, h.ids.companyA)];
    await expect(unit('gate_probe', actor, (uow) => write(uow, theirs))).rejects.toThrow();
    expect([await auditEntries(h, h.ids.companyA), await recordedEvents(h, h.ids.companyA)]).toEqual(before);
    await expect(unit('gate_probe', actor, (uow) => write(uow, own))).resolves.toEqual(expect.any(String));
  });
});

describe('G3-71 no staff name or address', () => {
  it('G3-71: after every create and label, no text column of operational holds a user name or e-mail', async () => {
    const { gate, w } = await fresh();
    for (const [, make] of CREATES) {
      const made = make(w);
      expectStatus(await call(gate, 'post', made.path, w.tokens.ceo, made.body), 201, made.path);
    }
    const label = await call(gate, 'post', `/workers/managers/${w.pm2.userId}`, w.tokens.ceo, { profileLabel: 'Gate' });
    expect([200, 201]).toContain(label.status);
    const columns = await h.ownerQuery<{ table: string; column: string }>(
      `SELECT DISTINCT table_name AS table, '' AS column FROM information_schema.columns WHERE table_schema = 'operational'`,
    );
    expect(columns.rows.length).toBeGreaterThan(0);
    const staff = [w.ceo, w.pm1, w.pm2, w.worker1, w.worker2].flatMap((u) => [u.displayName, u.email]);
    // The whole row as text: a name inside a longer value, or in a column of another type, is found too.
    for (const { table } of columns.rows) {
      for (const value of staff) {
        const found = await h.ownerQuery<{ n: number }>(
          `SELECT count(*)::int AS n FROM operational."${table}" t WHERE company_id = $1 AND position(lower($2) in lower(t::text)) > 0`,
          [w.companyId, value],
        );
        expect([table, value, found.rows[0]!.n]).toEqual([table, value, 0]);
      }
    }
  });
});

describe('G3-67 and G3-69 grow', () => {
  it.todo('G3-67 (waits for 3.2, 3.3, 3.4): the commands of those parts');
  it.todo('G3-69 (waits for 3.2, 3.3, 3.4): the types and events of those parts');
});
