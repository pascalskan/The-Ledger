/**
 * G3-144 and 145: previous addresses (T3-13, D-29). Spec: docs/backend/phases/PHASE-3-operational.md 3.3, 6.3, 9.12.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Gate } from '../../support/phase2/http.ts';
import {
  ADDRESS, call, everyRow, expectRefused, expectStatus, newClient, newSite, once, operationalGate, unchanged, world, type World,
} from '../../support/phase3/api.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
import { withAuditInsertRevoked } from '../../support/unit-helpers.ts';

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

interface Kept {
  client_id: string | null;
  site_id: string | null;
  billing_address: string | null;
  address_street: string | null;
  replaced_by: string;
  age: number;
}

const kept = async (w: World): Promise<Kept[]> =>
  (await h.ownerQuery<Kept>(
    `SELECT client_id, site_id, billing_address, address_street, replaced_by, extract(epoch FROM now() - replaced_at)::float8 AS age
       FROM operational.previous_addresses WHERE company_id = $1 ORDER BY replaced_at, address_id`,
    [w.companyId],
  )).rows;

const clientPath = (w: World) => `/clients/${w.clientId}`;
const sitePath = (w: World) => `/sites/${w.siteId}`;
const SEEDED_STREET = { street: 'Gate Street 1', city: 'Gateford', postcode: 'GA1 1TE', country: 'GB' };

describe('G3-144 one row for each real change', () => {
  it("G3-144: a billing address changed twice and cleared keeps three old values, who and when; the value held again none", async () => {
    const { gate, w } = await fresh();
    const actors = [w.tokens.pm1, w.tokens.ceo, w.tokens.pm1];
    for (const [i, billingAddress] of (['Gate Billing B', 'Gate Billing C', null] as const).entries()) {
      for (let twice = 0; twice < 2; twice += 1) {
        expectStatus(await call(gate, 'patch', clientPath(w), actors[i], { billingAddress }), 200);
      }
    }
    const rows = await kept(w);
    expect(rows.map((r) => [r.client_id, r.site_id, r.billing_address, r.address_street, r.replaced_by])).toEqual([
      [w.clientId, null, 'MARKER-BILLING-ADDRESS', null, w.pm1.userId],
      [w.clientId, null, 'Gate Billing B', null, w.ceo.userId],
      [w.clientId, null, 'Gate Billing C', null, w.pm1.userId],
    ]);
    for (const row of rows) expect(row.age).toBeLessThan(120);
  });

  it('G3-144: a changed site address keeps the old one; the same address and another field keep nothing', async () => {
    const { gate, w } = await fresh();
    expectStatus(await call(gate, 'patch', sitePath(w), w.tokens.ceo, { address: SEEDED_STREET, name: 'Gate Same Address' }), 200);
    expect(await kept(w)).toEqual([]);
    for (let twice = 0; twice < 2; twice += 1) expectStatus(await call(gate, 'patch', sitePath(w), w.tokens.ceo, { address: ADDRESS }), 200);
    expect((await kept(w)).map((r) => [r.client_id, r.site_id, r.billing_address, r.address_street])).toEqual([
      [null, w.siteId, null, 'Gate Street 1'],
    ]);
    const read = await call(gate, 'get', `${sitePath(w)}/previous-addresses`, w.tokens.pm2);
    expectStatus(read, 200);
    expect(read.body.data).toEqual([
      { address: SEEDED_STREET, replacedAt: expect.any(String), replacedBy: { userId: w.ceo.userId, displayName: w.ceo.displayName, archived: false } },
    ]);
  });

  it('G3-144: creating with an address, and giving a first address to a client that had none, keep nothing', async () => {
    const { gate, w } = await fresh();
    const client = newClient({ billingAddress: 'Gate First Billing' });
    const bare = newClient();
    for (const [path, body] of [['/clients', client], ['/clients', bare], ['/sites', newSite(client.clientId)]] as const) {
      expectStatus(await call(gate, 'post', path, w.tokens.ceo, body), 201, path);
    }
    expectStatus(await call(gate, 'patch', `/clients/${bare.clientId}`, w.tokens.ceo, { billingAddress: 'Gate Given' }), 200);
    expect(await kept(w)).toEqual([]);
  });

  it.each<[string, (w: World) => string, unknown]>([
    ['a billing address', clientPath, { billingAddress: 'Gate Never Stored' }],
    ['a site address', sitePath, { address: ADDRESS }],
  ])('G3-144: when the audit write fails on %s change, neither the change nor the row is stored', async (_what, path, body) => {
    const { gate, w } = await fresh();
    await unchanged(h, [w.companyId], async () => {
      const res = await withAuditInsertRevoked(h, async () => call(gate, 'patch', path(w), w.tokens.ceo, body).then((x) => x));
      expect(res.status).toBe(500);
    });
    expectStatus(await call(gate, 'patch', path(w), w.tokens.ceo, body), 200);
    expect(await kept(w)).toHaveLength(1);
  });
});

describe('G3-145 reading previous addresses', () => {
  /** Two clients and two sites with history; the second pair is P2's. */
  const setup = once(async () => {
    const { gate, w } = await fresh();
    const theirs = newClient({ billingAddress: 'Gate Secret Billing 0' });
    const theirSite = newSite(theirs.clientId, { assignedPmId: w.pm2.userId });
    expectStatus(await call(gate, 'post', '/clients', w.tokens.pm2, theirs), 201);
    expectStatus(await call(gate, 'post', '/sites', w.tokens.ceo, theirSite), 201);
    for (let i = 1; i <= 3; i += 1) {
      expectStatus(await call(gate, 'patch', `/clients/${theirs.clientId}`, w.tokens.pm2, { billingAddress: `Gate Secret Billing ${i}` }), 200);
      expectStatus(await call(gate, 'patch', `/sites/${theirSite.siteId}`, w.tokens.pm2, { address: { ...ADDRESS, street: `Gate Secret Street ${i}` } }), 200);
    }
    expectStatus(await call(gate, 'patch', clientPath(w), w.tokens.ceo, { billingAddress: 'Gate Own Billing' }), 200);
    expectStatus(await call(gate, 'patch', sitePath(w), w.tokens.ceo, { address: ADDRESS }), 200);
    const paths = [`/clients/${theirs.clientId}/previous-addresses`, `/sites/${theirSite.siteId}/previous-addresses`] as const;
    return { gate, w, paths };
  });

  it("G3-145: P1 pages those of P2's client and site: newest first, each once, the parent's only", async () => {
    const { gate, w, paths } = await setup();
    const billing = await everyRow(gate, paths[0], w.tokens.pm1, 1);
    expect(billing.map((r) => r.billingAddress)).toEqual(['Gate Secret Billing 2', 'Gate Secret Billing 1', 'Gate Secret Billing 0']);
    for (const row of billing) expect(Object.keys(row).sort()).toEqual(['billingAddress', 'replacedAt', 'replacedBy']);
    const streets = await everyRow(gate, paths[1], w.tokens.pm1, 1);
    expect(streets.map((r) => (r.address as { street: string }).street)).toEqual(['Gate Secret Street 2', 'Gate Secret Street 1', ADDRESS.street]);
    for (const row of streets) expect(Object.keys(row).sort()).toEqual(['address', 'replacedAt', 'replacedBy']);
  });

  it('G3-145: a cursor whose time is in year 0000 is 400 on both lists', async () => {
    const { gate, w, paths } = await setup();
    for (const path of paths) {
      const first = await call(gate, 'get', `${path}?limit=1`, w.tokens.ceo);
      expectStatus(first, 200, path);
      const real = Buffer.from((first.body as { pagination: { nextCursor: string } }).pagination.nextCursor, 'base64url').toString('utf8');
      // The cursor's own keys, with only the year of the time changed (6.5).
      const bent = real.replace(/\d{4}(-\d\d-\d\dT)/, '0000$1');
      expect(bent).not.toBe(real);
      const res = await call(gate, 'get', `${path}?limit=1&cursor=${Buffer.from(bent).toString('base64url')}`, w.tokens.ceo);
      expectRefused(res, 'VALIDATION_ERROR', path);
    }
  });

  it("G3-145: a worker is 403; B's CEO with A's ids, and anyone with an unknown id, 404", async () => {
    const { gate, w, paths } = await setup();
    const other = await world(h, gate);
    for (const path of paths) {
      expectRefused(await call(gate, 'get', path, w.tokens.worker1), 'FORBIDDEN', path);
      expectRefused(await call(gate, 'get', path, other.tokens.ceo), 'NOT_FOUND', path);
    }
    for (const parent of ['clients', 'sites']) {
      expectRefused(await call(gate, 'get', `/${parent}/${randomUUID()}/previous-addresses`, w.tokens.ceo), 'NOT_FOUND', parent);
    }
  });

  it('G3-145: the old addresses are in no audit entry, event or log line', async () => {
    const { w } = await setup();
    const old = ['Gate Secret Billing', 'Gate Secret Street', 'MARKER-BILLING-ADDRESS'];
    const held = JSON.stringify([await auditEntries(h, w.companyId), await recordedEvents(h, w.companyId)]);
    expect(old.filter((text) => held.includes(text))).toEqual([]);
    expect(h.logs.leaks(old)).toEqual([]);
  });
});
