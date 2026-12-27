/**
 * G3-64, 82, 96, 97, 140 and 141 (its latch is in g3-22-races): who may change what (D-28), and a repeat after the
 * right is gone. Spec: docs/backend/phases/PHASE-3-operational.md 4.3, 4.11, 5, 9.9, 9.12. Each test signs in its own
 * company, so no row depends on another.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Gate } from '../../support/phase2/http.ts';
import {
  call, expectRefused, expectStatus, newClient, newContact, newSite, once, operationalGate, unchanged, world, type Method, type World,
} from '../../support/phase3/api.ts';
import { seedClient, seedSite } from '../../support/phase3/part-1.ts';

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

type Command = [what: string, method: Method, path: string, body?: unknown];

/** A client, a site and a contact that P1 made through the API, on their own rights. */
async function madeByP1(gate: Gate, w: World) {
  const client = newClient();
  const site = newSite(client.clientId);
  const contact = newContact();
  for (const [path, body] of [['/clients', client], ['/sites', site], [`/sites/${site.siteId}/contacts`, contact]] as const) {
    expectStatus(await call(gate, 'post', path, w.tokens.pm1, body), 201, path);
  }
  return { client, site, contact };
}

describe('G3-96 opening a site for a client', () => {
  it("G3-96: P2 is 403 on P1's client until the CEO names them on a site of it, and may then change it and open a site", async () => {
    const { gate, w } = await fresh();
    await unchanged(h, [w.companyId], async () => expectRefused(await call(gate, 'post', '/sites', w.tokens.pm2, newSite(w.clientId)), 'FORBIDDEN'));
    expectStatus(await call(gate, 'post', '/sites', w.tokens.ceo, newSite(w.clientId, { assignedPmId: w.pm2.userId })), 201);
    expectStatus(await call(gate, 'patch', `/clients/${w.clientId}`, w.tokens.pm2, { name: 'Gate Now Mine' }), 200);
    expectStatus(await call(gate, 'post', '/sites', w.tokens.pm2, newSite(w.clientId)), 201);
  });
});

describe("G3-97 P2 runs every command against P1's rows", () => {
  it('G3-97: each is 403, a reused id 409, an extra key 400, and P2 may change nothing they could not before', async () => {
    const { gate, w } = await fresh();
    const { client, site, contact } = await madeByP1(gate, w);
    const removed = newContact();
    expectStatus(await call(gate, 'post', `/sites/${site.siteId}/contacts`, w.tokens.pm1, removed), 201);
    expectStatus(await call(gate, 'post', `/sites/${site.siteId}/contacts/${removed.contactId}/remove`, w.tokens.pm1), 200);

    const at = `/sites/${site.siteId}`;
    const commands: Command[] = [
      ['client edit', 'patch', `/clients/${client.clientId}`, { name: 'Gate Taken' }],
      ['client status', 'post', `/clients/${client.clientId}/status`, { status: 'inactive' }],
      ['the status the client has', 'post', `/clients/${client.clientId}/status`, { status: 'active' }],
      ['a site for that client', 'post', '/sites', newSite(client.clientId)],
      ['site edit', 'patch', at, { name: 'Gate Taken' }],
      ['site status', 'post', `${at}/status`, { status: 'inactive' }],
      ['the status the site has', 'post', `${at}/status`, { status: 'active' }],
      ['contact add', 'post', `${at}/contacts`, newContact()],
      ['contact edit', 'patch', `${at}/contacts/${contact.contactId}`, { name: 'Gate Taken' }],
      ['contact remove', 'post', `${at}/contacts/${contact.contactId}/remove`],
      ['removing a removed contact', 'post', `${at}/contacts/${removed.contactId}/remove`],
    ];
    const round = async () => {
      for (const [what, method, path, body] of commands) expectRefused(await call(gate, method, path, w.tokens.pm2, body), 'FORBIDDEN', what);
    };
    await unchanged(h, [w.companyId], async () => {
      await round();
      expectRefused(await call(gate, 'post', '/clients', w.tokens.pm2, client), 'ID_IN_USE');
      expectRefused(await call(gate, 'patch', at, w.tokens.pm2, { assignedPmId: w.pm2.userId }), 'VALIDATION_ERROR');
      await round();
    });
  });

  it.todo("G3-97 (waits for 3.2): job, assign, dates and reopen against P1's rows");
});

