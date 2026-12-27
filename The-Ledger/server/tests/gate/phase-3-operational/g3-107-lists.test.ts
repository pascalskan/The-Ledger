/**
 * G3-107 and 109: paging. Spec: docs/backend/phases/PHASE-3-operational.md 6.3, 6.5, 9.12.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { call, everyRow, expectKeys, expectStatus, once, operationalGate, world, type Page, type World } from '../../support/phase3/api.ts';
import { seedClient, seedContact, seedPmProfile, seedPreviousAddress, seedSite, seedWorkerProfile } from '../../support/phase3/part-1.ts';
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

describe('G3-107 workers who can be assigned', () => {
  /**
   * 230 more workers: one in fifty invited and one deactivated, both with profiles; every tenth of the rest with a
   * profile, so most users a page scans have none.
   */
  const many = once(async () => {
    const gate = await app();
    const w = await world(h, gate);
    const made = await h.ownerQuery<{ user_id: string; g: number }>(
      `WITH n AS MATERIALIZED (SELECT gen_random_uuid() AS id, g FROM generate_series(1, 230) AS g),
       u AS (INSERT INTO identity.users (user_id, company_id, display_name, status, activated_at, deactivated_at)
             SELECT id, $1::uuid, 'Gate Bulk ' || g, CASE g % 50 WHEN 1 THEN 'invited' WHEN 2 THEN 'deactivated' ELSE 'active' END,
                    CASE WHEN g % 50 <> 1 THEN now() END, CASE WHEN g % 50 = 2 THEN now() END FROM n),
       r AS (INSERT INTO identity.user_roles (company_id, user_id, role) SELECT $1::uuid, id, 'worker' FROM n),
       a AS (INSERT INTO identity.sign_in_addresses (user_id, company_id, email)
             SELECT id, $1::uuid, 'gate.bulk.' || id || '@gate.example.invalid' FROM n)
       SELECT id AS user_id, g FROM n`,
      [w.companyId],
    );
    const profiled = made.rows.filter((r) => r.g % 10 === 0 || r.g % 50 === 1 || r.g % 50 === 2);
    await h.ownerQuery(
      `INSERT INTO operational.worker_profiles (company_id, user_id, classification, created_by)
       SELECT $1::uuid, id, 'employee', $2::uuid FROM unnest($3::uuid[]) AS id`,
      [w.companyId, w.ceo.userId, profiled.map((r) => r.user_id)],
    );
    const expected = [w.worker1.userId, ...made.rows.filter((r) => r.g % 10 === 0).map((r) => r.user_id)].sort();
    return { gate, w, expected };
  });

  it.each([3, 7, 200])('G3-107: following nextCursor with limit %i gives each active profiled worker exactly once', async (limit) => {
    const { gate, w, expected } = await many();
    const rows = await everyRow(gate, '/workers/assignable', w.tokens.ceo, limit);
    expect(rows.map((r) => r.userId).sort()).toEqual(expected);
    // In order of user_id over the pages (6.5).
    expect(rows.map((r) => r.userId)).toEqual(expected);
    expectKeys(rows[0], 'profileRef');
  });

  it('G3-107: a page may hold fewer than the limit and still carry a cursor', async () => {
    const { gate, w, expected } = await many();
    const first = await call(gate, 'get', '/workers/assignable?limit=3', w.tokens.ceo);
    expectStatus(first, 200);
    const page = first.body as Page;
    expect(expected.length).toBeGreaterThan(3);
    expect(page.pagination.nextCursor).not.toBeNull();
  });

  it('G3-107: a PM calling the managers list gets id, name and label only', async () => {
    const gate = await app();
    const w = await world(h, gate);
    const rows = await everyRow(gate, '/workers/managers', w.tokens.pm1, 1);
    const ids = rows.map((r) => r.userId);
    expect(ids).toEqual(expect.arrayContaining([w.pm1.userId, w.pm2.userId]));
    expect(ids).not.toContain(w.worker1.userId);
    for (const row of rows) expectKeys(row, 'profileRef');
  });
});

