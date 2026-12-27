/**
 * G3-12, 15, 17, 19, 20, 26 and 70, the API rows of part 3.1. Spec: docs/backend/phases/PHASE-3-operational.md 4.3,
 * 6, 9.3, 9.4. The route table is support/phase3/api.ts.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { spyOnStatements } from '../../support/phase1/statement-spy.ts';
import type { Gate } from '../../support/phase2/http.ts';
import {
  ADDRESS, call, expectDone, expectKeys, expectRefused, expectStatus, nameOf, newClient, newContact, newSite, once, operationalGate, ROUTES, send, tokenOf,
  unchanged, world, type World,
} from '../../support/phase3/api.ts';
import { MARKERS, seedClient, seedContact, seedOperational, seedSite, type OperationalSeed } from '../../support/phase3/part-1.ts';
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
/** Read by the rows that change nothing. */
const shared = once<World>(async () => world(h, await app()));

const management = ROUTES.filter((r) => !r.roles.includes('worker'));
const withIds = ROUTES.filter((r) => r.path.includes(':'));

/** Every key and every text of a body, however deep. */
function walk(value: unknown, keys: string[] = [], texts: string[] = []): { keys: string[]; texts: string[] } {
  if (Array.isArray(value)) value.forEach((v) => walk(v, keys, texts));
  else if (value !== null && typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) {
      keys.push(key);
      walk(v, keys, texts);
    }
  } else texts.push(String(value));
  return { keys, texts };
}

describe('G3-12 a worker calls every management route', () => {
  // The twin of every refusal in the files of part 3.1: each route, asked by someone who may, succeeds.
  it.each(ROUTES.map((r) => [nameOf(r), r] as const))('G3-12: twin, %s succeeds for its CEO, or for the worker', async (_name, r) => {
    const gate = await app();
    const w = await world(h, gate);
    const token = r.roles.includes('worker') ? w.tokens.worker1 : w.tokens.ceo;
    expectDone(await send(gate, r, w, token), r);
  });

  it.each(management.map((r) => [nameOf(r), r] as const))('G3-12: W1 calling %s is 403, with good ids and with unknown ones', async (_name, r) => {
    const gate = await app();
    const w = await shared();
    const unknown = { ...w, clientId: randomUUID(), siteId: randomUUID(), contactId: randomUUID() };
    await unchanged(h, [w.companyId], async () => {
      for (const ids of [w, unknown]) expectRefused(await send(gate, r, ids, w.tokens.worker1), 'FORBIDDEN', nameOf(r));
    });
  });

  it('G3-12: refusing W1 sends no statement that names the operational schema', async () => {
    const gate = await app();
    const w = await shared();
    const named = /\boperational"?\s*\./i;
    const spy = spyOnStatements();
    try {
      for (const r of management) await send(gate, r, w, w.tokens.worker1);
      expect(spy.statements.length).toBeGreaterThan(0);
      expect(spy.statements.filter((s) => named.test(s.text)).map((s) => s.text)).toEqual([]);
      // Control: the spy sees the schema named when a CEO reads.
      expectStatus(await call(gate, 'get', `/sites/${w.siteId}`, w.tokens.ceo), 200);
      expect(spy.statements.some((s) => named.test(s.text))).toBe(true);
    } finally {
      spy.restore();
    }
  });

  it.todo('G3-12 (waits for 3.2): W1 calls the job, schedule and request management routes');
  it.todo('G3-12 (waits for 3.3): W1 calls the shift and held-hours management routes');
});

describe('G3-70 every parameter of a route is a UUID', () => {
  it.each(withIds.map((r) => [nameOf(r), r] as const))('G3-70: %s refuses an id that is not a UUID', async (_name, r) => {
    const gate = await app();
    const w = await shared();
    await unchanged(h, [w.companyId], async () => {
      for (const param of r.path.match(/:\w+/g)!) {
        const names = r.path.match(/:\w+/g)!;
        const real = r.at(w).split('/');
        const path = r.path.split('/').map((part, i) => (part === param ? 'not-a-uuid' : names.includes(part) ? real[i] : part)).join('/');
        expectRefused(await call(gate, r.method, path, w.tokens.ceo, r.body?.(w)), 'VALIDATION_ERROR', `${nameOf(r)} ${param}`);
      }
    });
  });

  it.todo('G3-70 (waits for 3.2, 3.3): job, schedule, request, shift and held-hours routes');
});

