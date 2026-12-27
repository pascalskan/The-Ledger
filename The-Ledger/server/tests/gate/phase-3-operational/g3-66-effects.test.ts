/**
 * What a command leaves behind, read back, and what it cannot reach: G3-19, 66, 67, 97, 111 and 144. Spec:
 * docs/backend/phases/PHASE-3-operational.md 3.3, 4.3, 4.11, 5.1, 6.3, 6.4.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { withRevoked } from '../../support/phase1/revoke.ts';
import { holdThenCommit } from '../../support/phase2/seed.ts';
import { start } from '../../support/phase2/http.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import {
  ADDRESS, call, everyRow, expectKeys, expectRefused, expectStatus, newClient, newContact, newSite, once, operationalGate, tokenOf,
  unchanged, world, type Method, type World,
} from '../../support/phase3/api.ts';
import { operationalState, seedWorkerProfile } from '../../support/phase3/part-1.ts';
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

type Row = Record<string, unknown>;

async function done(gate: Gate, method: Method, path: string, token: string, body?: unknown, status = 200): Promise<Row> {
  const res = await call(gate, method, path, token, body);
  expectStatus(res, status, `${method} ${path}`);
  return res.body.data as Row;
}
const read = (gate: Gate, path: string, token: string): Promise<Row> => done(gate, 'get', path, token);
const pick = (row: Row, like: Row): Row => Object.fromEntries(Object.keys(like).map((key) => [key, row[key]]));
const ids = (rows: Row[], key: string): string[] => rows.map((r) => String(r[key])).sort();

describe('G3-97 a contact is reached only under its own site', () => {
  it("G3-97: P2 on a site of their own, and the CEO, edit and remove P1's contact under it: 404, nothing written", async () => {
    const { gate, w } = await fresh();
    const own = newSite(w.clientId, { assignedPmId: w.pm2.userId });
    await done(gate, 'post', '/sites', w.tokens.ceo, own, 201);
    const at = `/sites/${own.siteId}/contacts/${w.contactId}`;
    await unchanged(h, [w.companyId], async () => {
      for (const token of [w.tokens.pm2, w.tokens.ceo]) {
        expectRefused(await call(gate, 'patch', at, token, { name: 'Gate Moved' }), 'NOT_FOUND');
        expectRefused(await call(gate, 'post', `${at}/remove`, token), 'NOT_FOUND');
      }
    });
    // Control: under its own site the CEO reaches it.
    await done(gate, 'patch', `/sites/${w.siteId}/contacts/${w.contactId}`, w.tokens.ceo, { name: 'Gate Reached' });
  });
});

describe('G3-19 two companies that use the same ids', () => {
  it("G3-19: every write of B on the shared ids changes B's rows only, and B's reads and lists hold B's alone", async () => {
    const { gate, w: a } = await fresh();
    const b = await world(h, gate);
    const ceo = a.tokens.ceo;
    // A has history under both ids.
    await done(gate, 'patch', `/clients/${a.clientId}`, ceo, { billingAddress: 'Gate A Billing' });
    await done(gate, 'patch', `/sites/${a.siteId}`, ceo, { address: ADDRESS });

    const t = b.tokens.ceo;
    const client = `/clients/${a.clientId}`;
    const site = `/sites/${a.siteId}`;
    const contact = `${site}/contacts/${a.contactId}`;
    const rowsOfA = async () => (await operationalState(h, a.companyId)).rows;
    const before = await rowsOfA();

    await done(gate, 'post', '/clients', t, newClient({ clientId: a.clientId, name: 'Gate B Client', billingAddress: 'Gate B Billing 0' }), 201);
    await done(gate, 'post', '/sites', t, newSite(a.clientId, { siteId: a.siteId, name: 'Gate B Site', assignedPmId: b.pm1.userId }), 201);
    await done(gate, 'post', `${site}/contacts`, t, newContact({ contactId: a.contactId, name: 'Gate B Contact' }), 201);

    await done(gate, 'patch', client, t, { name: 'Gate B Renamed', billingAddress: 'Gate B Billing 1' });
    await done(gate, 'post', `${client}/status`, t, { status: 'inactive' });
    expect((await read(gate, client, t)).status).toBe('inactive');
    await done(gate, 'post', `${client}/status`, t, { status: 'active' });
    await done(gate, 'patch', site, t, { name: 'Gate B Moved', address: { ...ADDRESS, street: 'Gate B Street' } });
    await done(gate, 'post', `${site}/status`, t, { status: 'inactive' });
    await done(gate, 'post', `${site}/pm`, t, { assignedPmId: b.pm2.userId });
    await done(gate, 'patch', contact, t, { name: 'Gate B Contact Two' });

    const shown = await read(gate, site, t);
    expect([shown.name, shown.status, (shown.assignedPm as Row).userId]).toEqual(['Gate B Moved', 'inactive', b.pm2.userId]);
    expect((shown.contacts as Row[]).map((c) => [c.contactId, c.name, c.removedAt])).toEqual([[a.contactId, 'Gate B Contact Two', null]]);
    await done(gate, 'post', `${contact}/remove`, t);
    expect(((await read(gate, site, t)).contacts as Row[]).map((c) => c.removedAt)).toEqual([expect.any(String)]);
    const mine = await read(gate, client, t);
    expect([mine.name, mine.status, mine.billingAddress]).toEqual(['Gate B Renamed', 'active', 'Gate B Billing 1']);
    expect((await everyRow(gate, `${client}/previous-addresses`, t, 1)).map((r) => r.billingAddress)).toEqual(['Gate B Billing 0']);
    expect((await everyRow(gate, `${site}/previous-addresses`, t, 1)).map((r) => (r.address as Row).street)).toEqual([ADDRESS.street]);

    const worker = `/workers/${b.worker2.userId}`;
    await done(gate, 'post', '/workers', t, { userId: b.worker2.userId, classification: 'contractor', rate: '21.50' }, 201);
    await done(gate, 'post', `${worker}/classification`, t, { classification: 'employee' });
    await done(gate, 'post', `${worker}/rate`, t, { rate: '22.75' });
    await done(gate, 'patch', worker, t, { profileLabel: 'Gate B Label' });
    await done(gate, 'post', `/workers/managers/${b.pm1.userId}`, t, { profileLabel: 'Gate B Lead' });

    expect(await rowsOfA()).toEqual(before);

    const lists: Array<[string, string, string[]]> = [
      ['/clients', 'clientId', [b.clientId, a.clientId]],
      ['/sites', 'siteId', [b.siteId, a.siteId]],
      ['/workers', 'userId', [b.worker1.userId, b.worker2.userId]],
      ['/workers/assignable', 'userId', [b.worker1.userId, b.worker2.userId]],
      ['/workers/managers', 'userId', [b.ceo.userId, b.pm1.userId, b.pm2.userId]],
    ];
    for (const [path, key, want] of lists) expect([path, ids(await everyRow(gate, path, t, 1), key)]).toEqual([path, [...want].sort()]);
  });
});

describe('G3-66 what every command leaves is what is read back', () => {
  it('G3-66: every field of a client, a site and a contact, on create and after each command', async () => {
    const { gate, w } = await fresh();
    const t = w.tokens.ceo;
    const client = newClient({ name: 'Gate Full Client', email: 'Full.Client@gate.example.invalid', phone: '+44 0000 100001', billingAddress: 'Gate Full Billing', paymentTermsDays: 7 });
    const { clientId, ...clientFields } = client as Row & { clientId: string };
    const at = `/clients/${clientId}`;
    await done(gate, 'post', '/clients', t, client, 201);
    const made = await read(gate, at, t);
    expect(pick(made, { ...clientFields, status: '' })).toEqual({ ...clientFields, status: 'active' });
    const edit = { name: 'Gate New Name', email: 'new.client@gate.example.invalid', phone: '+44 0000 100002', billingAddress: 'Gate New Billing', paymentTermsDays: 60 };
    await done(gate, 'patch', at, t, edit);
    expect(pick(await read(gate, at, t), edit)).toEqual(edit);
    for (const status of ['inactive', 'active']) {
      await done(gate, 'post', `${at}/status`, t, { status });
      expect((await read(gate, at, t)).status).toBe(status);
    }

    const site = newSite(clientId, {
      name: 'Gate Full Site', siteType: 'retail', assignedPmId: w.pm1.userId, accessNotes: 'Gate full notes', latitude: 51.5, longitude: -2.25,
    });
    const { siteId, assignedPmId, ...siteFields } = site as unknown as Row & { siteId: string; assignedPmId: string };
    const sat = `/sites/${siteId}`;
    await done(gate, 'post', '/sites', t, site, 201);
    const stored = await read(gate, sat, t);
    expect(pick(stored, { ...siteFields, status: '' })).toEqual({ ...siteFields, status: 'active' });
    expect((stored.assignedPm as Row).userId).toBe(assignedPmId);
    const moved = {
      name: 'Gate Moved Site', siteType: 'office', accessNotes: 'Gate new notes', latitude: 53.25, longitude: -1.5,
      address: { street: 'Gate New Street', city: 'Gate New City', postcode: 'GN1 1GN', country: 'IE' },
    };
    await done(gate, 'patch', sat, t, moved);
    expect(pick(await read(gate, sat, t), moved)).toEqual(moved);
    for (const status of ['inactive', 'active']) {
      await done(gate, 'post', `${sat}/status`, t, { status });
      expect((await read(gate, sat, t)).status).toBe(status);
    }
    await done(gate, 'post', `${sat}/pm`, t, { assignedPmId: w.pm2.userId });
    expect(((await read(gate, sat, t)).assignedPm as Row).userId).toBe(w.pm2.userId);

    const contact = newContact({ kind: 'emergency', name: 'Gate Full Contact', role: 'Warden', phone: '+44 0000 100003', email: 'contact.full@gate.example.invalid' });
    const contactAt = `${sat}/contacts/${contact.contactId}`;
    const one = async () => ((await read(gate, sat, t)).contacts as Row[]).find((c) => c.contactId === contact.contactId)!;
    await done(gate, 'post', `${sat}/contacts`, t, contact, 201);
    expect(await one()).toEqual({ ...contact, removedAt: null });
    const changed = { kind: 'site', name: 'Gate Other Contact', role: 'Keeper', phone: '+44 0000 100004', email: 'contact.other@gate.example.invalid' };
    await done(gate, 'patch', contactAt, t, changed);
    expect(await one()).toEqual({ contactId: contact.contactId, ...changed, removedAt: null });
    await done(gate, 'post', `${contactAt}/remove`, t);
    const removed = await one();
    expect(removed.removedAt).toEqual(expect.any(String));
    await unchanged(h, [w.companyId], async () => {
      await done(gate, 'post', `${contactAt}/remove`, t);
    });
    expect(await one()).toEqual(removed);
    // 5.1: a removed contact takes no edit.
    await unchanged(h, [w.companyId], async () => {
      const res = await call(gate, 'patch', contactAt, t, { name: 'Gate Too Late' });
      expect([res.status, res.body.error?.code]).toEqual([422, 'INVALID_TRANSITION']);
    });
  });

  it('G3-66: the classification, the rate and both labels', async () => {
    const { gate, w } = await fresh();
    const t = w.tokens.ceo;
    const worker = `/workers/${w.worker2.userId}`;
    const made = { classification: 'contractor', profileLabel: 'Gate Joiner' };
    await done(gate, 'post', '/workers', t, { userId: w.worker2.userId, rate: '21.50', ...made }, 201);
    const first = await read(gate, worker, t);
    expect([first.classification, first.profileLabel, Number(first.baseRate), first.rateCurrency]).toEqual(['contractor', 'Gate Joiner', 21.5, 'GBP']);
    await done(gate, 'post', `${worker}/classification`, t, { classification: 'employee' });
    await done(gate, 'post', `${worker}/rate`, t, { rate: '22.75' });
    await done(gate, 'patch', worker, t, { profileLabel: 'Gate Fitter' });
    const then = await read(gate, worker, t);
    expect([then.classification, then.profileLabel, Number(then.baseRate)]).toEqual(['employee', 'Gate Fitter', 22.75]);
    const manager = async () => (await everyRow(gate, '/workers/managers', t, 1)).find((r) => r.userId === w.pm2.userId)?.profileLabel;
    await done(gate, 'post', `/workers/managers/${w.pm2.userId}`, t, { profileLabel: 'Gate Lead' });
    expect(await manager()).toBe('Gate Lead');
  });
});

describe('G3-111 null clears every optional field', () => {
  it('G3-111: the client, site, contact and label fields that may be empty are empty after null', async () => {
    const { gate, w } = await fresh();
    const t = w.tokens.ceo;
    const client = `/clients/${w.clientId}`;
    const site = `/sites/${w.siteId}`;
    const worker = `/workers/${w.worker1.userId}`;
    await done(gate, 'patch', client, t, { email: 'a.client@gate.example.invalid', phone: '+44 0000 200001' });
    await done(gate, 'patch', site, t, { latitude: 51, longitude: -2 });
    await done(gate, 'patch', worker, t, { profileLabel: 'Gate' });
    await done(gate, 'post', `/workers/managers/${w.pm2.userId}`, t, { profileLabel: 'Gate' });

    const clientCleared = { email: null, phone: null, billingAddress: null, paymentTermsDays: null };
    await done(gate, 'patch', client, t, clientCleared);
    expect(pick(await read(gate, client, t), clientCleared)).toEqual(clientCleared);
    const siteCleared = { accessNotes: null, latitude: null, longitude: null };
    await done(gate, 'patch', site, t, siteCleared);
    expect(pick(await read(gate, site, t), siteCleared)).toEqual(siteCleared);
    await done(gate, 'post', `${site}/pm`, t, { assignedPmId: null });
    expect((await read(gate, site, t)).assignedPm).toBeNull();
    const contactCleared = { role: null, phone: null, email: null };
    await done(gate, 'patch', `${site}/contacts/${w.contactId}`, t, contactCleared);
    expect(pick(((await read(gate, site, t)).contacts as Row[])[0]!, contactCleared)).toEqual(contactCleared);
    await done(gate, 'patch', worker, t, { profileLabel: null });
    expect((await read(gate, worker, t)).profileLabel).toBeNull();
    await done(gate, 'post', `/workers/managers/${w.pm2.userId}`, t, { profileLabel: null });
    expect((await everyRow(gate, '/workers/managers', t, 1)).find((r) => r.userId === w.pm2.userId)?.profileLabel).toBeNull();
  });
});

describe('G3-144 each part of a site address alone', () => {
  it.each([
    ['city', 'Gate Other City'],
    ['postcode', 'GO1 1GO'],
    ['country', 'IE'],
  ])('G3-144: a change of the %s alone keeps the old address', async (part, value) => {
    const { gate, w } = await fresh();
    const at = `/sites/${w.siteId}`;
    const before = (await read(gate, at, w.tokens.ceo)).address as Row;
    await done(gate, 'patch', at, w.tokens.ceo, { address: { ...before, [part]: value } });
    expect((await everyRow(gate, `${at}/previous-addresses`, w.tokens.ceo, 1)).map((r) => r.address)).toEqual([before]);
    expect((await read(gate, at, w.tokens.ceo)).address).toEqual({ ...before, [part]: value });
  });
});

describe('G3-67 the second write of a command fails', () => {
  it.each<[string, (w: World) => string, unknown]>([
    ['a billing address change', (w) => `/clients/${w.clientId}`, { billingAddress: 'Gate Never Kept' }],
    ['a site address change', (w) => `/sites/${w.siteId}`, { address: ADDRESS }],
  ])('G3-67: with no INSERT on previous_addresses, %s is 500 and changes nothing', async (_what, path, body) => {
    const { gate, w } = await fresh();
    await unchanged(h, [w.companyId], async () => {
      const res = await withRevoked(h, 'operational.previous_addresses', 'INSERT', async () => call(gate, 'patch', path(w), w.tokens.ceo, body).then((x) => x));
      expect([res.status, res.body.data]).toEqual([500, undefined]);
    });
    await done(gate, 'patch', path(w), w.tokens.ceo, body);
  });

  it('G3-67: with no INSERT on worker_rates, a new profile and a new rate are 500 and leave nothing', async () => {
    const { gate, w } = await fresh();
    const profile = { userId: w.worker2.userId, classification: 'employee', rate: '10.00' };
    const writes: Array<[string, unknown]> = [['/workers', profile], [`/workers/${w.worker1.userId}/rate`, { rate: '33.00' }]];
    await unchanged(h, [w.companyId], async () => {
      for (const [path, body] of writes) {
        const res = await withRevoked(h, 'operational.worker_rates', 'INSERT', async () => call(gate, 'post', path, w.tokens.ceo, body).then((x) => x));
        expect([path, res.status, res.body.data]).toEqual([path, 500, undefined]);
      }
    });
    await done(gate, 'post', '/workers', w.tokens.ceo, profile, 201);
  });
});

describe('G3-61 two people send the same new id at once', () => {
  // The written table is held, so that both have found nothing and both are inside their insert when it is let go.
  const held = (table: string) => holdThenCommit(h, `LOCK TABLE operational.${table} IN EXCLUSIVE MODE`, []);

  it.each<[string, string, (w: World) => [string, unknown], string]>([
    ['a client', 'clients', () => ['/clients', newClient()], 'ID_IN_USE'],
    ['a site', 'sites', (w) => ['/sites', newSite(w.clientId)], 'ID_IN_USE'],
    ['a contact', 'site_contacts', (w) => [`/sites/${w.siteId}/contacts`, newContact()], 'ID_IN_USE'],
    ['a worker profile', 'worker_profiles', (w) => ['/workers', { userId: w.worker2.userId, classification: 'employee', rate: '10.00' }], 'PROFILE_EXISTS'],
  ])('G3-61: %s by two CEOs held together: one 201 and one 409, never 500', async (_what, table, make, code) => {
    const { gate, w } = await fresh();
    const second = await seedUser(h, { companyId: w.companyId, role: 'ceo' });
    const secondToken = await tokenOf(gate, second);
    const [path, body] = make(w);
    const hold = await held(table);
    let answers: Array<ReturnType<typeof start>> = [];
    try {
      answers = [w.tokens.ceo, secondToken].map((token) => start(call(gate, 'post', path, token, body)));
      await waitForLockWaiters(h, 2);
    } finally {
      await hold.release();
    }
    const got = await Promise.all(answers);
    expect(got.map((r) => [r.status, r.body.error?.code]).sort()).toEqual([[201, undefined], [409, code]]);
  });

  it('G3-61: one contact id under two sites, so that no lock of a parent orders them: one 201 and one 409', async () => {
    const { gate, w } = await fresh();
    const other = newSite(w.clientId);
    await done(gate, 'post', '/sites', w.tokens.ceo, other, 201);
    const second = await seedUser(h, { companyId: w.companyId, role: 'ceo' });
    const secondToken = await tokenOf(gate, second);
    const contact = newContact();
    const hold = await held('site_contacts');
    let answers: Array<ReturnType<typeof start>> = [];
    try {
      answers = [[w.siteId, w.tokens.ceo], [other.siteId, secondToken]].map(([siteId, token]) =>
        start(call(gate, 'post', `/sites/${siteId}/contacts`, token!, contact)));
      await waitForLockWaiters(h, 2);
    } finally {
      await hold.release();
    }
    expect((await Promise.all(answers)).map((r) => [r.status, r.body.error?.code]).sort()).toEqual([[201, undefined], [409, 'ID_IN_USE']]);
  });

  it('G3-61: the same actor twice, held together: one 201 and one 200', async () => {
    const { gate, w } = await fresh();
    const client = newClient();
    const hold = await held('clients');
    let answers: Array<ReturnType<typeof start>> = [];
    try {
      answers = [0, 1].map(() => start(call(gate, 'post', '/clients', w.tokens.ceo, client)));
      await waitForLockWaiters(h, 2);
    } finally {
      await hold.release();
    }
    expect((await Promise.all(answers)).map((r) => r.status).sort()).toEqual([200, 201]);
  });
});

describe('G3-92 a key taken twice', () => {
  it.each([
    ['clients', ['clients_pkey']],
    ['sites', ['sites_pkey', 'sites_site_id_client_id_key']],
    ['worker_profiles', ['worker_profiles_pkey']],
  ])('G3-92: the owner inserting a row of operational.%s again is refused as a duplicate', async (table, names) => {
    const { w } = await fresh();
    const error = await h
      .ownerQuery(`INSERT INTO operational.${table} SELECT * FROM operational.${table} WHERE company_id = $1`, [w.companyId])
      .then(() => undefined, (e: { code?: string; constraint?: string }) => e);
    expect(error?.code).toBe('23505');
    expect(names).toContain(error?.constraint);
  });
});

describe('G3-65 and G3-156 values the API refuses', () => {
  it('G3-156: a country that is no ISO code, a rate of 0 and a rate of three decimals are 400', async () => {
    const { gate, w } = await fresh();
    const t = w.tokens.ceo;
    await unchanged(h, [w.companyId], async () => {
      expectRefused(await call(gate, 'post', '/sites', t, newSite(w.clientId, { address: { ...ADDRESS, country: 'ZZ' } })), 'VALIDATION_ERROR');
      expectRefused(await call(gate, 'patch', `/sites/${w.siteId}`, t, { address: { ...ADDRESS, country: 'ZZ' } }), 'VALIDATION_ERROR');
      for (const rate of ['0', '0.00', '10.005', '-1']) {
        expectRefused(await call(gate, 'post', '/workers', t, { userId: w.worker2.userId, classification: 'employee', rate }), 'VALIDATION_ERROR', rate);
        expectRefused(await call(gate, 'post', `/workers/${w.worker1.userId}/rate`, t, { rate }), 'VALIDATION_ERROR', rate);
      }
    });
  });
});

describe('G3-17 the lists, exactly', () => {
  it("G3-17: both worker lists and the managers list a PM gets are exactly the seed's people, and the views are complete", async () => {
    const { gate, w } = await fresh();
    const gone = await seedUser(h, { companyId: w.companyId, role: 'worker', status: 'deactivated' });
    const invited = await seedUser(h, { companyId: w.companyId, role: 'worker', status: 'invited' });
    await seedUser(h, { companyId: w.companyId, role: 'pm', status: 'deactivated' });
    for (const user of [gone, invited]) await seedWorkerProfile(h, w.companyId, user.userId, w.ceo.userId);
    // Without a rate a CEO's view could not be built; a PM's list reads none.
    const pm = w.tokens.pm2;
    const list = async (path: string) => ids(await everyRow(gate, path, pm, 1), 'userId');
    // 6.3: the view carries `archived`, so the profile of an archived worker is listed; only the picker is active people.
    expect(await list('/workers')).toEqual([w.worker1.userId, gone.userId, invited.userId].sort());
    expect(await list('/workers/assignable')).toEqual([w.worker1.userId]);
    expect(await list('/workers/managers')).toEqual([w.ceo.userId, w.pm1.userId, w.pm2.userId].sort());

    const sites = await everyRow(gate, '/sites', pm, 200);
    expect(ids(sites, 'siteId')).toEqual([w.siteId]);
    expectKeys(sites[0], 'site');
    const clients = await everyRow(gate, '/clients', pm, 200);
    expect(ids(clients, 'clientId')).toEqual([w.clientId]);
    expectKeys(clients[0], 'client');
    expectKeys(await read(gate, `/clients/${w.clientId}`, pm), 'client');
  });

  it('G3-17: status, clientId and assignedPmId each keep exactly their rows', async () => {
    const { gate, w } = await fresh();
    const t = w.tokens.ceo;
    const client = newClient();
    const site = newSite(client.clientId, { assignedPmId: w.pm2.userId });
    await done(gate, 'post', '/clients', t, client, 201);
    await done(gate, 'post', '/sites', t, site, 201);
    await done(gate, 'post', `/clients/${client.clientId}/status`, t, { status: 'inactive' });
    await done(gate, 'post', `/sites/${site.siteId}/status`, t, { status: 'inactive' });
    const filtered: Array<[string, string, string[]]> = [
      ['/clients?status=active', 'clientId', [w.clientId]],
      ['/clients?status=inactive', 'clientId', [client.clientId]],
      ['/sites?status=active', 'siteId', [w.siteId]],
      ['/sites?status=inactive', 'siteId', [site.siteId]],
      [`/sites?clientId=${client.clientId}`, 'siteId', [site.siteId]],
      [`/sites?assignedPmId=${w.pm1.userId}`, 'siteId', [w.siteId]],
      [`/sites?assignedPmId=${w.pm2.userId}`, 'siteId', [site.siteId]],
      [`/sites?clientId=${w.clientId}&assignedPmId=${w.pm2.userId}`, 'siteId', []],
    ];
    for (const [path, key, want] of filtered) expect([path, ids(await everyRow(gate, path, t, 1), key)]).toEqual([path, want]);
  });
});

describe('G3-107 the last page', () => {
  it('G3-107: three clients two a page: a full page with more, then a short one with none', async () => {
    const { gate, w } = await fresh();
    for (let i = 0; i < 2; i += 1) await done(gate, 'post', '/clients', w.tokens.ceo, newClient({ clientId: randomUUID() }), 201);
    const first = (await call(gate, 'get', '/clients?limit=2', w.tokens.ceo)).body;
    expect([first.data.length, first.pagination.hasMore, typeof first.pagination.nextCursor]).toEqual([2, true, 'string']);
    const last = (await call(gate, 'get', `/clients?limit=2&cursor=${first.pagination.nextCursor}`, w.tokens.ceo)).body;
    expect([last.data.length, last.pagination.hasMore, last.pagination.nextCursor]).toEqual([1, false, null]);
  });
});