describe('G3-109 every list, one row a page', () => {
  /** Three more of each, and previous addresses with one instant twice and two a microsecond apart. */
  const data = once(async () => {
    const gate = await app();
    const w: World = await world(h, gate);
    // What each list must hold, from the seed itself.
    const seeded = { clients: [w.clientId], sites: [w.siteId], workers: [w.worker1.userId], assignable: [w.worker1.userId], managers: [w.ceo.userId, w.pm1.userId, w.pm2.userId] };
    for (let i = 0; i < 3; i += 1) {
      seeded.clients.push(await seedClient(h, w.companyId, w.ceo.userId));
      seeded.sites.push(await seedSite(h, w.companyId, w.clientId, w.ceo.userId));
      await seedContact(h, w.companyId, w.siteId, w.ceo.userId);
      const worker = await seedUser(h, { companyId: w.companyId, role: 'worker' });
      await seedWorkerProfile(h, w.companyId, worker.userId, w.ceo.userId);
      await h.ownerQuery(
        `INSERT INTO operational.worker_rates (company_id, rate_id, worker_id, rate, rate_currency, set_by) VALUES ($1, $2, $3, 9.00, 'GBP', $4)`,
        [w.companyId, randomUUID(), worker.userId, w.ceo.userId],
      );
      const pm = await seedUser(h, { companyId: w.companyId, role: 'pm' });
      await seedPmProfile(h, w.companyId, pm.userId, w.ceo.userId);
      seeded.workers.push(worker.userId);
      seeded.assignable.push(worker.userId);
      seeded.managers.push(pm.userId);
    }
    return { gate, w, seeded };
  });

  /** Apart from `data`, so that the other lists do not depend on the table of previous addresses (M1c-0). */
  const history = once(async () => {
    const { gate, w } = await data();
    const times = [
      '2026-03-01 10:00:00.000001+00', '2026-03-01 10:00:00.000002+00', '2026-03-02 09:00:00.5+00', '2026-03-02 09:00:00.5+00', '2026-02-01 08:00:00+00',
    ];
    for (const [i, replacedAt] of times.entries()) {
      // The two of one instant: the one written first has the higher id, so the order of writing cannot stand in for it.
      const tie = i === 2 ? { addressId: `ffffffff-${w.companyId.slice(9)}` } : i === 3 ? { addressId: `00000000-${w.companyId.slice(9)}` } : {};
      await seedPreviousAddress(h, w.companyId, w.ceo.userId, { ...tie, clientId: w.clientId, replacedAt, billingAddress: `Gate History ${i}` });
      await seedPreviousAddress(h, w.companyId, w.ceo.userId, { siteId: w.siteId, replacedAt, street: `Gate History ${i}` });
    }
    return { gate, w };
  });

  const identity = (row: Record<string, unknown>): string =>
    String(row.clientId && !row.siteId ? row.clientId : (row.siteId ?? row.userId ?? row.billingAddress ?? JSON.stringify(row.address)));

  const eachOnce = async (gate: Gate, path: string, token: string, expected?: readonly string[]): Promise<void> => {
    const whole = await call(gate, 'get', `${path}?limit=200`, token);
    expectStatus(whole, 200, path);
    const all = (whole.body as Page).data.map(identity);
    expect(all.length).toBeGreaterThan(1);
    expect(new Set(all).size).toBe(all.length);
    const paged = await everyRow(gate, path, token, 1);
    expect(paged.map(identity)).toEqual(all);
    // In order of the id (6.5), so the whole list is the seed's ids, sorted.
    if (expected !== undefined) expect(all).toEqual([...expected].sort());
  };

  it.each([
    ['clients', '/clients', 'clients'],
    ['sites', '/sites', 'sites'],
    ['workers', '/workers', 'workers'],
    ['assignable workers', '/workers/assignable', 'assignable'],
    ['project managers', '/workers/managers', 'managers'],
  ] as const)('G3-109: %s give each row once, in the order of one whole page', async (_what, path, key) => {
    const { gate, w, seeded } = await data();
    await eachOnce(gate, path, w.tokens.ceo, seeded[key]);
  });

  it.each(['clients', 'sites'])('G3-109: previous addresses of %s give each row once, in the order of one whole page', async (parent) => {
    const { gate, w } = await history();
    await eachOnce(gate, `/${parent}/${parent === 'clients' ? w.clientId : w.siteId}/previous-addresses`, w.tokens.ceo);
  });

  it.each([
    ['clients', '/clients', 'clientId'],
    ['sites', '/sites', 'siteId'],
    ['workers', '/workers', 'userId'],
  ])('G3-109: %s come in order of their id', async (_what, path, key) => {
    const { gate, w } = await data();
    const ids = (await everyRow(gate, path, w.tokens.ceo, 2)).map((r) => String(r[key]));
    expect(ids).toEqual([...ids].sort());
  });

  it('G3-109: previous addresses come newest first, to the microsecond', async () => {
    const { gate, w } = await history();
    const rows = await everyRow(gate, `/clients/${w.clientId}/previous-addresses`, w.tokens.ceo, 1);
    const order = rows.map((r) => String(r.billingAddress));
    // 2 and 3 share an instant: `address_id` decides, newest first as the time (6.5).
    expect(order).toEqual(['Gate History 2', 'Gate History 3', 'Gate History 1', 'Gate History 0', 'Gate History 4']);
  });

  it("G3-109: a site's contacts are all there, unpaged, in order of their id", async () => {
    const { gate, w } = await data();
    const res = await call(gate, 'get', `/sites/${w.siteId}`, w.tokens.ceo);
    expectStatus(res, 200);
    const ids = res.body.data.contacts.map((c: { contactId: string }) => c.contactId);
    expect(ids).toHaveLength(4);
    expect(ids).toEqual([...ids].sort());
  });

  it('G3-109: no cursor holds a name or an address', async () => {
    const { gate, w } = await history();
    for (const path of [
      '/clients', '/sites', '/workers', '/workers/assignable', '/workers/managers', `/clients/${w.clientId}/previous-addresses`,
      `/sites/${w.siteId}/previous-addresses`,
    ]) {
      const res = await call(gate, 'get', `${path}?limit=1`, w.tokens.ceo);
      expectStatus(res, 200, path);
      const cursor = (res.body as Page).pagination.nextCursor!;
      const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
      expect(() => JSON.parse(decoded) as unknown).not.toThrow();
      expect([path, /gate|marker/i.test(decoded)]).toEqual([path, false]);
    }
  });

  it.todo('G3-109 (waits for 3.2): job, assignment, schedule and request lists');
  it.todo('G3-109 (waits for 3.3, 3.4): shift, held and milestone lists');
});