describe('G3-19 ids of another company', () => {
  const two = once(async () => ({ gate: await app(), a: await shared(), b: await world(h, await app()) }));

  it.each(withIds.filter((r) => !r.roles.includes('worker')).map((r) => [nameOf(r), r] as const))(
    "G3-19: B's CEO on %s with A's ids is 404, as with unknown ids", async (_name, r) => {
      const { gate, a, b } = await two();
      const unknown: OperationalSeed = {
        ...a, clientId: randomUUID(), siteId: randomUUID(), contactId: randomUUID(),
        worker1: { ...a.worker1, userId: randomUUID() }, pm2: { ...a.pm2, userId: randomUUID() },
      };
      await unchanged(h, [a.companyId, b.companyId], async () => {
        for (const ids of [a, unknown]) expectRefused(await send(gate, r, ids, b.tokens.ceo), 'NOT_FOUND', nameOf(r));
      });
    });

  it.each<[string, (a: World, b: World) => [string, unknown]]>([
    ["a new site for A's client", (a) => ['/sites', newSite(a.clientId)]],
    ["a new site managed by A's PM", (a, b) => ['/sites', newSite(b.clientId, { assignedPmId: a.pm1.userId })]],
    ["B's site given to A's PM", (a, b) => [`/sites/${b.siteId}/pm`, { assignedPmId: a.pm1.userId }]],
    ["a profile for A's worker", (a) => ['/workers', { userId: a.worker2.userId, classification: 'employee', rate: '10.00' }]],
  ])('G3-19: in a body, %s is 404, not 422', async (_what, make) => {
    const { gate, a, b } = await two();
    const [path, body] = make(a, b);
    await unchanged(h, [a.companyId, b.companyId], async () => expectRefused(await call(gate, 'post', path, b.tokens.ceo, body), 'NOT_FOUND'));
  });

  it("G3-19: B creating a client, a site and a contact with A's ids as their own new ids is 201, and A's rows are as before", async () => {
    const gate = await app();
    // Its own two companies: the other rows rely on B holding none of A's ids.
    const a = await world(h, gate);
    const b = await world(h, gate);
    const rows = async () =>
      (await h.ownerQuery(
        `SELECT to_jsonb(c)::text AS row FROM operational.clients c WHERE company_id = $1
         UNION ALL SELECT to_jsonb(s)::text FROM operational.sites s WHERE company_id = $1
         UNION ALL SELECT to_jsonb(p)::text FROM operational.site_contacts p WHERE company_id = $1 ORDER BY 1`,
        [a.companyId],
      )).rows;
    const before = await rows();
    const creates: Array<[string, unknown]> = [
      ['/clients', newClient({ clientId: a.clientId, name: 'Gate B Client' })],
      ['/sites', newSite(b.clientId, { siteId: a.siteId })],
      [`/sites/${b.siteId}/contacts`, newContact({ contactId: a.contactId })],
    ];
    for (const [path, body] of creates) expectStatus(await call(gate, 'post', path, b.tokens.ceo, body), 201, path);
    expect(await rows()).toEqual(before);
    const read = await call(gate, 'get', `/clients/${a.clientId}`, b.tokens.ceo);
    expect(read.body.data?.name).toBe('Gate B Client');
  });

  it("G3-19: B's lists hold nothing of A", async () => {
    const { gate, a, b } = await two();
    const theirs = [a.clientId, a.siteId, a.contactId, a.worker1.userId, a.pm1.userId, a.pm2.userId, a.worker2.userId];
    for (const path of ['/clients', '/sites', '/workers', '/workers/assignable', '/workers/managers']) {
      const res = await call(gate, 'get', path, b.tokens.ceo);
      expectStatus(res, 200, path);
      expect([path, walk(res.body).texts.filter((t) => theirs.includes(t))]).toEqual([path, []]);
    }
  });

  it.todo('G3-19 (waits for 3.2, 3.3): job, assignment, request, shift and held ids; ids only compared with what was shown');
});