describe('G3-82 and G3-64 a repeat and the change right', () => {
  it('G3-82: P1 creates a client with no site, repeats, edits and reads it; P2 reads it, and is 403 to edit and 409 to create', async () => {
    const { gate, w } = await fresh();
    const client = newClient();
    expectStatus(await call(gate, 'post', '/clients', w.tokens.pm1, client), 201);
    expectStatus(await call(gate, 'post', '/clients', w.tokens.pm1, client), 200);
    expectStatus(await call(gate, 'patch', `/clients/${client.clientId}`, w.tokens.pm1, { name: 'Gate Edited' }), 200);
    const read = await call(gate, 'get', `/clients/${client.clientId}`, w.tokens.pm1);
    expectStatus(read, 200);
    expect([read.body.data.name, read.body.data.mayChange]).toEqual(['Gate Edited', true]);
    await unchanged(h, [w.companyId], async () => {
      expectStatus(await call(gate, 'get', `/clients/${client.clientId}`, w.tokens.pm2), 200);
      expectRefused(await call(gate, 'patch', `/clients/${client.clientId}`, w.tokens.pm2, { name: 'Gate Taken' }), 'FORBIDDEN');
      expectRefused(await call(gate, 'post', '/clients', w.tokens.pm2, client), 'ID_IN_USE');
    });
  });

  it.todo("G3-82 (waits for 3.2): a job of P2's on a site of that client gives P2 no change right");

  it('G3-64: a repeat after the creator lost the right answers the present row; the same create by another PM is 409', async () => {
    const { gate, w } = await fresh();
    const { site, contact } = await madeByP1(gate, w);
    expectStatus(await call(gate, 'post', `/sites/${site.siteId}/pm`, w.tokens.ceo, { assignedPmId: w.pm2.userId }), 200);
    await unchanged(h, [w.companyId], async () => {
      const again = await call(gate, 'post', '/sites', w.tokens.pm1, site);
      expectStatus(again, 200, 'site');
      expect(again.body.data.assignedPm.userId).toBe(w.pm2.userId);
      expectStatus(await call(gate, 'post', `/sites/${site.siteId}/contacts`, w.tokens.pm1, contact), 200, 'contact');
      expectRefused(await call(gate, 'post', '/sites', w.tokens.pm2, site), 'ID_IN_USE', 'site');
      // PM2 manages the site now, and is still not the contact's creator.
      expectRefused(await call(gate, 'post', `/sites/${site.siteId}/contacts`, w.tokens.pm2, contact), 'ID_IN_USE', 'contact');
    });
  });
});

describe('G3-140 an archived site gives no right over its client', () => {
  /** A client the CEO made, whose only site assigned to P1 is in the given state (archived by the owner). */
  const setup = async (status: 'archived' | 'inactive') => {
    const { gate, w } = await fresh();
    const clientId = await seedClient(h, w.companyId, w.ceo.userId);
    const siteId = await seedSite(h, w.companyId, clientId, w.ceo.userId, { assignedPmId: w.pm1.userId });
    await h.ownerQuery(
      status === 'archived'
        ? `UPDATE operational.sites SET status = 'archived', archived_at = now(), archived_by = $2 WHERE site_id = $1`
        : `UPDATE operational.sites SET status = 'inactive', updated_at = $2::text::timestamptz WHERE site_id = $1`,
      [siteId, status === 'archived' ? w.ceo.userId : new Date().toISOString()],
    );
    const commands: Command[] = [
      ['edit the client', 'patch', `/clients/${clientId}`, { name: 'Gate Edited' }],
      ['switch it off', 'post', `/clients/${clientId}/status`, { status: 'inactive' }],
      ['switch it on', 'post', `/clients/${clientId}/status`, { status: 'active' }],
      ['open a site for it', 'post', '/sites', newSite(clientId)],
    ];
    return { gate, w, commands };
  };

  it('G3-140: with an archived site, P1 is 403 on every one', async () => {
    const { gate, w, commands } = await setup('archived');
    await unchanged(h, [w.companyId], async () => {
      for (const [what, method, path, body] of commands) expectRefused(await call(gate, method, path, w.tokens.pm1, body), 'FORBIDDEN', what);
    });
  });

  it('G3-140: twin, with an inactive site, every one succeeds', async () => {
    const { gate, w, commands } = await setup('inactive');
    for (const [what, method, path, body] of commands) {
      expectStatus(await call(gate, method, path, w.tokens.pm1, body), path === '/sites' ? 201 : 200, what);
    }
  });
});

