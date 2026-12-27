/**
 * G3-28, 31, 33, 65, 93 (second half), 101, 106, 111, 166 and 169 through the API. Spec:
 * docs/backend/phases/PHASE-3-operational.md 4.5, 5, 6, 8, 9.5, 9.12.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Gate } from '../../support/phase2/http.ts';
import {
  ADDRESS, call, expectRefused, expectStatus, newClient, newContact, newSite, once, operationalGate, unchanged, world,
  type Method, type World,
} from '../../support/phase3/api.ts';
import { auditEntries, seedSite, seedContact, seedWorkerProfile, seedWorkerRate } from '../../support/phase3/part-1.ts';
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

describe('G3-28 a site stays with its client', () => {
  it('G3-28: a site edit that names a client is 400', async () => {
    const { gate, w } = await fresh();
    const other = newClient();
    expectStatus(await call(gate, 'post', '/clients', w.tokens.ceo, other), 201);
    await unchanged(h, [w.companyId], async () =>
      expectRefused(await call(gate, 'patch', `/sites/${w.siteId}`, w.tokens.ceo, { clientId: other.clientId }), 'VALIDATION_ERROR'));
  });
});

describe('G3-31 an archived site takes no write', () => {
  it('G3-31: edit, status, PM and the three contact commands are 422 SITE_ARCHIVED', async () => {
    const { gate, w } = await fresh();
    const siteId = await seedSite(h, w.companyId, w.clientId, w.ceo.userId, { assignedPmId: w.pm1.userId });
    const contactId = await seedContact(h, w.companyId, siteId, w.ceo.userId);
    await h.ownerQuery(`UPDATE operational.sites SET status = 'archived', archived_at = now(), archived_by = $2 WHERE site_id = $1`, [siteId, w.ceo.userId]);
    const at = `/sites/${siteId}`;
    const commands: Array<[Method, string, unknown?]> = [
      ['patch', at, { name: 'Gate Edited' }],
      ['post', `${at}/status`, { status: 'inactive' }],
      ['post', `${at}/pm`, { assignedPmId: w.pm2.userId }],
      ['post', `${at}/contacts`, newContact()],
      ['patch', `${at}/contacts/${contactId}`, { name: 'Gate Edited' }],
      ['post', `${at}/contacts/${contactId}/remove`],
    ];
    await unchanged(h, [w.companyId], async () => {
      for (const [method, path, body] of commands) expectRefused(await call(gate, method, path, w.tokens.ceo, body), 'SITE_ARCHIVED', `${method} ${path}`);
    });
  });

  it.todo('G3-31 (waits for 3.2): a new job at an archived site is refused');
});

describe('G3-33 a worker profile has one of two classifications', () => {
  it.each<[string, Record<string, unknown>]>([
    ['none', {}],
    ['subcontractor', { classification: 'subcontractor' }],
    ['null', { classification: null }],
  ])('G3-33: a profile with classification %s is 400', async (_what, more) => {
    const { gate, w } = await fresh();
    await unchanged(h, [w.companyId], async () =>
      expectRefused(await call(gate, 'post', '/workers', w.tokens.ceo, { userId: w.worker2.userId, rate: '10.00', ...more }), 'VALIDATION_ERROR'));
  });
});

describe('G3-65 the value already held writes nothing', () => {
  it('G3-65: the same rate, client status, site status, classification and PM label answer 200 and write nothing', async () => {
    const { gate, w } = await fresh();
    const worker = `/workers/${w.worker1.userId}`;
    expectStatus(await call(gate, 'post', `/workers/managers/${w.pm1.userId}`, w.tokens.ceo, { profileLabel: 'Gate Lead' }), 200);
    await unchanged(h, [w.companyId], async () => {
      const same: Array<[string, unknown]> = [
        [`${worker}/rate`, { rate: '7391.17' }],
        [`${worker}/classification`, { classification: 'employee' }],
        [`/clients/${w.clientId}/status`, { status: 'active' }],
        [`/sites/${w.siteId}/status`, { status: 'active' }],
        [`/sites/${w.siteId}/pm`, { assignedPmId: w.pm1.userId }],
        [`/workers/managers/${w.pm1.userId}`, { profileLabel: 'Gate Lead' }],
      ];
      for (const [path, body] of same) expectStatus(await call(gate, 'post', path, w.tokens.ceo, body), 200, path);
    });
  });

  it.todo('G3-65 (waits for 3.2): the same assignment again');
});

describe('G3-101 what the audit holds of a change', () => {
  const text = (value: unknown): string => JSON.stringify(value);

  it('G3-101: payment terms and site type with previous and new, the contact id, and no address old or new', async () => {
    const { gate, w } = await fresh();
    expectStatus(await call(gate, 'patch', `/clients/${w.clientId}`, w.tokens.ceo, { paymentTermsDays: 45, billingAddress: 'Gate Audit Billing' }), 200);
    const site = `/sites/${w.siteId}`;
    expectStatus(await call(gate, 'patch', site, w.tokens.ceo, { siteType: 'retail', address: { ...ADDRESS, street: 'Gate Audit Street' } }), 200);
    expectStatus(await call(gate, 'patch', `${site}/contacts/${w.contactId}`, w.tokens.ceo, { phone: '+44 0000 000999' }), 200);

    const [client] = await auditEntries(h, w.companyId, { type: 'client_updated' });
    expect([text(client!.previous_value).includes('30'), text(client!.new_value).includes('45')]).toEqual([true, true]);
    const updates = await auditEntries(h, w.companyId, { type: 'site_updated' });
    expect(updates).toHaveLength(2);
    expect([text(updates[0]!.previous_value).includes('office'), text(updates[0]!.new_value).includes('retail')]).toEqual([true, true]);
    expect(text([updates[1]!.previous_value, updates[1]!.new_value, updates[1]!.metadata])).toContain(w.contactId);
    const all = text(await auditEntries(h, w.companyId));
    for (const secret of ['Gate Audit Billing', 'MARKER-BILLING-ADDRESS', 'Gate Audit Street', 'Gate Street 1', '000999', '000111']) {
      expect([secret, all.includes(secret)]).toEqual([secret, false]);
    }
  });
});

describe('G3-106 nobody acts on their own pay', () => {
  it('G3-106: a CEO with a worker profile is 403 OWN_PAY on their own base rate and classification', async () => {
    const { gate, w } = await fresh();
    // Seeded as owner: no route gives a CEO a profile.
    await seedWorkerProfile(h, w.companyId, w.ceo.userId, w.ceo.userId);
    await seedWorkerRate(h, w.companyId, w.ceo.userId, w.ceo.userId, { rate: '30.00' });
    const own = `/workers/${w.ceo.userId}`;
    await unchanged(h, [w.companyId], async () => {
      expectRefused(await call(gate, 'post', `${own}/rate`, w.tokens.ceo, { rate: '31.00' }), 'OWN_PAY');
      expectRefused(await call(gate, 'post', `${own}/classification`, w.tokens.ceo, { classification: 'contractor' }), 'OWN_PAY');
    });
    // Twin: the same two on another person.
    const other = `/workers/${w.worker1.userId}`;
    expectStatus(await call(gate, 'post', `${other}/rate`, w.tokens.ceo, { rate: '31.00' }), 200);
    expectStatus(await call(gate, 'post', `${other}/classification`, w.tokens.ceo, { classification: 'contractor' }), 200);
  });
});

describe('G3-111 PATCH: omitted, null and half a pair', () => {
  it('G3-111: an omitted field is unchanged, null clears an optional one and is 400 for a required one', async () => {
    const { gate, w } = await fresh();
    const site = `/sites/${w.siteId}`;
    expectStatus(await call(gate, 'patch', site, w.tokens.ceo, { latitude: 51.5, longitude: -0.25 }), 200);
    const renamed = await call(gate, 'patch', site, w.tokens.ceo, { name: 'Gate Omitted' });
    expectStatus(renamed, 200);
    expect([renamed.body.data.accessNotes, renamed.body.data.latitude, renamed.body.data.longitude]).toEqual(['MARKER-ACCESS-NOTES', 51.5, -0.25]);
    const cleared = await call(gate, 'patch', site, w.tokens.ceo, { accessNotes: null, latitude: null, longitude: null });
    expectStatus(cleared, 200);
    expect([cleared.body.data.accessNotes, cleared.body.data.latitude, cleared.body.data.longitude, cleared.body.data.name]).toEqual([
      null, null, null, 'Gate Omitted',
    ]);
    const billing = await call(gate, 'patch', `/clients/${w.clientId}`, w.tokens.ceo, { billingAddress: null });
    expectStatus(billing, 200);
    expect([billing.body.data.billingAddress, billing.body.data.paymentTermsDays]).toEqual([null, 30]);
  });

  it.each<[string, (w: World) => string, unknown]>([
    ['a null site name', (w) => `/sites/${w.siteId}`, { name: null }],
    ['a null address', (w) => `/sites/${w.siteId}`, { address: null }],
    ['a part of an address', (w) => `/sites/${w.siteId}`, { address: { street: 'Gate Only' } }],
    ['a latitude alone', (w) => `/sites/${w.siteId}`, { latitude: 51.5 }],
    ['a longitude alone', (w) => `/sites/${w.siteId}`, { longitude: 0 }],
    ['a null client name', (w) => `/clients/${w.clientId}`, { name: null }],
    ['a null contact name', (w) => `/sites/${w.siteId}/contacts/${w.contactId}`, { name: null }],
  ])('G3-111: %s is 400', async (_what, path, body) => {
    const { gate, w } = await fresh();
    await unchanged(h, [w.companyId], async () => expectRefused(await call(gate, 'patch', path(w), w.tokens.ceo, body), 'VALIDATION_ERROR'));
  });
});

describe('G3-166 who is eligible', () => {
  it('G3-166: a site for an inactive client is 422; after the client is active again, 201', async () => {
    const { gate, w } = await fresh();
    const status = `/clients/${w.clientId}/status`;
    expectStatus(await call(gate, 'post', status, w.tokens.ceo, { status: 'inactive' }), 200);
    const site = newSite(w.clientId);
    await unchanged(h, [w.companyId], async () => expectRefused(await call(gate, 'post', '/sites', w.tokens.ceo, site), 'NOT_ELIGIBLE'));
    expectStatus(await call(gate, 'post', status, w.tokens.ceo, { status: 'active' }), 200);
    expectStatus(await call(gate, 'post', '/sites', w.tokens.ceo, site), 201);
  });

  it.each(['worker', 'deactivated PM'])('G3-166: a %s as site PM, on create and on reassign, is 422', async (who) => {
    const { gate, w } = await fresh();
    const bad = who === 'worker' ? w.worker1 : await seedUser(h, { companyId: w.companyId, role: 'pm', status: 'deactivated' });
    await unchanged(h, [w.companyId], async () => {
      expectRefused(await call(gate, 'post', '/sites', w.tokens.ceo, newSite(w.clientId, { assignedPmId: bad.userId })), 'NOT_ELIGIBLE', 'create');
      expectRefused(await call(gate, 'post', `/sites/${w.siteId}/pm`, w.tokens.ceo, { assignedPmId: bad.userId }), 'NOT_ELIGIBLE', 'reassign');
    });
    expectStatus(await call(gate, 'post', '/sites', w.tokens.ceo, newSite(w.clientId, { assignedPmId: w.pm2.userId })), 201);
    expectStatus(await call(gate, 'post', `/sites/${w.siteId}/pm`, w.tokens.ceo, { assignedPmId: w.pm2.userId }), 200);
    // A CEO may be a site's PM.
    expectStatus(await call(gate, 'post', `/sites/${w.siteId}/pm`, w.tokens.ceo, { assignedPmId: w.ceo.userId }), 200);
  });

  it.each(['pm', 'deactivated worker'])('G3-166: a worker profile for a %s is 422', async (who) => {
    const { gate, w } = await fresh();
    const bad = who === 'pm' ? w.pm2 : await seedUser(h, { companyId: w.companyId, role: 'worker', status: 'deactivated' });
    const body = (userId: string) => ({ userId, classification: 'employee', rate: '10.00' });
    await unchanged(h, [w.companyId], async () => expectRefused(await call(gate, 'post', '/workers', w.tokens.ceo, body(bad.userId)), 'NOT_ELIGIBLE'));
    expectStatus(await call(gate, 'post', '/workers', w.tokens.ceo, body(w.worker2.userId)), 201);
  });

  it('G3-166: a PM label for a worker is 422; for a PM it is stored', async () => {
    const { gate, w } = await fresh();
    await unchanged(h, [w.companyId], async () =>
      expectRefused(await call(gate, 'post', `/workers/managers/${w.worker1.userId}`, w.tokens.ceo, { profileLabel: 'Gate' }), 'NOT_ELIGIBLE'));
    const res = await call(gate, 'post', `/workers/managers/${w.pm2.userId}`, w.tokens.ceo, { profileLabel: 'Gate' });
    expectStatus(res, 200);
    expect(res.body.data).toEqual({ userId: w.pm2.userId, displayName: w.pm2.displayName, profileLabel: 'Gate' });
  });
});

describe('G3-169 GET /workers/me', () => {
  it('G3-169: a worker gets profileLabel only; a PM and the CEO are 403', async () => {
    const { gate, w } = await fresh();
    expectStatus(await call(gate, 'patch', `/workers/${w.worker1.userId}`, w.tokens.ceo, { profileLabel: 'Gate Joiner' }), 200);
    const mine = await call(gate, 'get', '/workers/me', w.tokens.worker1);
    expectStatus(mine, 200);
    expect(mine.body.data).toEqual({ profileLabel: 'Gate Joiner' });
    for (const manager of [w.tokens.pm1, w.tokens.ceo]) expectRefused(await call(gate, 'get', '/workers/me', manager), 'FORBIDDEN');
  });
});

describe('G3-93 two rates of one instant', () => {
  it.each([
    ['larger', '11.00', '12.00'],
    ['smaller', '12.00', '11.00'],
  ])('G3-93: of two rows with one set_at, the higher seq is in force (it holds the %s amount)', async (_what, first, second) => {
    const { gate, w } = await fresh();
    await seedWorkerProfile(h, w.companyId, w.worker2.userId, w.ceo.userId);
    const setAt = new Date(Date.now() - 3_600_000);
    await seedWorkerRate(h, w.companyId, w.worker2.userId, w.ceo.userId, { setAt, rate: first });
    await seedWorkerRate(h, w.companyId, w.worker2.userId, w.ceo.userId, { setAt, rate: second });
    const read = await call(gate, 'get', `/workers/${w.worker2.userId}`, w.tokens.ceo);
    expectStatus(read, 200);
    expect(Number(read.body.data.baseRate)).toBe(Number(second));
    const listed = await call(gate, 'get', '/workers?limit=200', w.tokens.ceo);
    const row = listed.body.data.find((r: { userId: string }) => r.userId === w.worker2.userId);
    expect(Number(row?.baseRate)).toBe(Number(second));
  });
});