describe('G3-20 what a PM may not do', () => {
  it.each(['another PM', 'nobody'])('G3-20: P1 creating a site managed by %s is 403', async (who) => {
    const gate = await app();
    const w = await shared();
    const body = newSite(w.clientId, { assignedPmId: who === 'nobody' ? null : w.pm2.userId });
    await unchanged(h, [w.companyId], async () => expectRefused(await call(gate, 'post', '/sites', w.tokens.pm1, body), 'FORBIDDEN'));
  });

  it.each(['omitted', 'their own'])('G3-20: twin, assignedPmId %s stores P1 as the PM', async (how) => {
    const gate = await app();
    const w = await shared();
    const res = await call(gate, 'post', '/sites', w.tokens.pm1, newSite(w.clientId, how === 'omitted' ? {} : { assignedPmId: w.pm1.userId }));
    expectStatus(res, 201);
    expect(res.body.data.assignedPm).toEqual({ userId: w.pm1.userId, displayName: w.pm1.displayName, archived: false });
  });

  it.each<[string, 'pm1' | 'pm2', (w: World) => [method: 'post' | 'patch', path: string, body: unknown]]>([
    ['creating a site for a client they may not change', 'pm2', (w) => ['post', '/sites', newSite(w.clientId)]],
    ["editing P1's site", 'pm2', (w) => ['patch', `/sites/${w.siteId}`, { name: 'Gate Taken' }]],
    ['moving their own site to another PM', 'pm1', (w) => ['post', `/sites/${w.siteId}/pm`, { assignedPmId: w.pm2.userId }]],
    ["moving P1's site to themselves", 'pm2', (w) => ['post', `/sites/${w.siteId}/pm`, { assignedPmId: w.pm2.userId }]],
    ['creating a worker profile', 'pm1', (w) => ['post', '/workers', { userId: w.worker2.userId, classification: 'employee', rate: '10.00' }]],
    ['editing a worker label', 'pm1', (w) => ['patch', `/workers/${w.worker1.userId}`, { profileLabel: 'Gate' }]],
    ['setting a PM label, their own', 'pm1', (w) => ['post', `/workers/managers/${w.pm1.userId}`, { profileLabel: 'Gate' }]],
    ['setting a base rate', 'pm1', (w) => ['post', `/workers/${w.worker1.userId}/rate`, { rate: '99.00' }]],
    ['setting a classification', 'pm1', (w) => ['post', `/workers/${w.worker1.userId}/classification`, { classification: 'contractor' }]],
  ])('G3-20: a PM %s is 403', async (_what, who, make) => {
    const gate = await app();
    const w = await shared();
    const [method, path, body] = make(w);
    await unchanged(h, [w.companyId], async () => expectRefused(await call(gate, method, path, w.tokens[who], body), 'FORBIDDEN'));
  });

  it.todo('G3-20 (waits for 3.2): opening a job (the 201 twin included), changing its PM, archiving a site, the special rate, cancelling');
});