describe('G3-141 the clients a PM may change', () => {
  const change = { billingAddress: 'Gate New Billing 1', paymentTermsDays: 45 };

  /** A client P1 made, one where P1 manages a current site (the seed's), and one of the CEO's with neither. */
  const setup = async () => {
    const { gate, w } = await fresh();
    const own = newClient();
    expectStatus(await call(gate, 'post', '/clients', w.tokens.pm1, own), 201);
    const neither = await seedClient(h, w.companyId, w.ceo.userId);
    return { gate, w, own: own.clientId, managed: w.clientId, neither };
  };

  const attempts = (id: string): Command[] => [
    ['billing address and terms', 'patch', `/clients/${id}`, change],
    ['off', 'post', `/clients/${id}/status`, { status: 'inactive' }],
    ['on', 'post', `/clients/${id}/status`, { status: 'active' }],
  ];

  it('G3-141: P1 changes a client they made and one whose site they manage', async () => {
    const { gate, w, own, managed } = await setup();
    for (const id of [own, managed]) {
      for (const [what, method, path, body] of attempts(id)) expectStatus(await call(gate, method, path, w.tokens.pm1, body), 200, what);
      const read = await call(gate, 'get', `/clients/${id}`, w.tokens.pm1);
      expect([read.body.data.billingAddress, read.body.data.paymentTermsDays, read.body.data.status]).toEqual([
        change.billingAddress, change.paymentTermsDays, 'active',
      ]);
    }
  });

  it("G3-141: P1 is 403 on a client with neither, 404 on an unknown id and B's; the CEO changes any", async () => {
    const { gate, w, neither } = await setup();
    const other = await world(h, gate);
    await unchanged(h, [w.companyId, other.companyId], async () => {
      for (const [what, method, path, body] of attempts(neither)) expectRefused(await call(gate, method, path, w.tokens.pm1, body), 'FORBIDDEN', what);
      for (const id of [randomUUID(), other.clientId]) {
        for (const [what, method, path, body] of attempts(id)) expectRefused(await call(gate, method, path, w.tokens.pm1, body), 'NOT_FOUND', what);
      }
    });
    for (const [what, method, path, body] of attempts(neither)) expectStatus(await call(gate, method, path, w.tokens.ceo, body), 200, what);
  });

  it('G3-141: mayChange is true exactly where that person may change, on the single read and in the list', async () => {
    const { gate, w, own, managed, neither } = await setup();
    const want: Array<[string, string, Record<string, boolean>]> = [
      ['P1', w.tokens.pm1, { [own]: true, [managed]: true, [neither]: false }],
      ['P2', w.tokens.pm2, { [own]: false, [managed]: false, [neither]: false }],
      ['CEO', w.tokens.ceo, { [own]: true, [managed]: true, [neither]: true }],
    ];
    for (const [who, token, expected] of want) {
      const list = await call(gate, 'get', '/clients?limit=200', token);
      expectStatus(list, 200, who);
      const listed = Object.fromEntries(list.body.data.map((c: { clientId: string; mayChange: boolean }) => [c.clientId, c.mayChange]));
      expect([who, listed]).toEqual([who, expected]);
      for (const [id, may] of Object.entries(expected)) {
        const read = await call(gate, 'get', `/clients/${id}`, token);
        expect([who, id, read.body.data?.mayChange]).toEqual([who, id, may]);
      }
    }
  });
});