describe('G3-15 and G3-17 what a PM reads', () => {
  const reads = (w: World): string[] => [
    '/workers', `/workers/${w.worker1.userId}`, '/workers/assignable', '/workers/managers', '/sites', `/sites/${w.siteId}`, '/clients',
    `/clients/${w.clientId}`, `/clients/${w.clientId}/previous-addresses`, `/sites/${w.siteId}/previous-addresses`,
  ];

  it.each(['pm1', 'pm2'] as const)('G3-15: no read of %s carries a rate', async (who) => {
    const gate = await app();
    const w = await shared();
    for (const path of reads(w)) {
      const res = await call(gate, 'get', path, w.tokens[who]);
      expectStatus(res, 200, path);
      const { keys, texts } = walk(res.body);
      expect([path, keys.filter((k) => /rate|currency/i.test(k))]).toEqual([path, []]);
      expect([path, texts.filter((t) => t.includes(MARKERS.baseRate) || t === 'GBP')]).toEqual([path, []]);
    }
  });

  it('G3-15: the worker view of a PM has the classification; that of a CEO has the rate too', async () => {
    const gate = await app();
    const w = await shared();
    const pm = await call(gate, 'get', `/workers/${w.worker1.userId}`, w.tokens.pm2);
    expectStatus(pm, 200);
    expectKeys(pm.body.data, 'workerForPm');
    expect(pm.body.data.classification).toBe('employee');
    const ceo = await call(gate, 'get', `/workers/${w.worker1.userId}`, w.tokens.ceo);
    expectStatus(ceo, 200);
    expectKeys(ceo.body.data, 'workerForCeo');
    expect([String(ceo.body.data.baseRate), ceo.body.data.rateCurrency]).toEqual([MARKERS.baseRate, 'GBP']);
  });

  it("G3-17: P2's lists and reads hold P1's client and site, access notes and contacts included", async () => {
    const gate = await app();
    const w = await shared();
    const clients = await call(gate, 'get', '/clients', w.tokens.pm2);
    const sites = await call(gate, 'get', '/sites', w.tokens.pm2);
    expectStatus(clients, 200);
    expectStatus(sites, 200);
    expect(clients.body.data.map((c: { clientId: string }) => c.clientId)).toContain(w.clientId);
    expect(sites.body.data.map((s: { siteId: string }) => s.siteId)).toContain(w.siteId);
    const site = await call(gate, 'get', `/sites/${w.siteId}`, w.tokens.pm2);
    expectStatus(site, 200);
    expectKeys(site.body.data, 'site', ['contacts']);
    expect(site.body.data.accessNotes).toBe(MARKERS.accessNotes);
    expect(site.body.data.contacts.map((c: { name: string }) => c.name)).toEqual([MARKERS.contactName]);
    expectKeys(site.body.data.contacts[0], 'contact');
  });

  it.todo('G3-15 (waits for 3.2): assignments, jobs and the schedule, with special rates planted');
  it.todo('G3-15 (waits for 3.3): shifts');
  it.todo("G3-17 (waits for 3.2): P1's jobs, crews, schedule and conflict details");
});

describe('G3-26 the demo company and a real one', () => {
  /** The gate's demo company (D) with its own CEO, client and site. */
  const demo = once(async () => {
    const companyId = h.ids.companyD;
    const ceo = await seedUser(h, { companyId, role: 'ceo' });
    const clientId = await seedClient(h, companyId, ceo.userId);
    const siteId = await seedSite(h, companyId, clientId, ceo.userId);
    const contactId = await seedContact(h, companyId, siteId, ceo.userId);
    return { companyId, clientId, siteId, contactId, token: await tokenOf(await app(), ceo) };
  });

  it('G3-26: neither reads nor writes the other', async () => {
    const gate = await app();
    const d = await demo();
    const real = await seedOperational(h);
    const realToken = await tokenOf(gate, real.ceo);
    await unchanged(h, [d.companyId, real.companyId], async () => {
      for (const [token, other] of [[d.token, real], [realToken, d]] as const) {
        expectRefused(await call(gate, 'get', `/clients/${other.clientId}`, token), 'NOT_FOUND');
        expectRefused(await call(gate, 'get', `/sites/${other.siteId}`, token), 'NOT_FOUND');
        expectRefused(await call(gate, 'patch', `/sites/${other.siteId}`, token, { address: ADDRESS }), 'NOT_FOUND');
        expectRefused(await call(gate, 'post', '/sites', token, newSite(other.clientId)), 'NOT_FOUND');
        const listed = await call(gate, 'get', '/sites', token);
        expectStatus(listed, 200);
        expect(listed.body.data.map((s: { siteId: string }) => s.siteId)).not.toContain(other.siteId);
      }
    });
  });
});

describe('G3-26 grows', () => {
  it.todo('G3-26 (waits for 3.2, 3.3): job, schedule, request, shift and held-hours routes');
});
