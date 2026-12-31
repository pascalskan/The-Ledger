/**
 * PHASE-6a-client-portal.md §9: G6a-14, the account routes of G6a-30, and G6a-23 for the account commands; with the
 * checks of §5.1 (UC6a-01 to UC6a-05) and the events and audit values of §7 and §8.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { marker } from '../../support/ids.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import {
  NEW_PASSWORD,
  PASSWORD,
  activate,
  ageLinks,
  ceoToken,
  expectCode,
  freshAddress,
  invite,
  lastPortalToken,
  login,
  newClient,
  portalGate,
  portalMails,
  portalState,
  provision,
  refresh,
  setClientStatus,
  setPassword,
  signInPortal,
  staff,
  who,
  type Account,
  type PortalGate,
} from '../../support/phase6a/app.ts';
import { seedPortalFixture, type Fixture } from '../../support/phase6a/fixture.ts';
import { deliver } from '../../support/phase2/users-api.ts';
import { signInAs } from '../../support/users.ts';

let h: Harness;
let f: Fixture;
let gate: PortalGate;
let ceo: string;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await drainOutbox(h);
  f = await seedPortalFixture(h);
  gate = await portalGate(h);
  ceo = await ceoToken(h, f.users.ceo);
}, 60_000);
afterAll(async () => {
  await h?.close();
});

const company = () => f.users.companyId;
const run = () => deliver(h, gate.worker, company());
const client = () => newClient(h, company(), f.users.ceo);
const state = () => portalState(h, company());
const url = (accountId: string, tail = '') => `/client-portal/accounts/${accountId}${tail}`;

type Method = 'get' | 'post' | 'put' | 'patch';
/** Every account route of §6.2, with a body it would take. */
const routes = (accountId: string, clientId: string): Array<[Method, string, object | undefined]> => [
  ['get', '/client-portal/accounts', undefined],
  ['post', '/client-portal/accounts', { clientId, email: freshAddress(), contactName: 'Gate Contact', allSites: true }],
  ['get', url(accountId), undefined],
  ['patch', url(accountId), { contactName: 'Another Contact' }],
  ['put', url(accountId, '/sites'), { allSites: false, siteIds: [] }],
  ['post', url(accountId, '/deactivate'), undefined],
  ['post', url(accountId, '/reactivate'), { email: freshAddress() }],
  ['post', url(accountId, '/send-link'), undefined],
  ['post', url(accountId, '/reset-password'), undefined],
  ['post', url(accountId, '/end-sessions'), undefined],
];

const ACCOUNT_KEYS = ['accountId', 'allSites', 'clientId', 'contactName', 'createdAt', 'deactivatedAt', 'email', 'lastLoginAt', 'status', 'updatedAt'];

interface Entry {
  entry_type: string;
  actor_id: string;
  actor_role: string;
  client_id: string;
  previous_value: unknown;
  new_value: unknown;
  metadata: unknown;
}
const entries = async (accountId: string): Promise<Entry[]> =>
  (await h.ownerQuery<Entry>(
    `SELECT entry_type, actor_id, actor_role, client_id, previous_value, new_value, metadata FROM audit.audit_entries
      WHERE source_object_type = 'PortalAccount' AND source_object_id = $1 ORDER BY sequence_no`,
    [accountId],
  )).rows;
const events = async (accountId: string) =>
  (await h.ownerQuery<{ event_type: string; payload: Record<string, unknown> }>(
    `SELECT event_type, payload FROM intelligence.event_outbox WHERE source_object_id = $1 ORDER BY created_at, event_type`,
    [accountId],
  )).rows;

/** Runs `command` and returns the entries it added about the account. */
async function added(accountId: string, command: () => PromiseLike<{ status: number }>, status: number): Promise<Entry[]> {
  const before = (await entries(accountId)).length;
  expect((await command()).status).toBe(status);
  return (await entries(accountId)).slice(before);
}

describe('G6a-14 and G6a-30: the account routes are the CEO\'s alone', () => {
  let account: Account;
  beforeAll(async () => {
    account = await activate(gate, await client());
  });

  it('a project manager, a worker and a portal token are refused on every route, and nothing is written', async () => {
    const other = await client();
    const tokens = {
      pm: (await signInAs(h, f.users.pm1)).accessToken,
      worker: (await signInAs(h, f.users.worker1)).accessToken,
      portal: (await signInPortal(gate, account)).accessToken,
      none: undefined,
    };
    const before = await state();
    const answers: string[] = [];
    for (const [who_, token] of Object.entries(tokens)) {
      for (const [method, path, body] of routes(account.accountId, other.clientId)) {
        const res = await staff(gate, method, path, token, body);
        const want = who_ === 'pm' || who_ === 'worker' ? 403 : 401;
        if (res.status !== want) answers.push(`${who_} ${method} ${path.replace(account.accountId, ':id')}: ${res.status}`);
      }
    }
    expect(answers).toEqual([]);
    expect(await state()).toEqual(before);
  });

  it('another company\'s account answers exactly as one that does not exist, on every route with an id', async () => {
    const otherCeo = await ceoToken(h, f.otherUsers.ceo);
    const before = await state();
    const different: string[] = [];
    for (const [method, path, body] of routes(account.accountId, f.other.clientId).filter(([, p]) => p.includes(account.accountId))) {
      const theirs = await staff(gate, method, path, otherCeo, body);
      const nothing = await staff(gate, method, path.replace(account.accountId, randomUUID()), otherCeo, body);
      const strip = (r: typeof theirs) => [r.status, r.body.error?.code, r.body.error?.message, r.body.error?.details];
      if (theirs.status !== 404 || JSON.stringify(strip(theirs)) !== JSON.stringify(strip(nothing))) different.push(`${method} ${path.replace(account.accountId, ':id')}: ${theirs.status}`);
    }
    expect(different).toEqual([]);
    expect(await state()).toEqual(before);
  });

  it('a second account for a client, and an address in use by any account of any company, are 409 and write nothing', async () => {
    const free = await client();
    const theirs = await activate(gate, await newClient(h, f.other.companyId, f.otherUsers.ceo));
    const before = await state();
    expectCode(await provision(gate, ceo, account, freshAddress()), 409, 'CLIENT_HAS_ACCOUNT');
    expectCode(await provision(gate, ceo, free, account.email), 409, 'ADDRESS_IN_USE');
    expectCode(await provision(gate, ceo, free, account.email.toUpperCase()), 409, 'ADDRESS_IN_USE');
    expectCode(await provision(gate, ceo, free, theirs.email), 409, 'ADDRESS_IN_USE');
    expect(await state()).toEqual(before);
    const mine = await activate(gate, free);
    const after = await state();
    expectCode(await staff(gate, 'patch', url(mine.accountId), ceo, { email: account.email }), 409, 'ADDRESS_IN_USE');
    expect(await state()).toEqual(after);
  });

  it('a client or a site that is not there is 404, the same for another client\'s, another company\'s and no one\'s', async () => {
    const c = await client();
    const before = await state();
    const sites = [f.y.sites[0].siteId, f.other.sites[0].siteId, randomUUID()];
    const answers: Array<Awaited<ReturnType<typeof staff>>> = [];
    for (const siteId of sites) answers.push(await provision(gate, ceo, c, freshAddress(), { allSites: false, siteIds: [siteId] }));
    for (const clientId of [f.other.clientId, randomUUID()]) answers.push(await provision(gate, ceo, { clientId }, freshAddress()));
    for (const siteId of sites) answers.push(await staff(gate, 'put', url(account.accountId, '/sites'), ceo, { allSites: false, siteIds: [siteId] }));
    expect(answers.map((r) => [r.status, r.body.error?.code, r.body.error?.message])).toEqual(answers.map(() => [404, 'NOT_FOUND', answers[0]!.body.error.message]));
    expect(await state()).toEqual(before);
  });

  it('while the client is inactive no account is made, no link asked for, no address changed and none reactivated', async () => {
    const c = await client();
    const invited = await invite(gate, c);
    const c2 = await client();
    const gone = await activate(gate, c2);
    await staff(gate, 'post', url(gone.accountId, '/deactivate'), ceo);
    const bare = await client();
    for (const each of [c, c2, bare]) await setClientStatus(gate, each, 'inactive');
    await ageLinks(h, invited.email);
    const before = await state();
    expectCode(await provision(gate, ceo, bare, freshAddress()), 422, 'CLIENT_INACTIVE');
    expectCode(await staff(gate, 'post', url(invited.accountId, '/send-link'), ceo), 422, 'CLIENT_INACTIVE');
    expectCode(await staff(gate, 'post', url(invited.accountId, '/reset-password'), ceo), 422, 'CLIENT_INACTIVE');
    expectCode(await staff(gate, 'patch', url(invited.accountId), ceo, { email: freshAddress() }), 422, 'CLIENT_INACTIVE');
    expectCode(await staff(gate, 'post', url(gone.accountId, '/reactivate'), ceo, { email: gone.email }), 422, 'CLIENT_INACTIVE');
    expect(await state()).toEqual(before);
  });
});

describe('§6.2: what staff are told of an account', () => {
  it('names the fields, and holds no hash, token or password', async () => {
    const c = await client();
    const account = await activate(gate, c);
    await signInPortal(gate, account);
    const detail = await staff(gate, 'get', url(account.accountId), ceo);
    expect(Object.keys(detail.body.data).sort()).toEqual([...ACCOUNT_KEYS, 'siteIds'].sort());
    const list = await staff(gate, 'get', '/client-portal/accounts?limit=200', ceo);
    expect(list.body.data.length).toBeGreaterThan(0);
    for (const row of list.body.data) expect(Object.keys(row).sort()).toEqual(ACCOUNT_KEYS);
    expect(list.body.data.map((r: { email: string }) => r.email)).toContain(account.email);
    const secrets = (await h.ownerQuery<{ s: string }>(
      `SELECT password_hash AS s FROM portal.credentials WHERE password_hash IS NOT NULL
       UNION SELECT encode(token_hash, 'hex') FROM portal.password_tokens`,
    )).rows.map((r) => r.s);
    expect(secrets.length).toBeGreaterThan(1);
    const text = JSON.stringify([detail.body, list.body]);
    expect(secrets.filter((s) => text.includes(s))).toEqual([]);
    expect(text).not.toMatch(/\$2[aby]\$|password|token|hash/i);
  });

  it('a body or query field the route does not take is 400 and writes nothing', async () => {
    const c = await client();
    const account = await activate(gate, await client());
    const before = await state();
    const answers = [
      await provision(gate, ceo, c, freshAddress(), { role: 'ceo' }),
      await provision(gate, ceo, c, freshAddress(), { companyId: f.other.companyId }),
      await staff(gate, 'patch', url(account.accountId), ceo, { status: 'deactivated' }),
      await staff(gate, 'patch', url(account.accountId), ceo, { clientId: c.clientId }),
      await staff(gate, 'get', `${url(account.accountId)}?expand=all`, ceo),
      await staff(gate, 'post', url(account.accountId, '/deactivate'), ceo, { reason: 'x' }),
    ];
    expect(answers.map((r) => r.status)).toEqual(answers.map(() => 400));
    expect(await state()).toEqual(before);
  });
});

// Plan and code differ: §6 "every schema refuses unknown fields"; the account list ignores an unknown query field.
it.fails('§6: the account list refuses a query field it does not take', async () => {
  expect((await staff(gate, 'get', '/client-portal/accounts?companyId=x', ceo)).status).toBe(400);
});

describe('UC6a-01 to UC6a-05 and G6a-23: what each command does, records and announces', () => {
  const byCeo = (clientId: string) => ({ actor_id: f.users.ceo.userId, actor_role: 'ceo', client_id: clientId });

  it('provision: invited, its sites, one entry, the events, and an invitation from the worker', async () => {
    const c = await client();
    const email = freshAddress();
    const res = await provision(gate, ceo, c, email.toUpperCase(), { allSites: false, siteIds: [c.siteId] });
    expect([res.status, res.body.data.status, res.body.data.email, res.body.data.siteIds, res.body.data.clientId]).toEqual([201, 'invited', email, [c.siteId], c.clientId]);
    const id = res.body.data.accountId as string;
    const [entry, ...more] = await entries(id);
    expect(more).toEqual([]);
    expect(entry).toMatchObject({ entry_type: 'client_portal_provisioned', ...byCeo(c.clientId) });
    expect(JSON.stringify(entry!.new_value)).toContain('invited');
    expect(JSON.stringify([entry!.new_value, entry!.metadata])).toContain(c.siteId);
    expect((await events(id)).map((e) => [e.event_type, e.payload]).sort()).toEqual([
      ['ClientPortalProvisioned', { accountId: id, clientId: c.clientId }],
      ['PortalPasswordLinkRequested', { accountId: id, purpose: 'invitation' }],
    ]);
    expect(portalMails(gate.email, email)).toEqual([]);
    await run();
    expect(portalMails(gate.email, email).map((m) => m.kind)).toEqual(['portal_invitation']);
  });

  it('a change of name is recorded by field name and revokes nothing; the same again writes nothing', async () => {
    const c = await client();
    const account = await activate(gate, c);
    const session = await signInPortal(gate, account);
    const name = marker('renamed');
    const [entry, ...more] = await added(account.accountId, () => staff(gate, 'patch', url(account.accountId), ceo, { contactName: name }), 200);
    expect(more).toEqual([]);
    expect(entry).toMatchObject({ entry_type: 'client_portal_account_changed', ...byCeo(c.clientId) });
    expect(JSON.stringify(entry)).toContain('contactName');
    expect(JSON.stringify(entry)).not.toContain(name);
    expect((await who(gate, session.accessToken)).status).toBe(200);
    const before = await state();
    expect((await staff(gate, 'patch', url(account.accountId), ceo, { contactName: name, email: account.email })).status).toBe(200);
    expect(await state()).toEqual(before);
  });

  it('a new address ends every session, clears the password and invites the new address; it never reactivates', async () => {
    const c = await client();
    const account = await activate(gate, c);
    const session = await signInPortal(gate, account);
    const next = freshAddress('new');
    const [entry, ...more] = await added(account.accountId, () => staff(gate, 'patch', url(account.accountId), ceo, { email: next }), 200);
    expect(more).toEqual([]);
    expect(entry).toMatchObject({ entry_type: 'client_portal_account_changed', previous_value: { status: 'active' }, new_value: { status: 'invited' } });
    expectCode(await who(gate, session.accessToken), 401, 'UNAUTHENTICATED');
    expectCode(await refresh(gate, session.cookie), 401, 'UNAUTHENTICATED');
    expect((await login(gate, account.email)).status).toBe(401);
    expect((await login(gate, next)).status).toBe(401);
    await run();
    expect((await setPassword(gate, lastPortalToken(gate.email, next), NEW_PASSWORD)).status).toBe(204);
    expect((await login(gate, next, NEW_PASSWORD)).status).toBe(200);
  });

  it('scope: one entry with the sites, nothing revoked; the same again writes nothing', async () => {
    const c = await client();
    const account = await activate(gate, c);
    const session = await signInPortal(gate, account);
    const put = () => staff(gate, 'put', url(account.accountId, '/sites'), ceo, { allSites: false, siteIds: [c.siteId] });
    const [entry, ...more] = await added(account.accountId, put, 200);
    expect(more).toEqual([]);
    expect(entry).toMatchObject({ entry_type: 'client_portal_scope_changed', ...byCeo(c.clientId) });
    expect(JSON.stringify(entry)).toContain(c.siteId);
    expect((await who(gate, session.accessToken)).status).toBe(200);
    const before = await state();
    expect((await put()).status).toBe(200);
    expect(await state()).toEqual(before);
  });

  it('deactivate: every way in ends at once; again writes nothing; reactivate asks the address and starts over', async () => {
    const c = await client();
    const account = await activate(gate, c);
    const session = await signInPortal(gate, account);
    const [entry, ...more] = await added(account.accountId, () => staff(gate, 'post', url(account.accountId, '/deactivate'), ceo), 200);
    expect(more).toEqual([]);
    expect(entry).toMatchObject({ entry_type: 'client_portal_deactivated', previous_value: { status: 'active' }, new_value: { status: 'deactivated' }, ...byCeo(c.clientId) });
    expect((await events(account.accountId)).filter((e) => e.event_type === 'ClientPortalDeactivated').map((e) => e.payload)).toEqual([
      { accountId: account.accountId, clientId: c.clientId },
    ]);
    expectCode(await who(gate, session.accessToken), 401, 'UNAUTHENTICATED');
    expectCode(await refresh(gate, session.cookie), 401, 'UNAUTHENTICATED');
    expectCode(await login(gate, account.email), 401, 'INVALID_CREDENTIALS');
    const before = await state();
    expect((await staff(gate, 'post', url(account.accountId, '/deactivate'), ceo)).status).toBe(200);
    expectCode(await staff(gate, 'patch', url(account.accountId), ceo, { contactName: 'Another' }), 409, 'ACCOUNT_DEACTIVATED');
    for (const tail of ['/send-link', '/reset-password', '/end-sessions']) {
      expectCode(await staff(gate, 'post', url(account.accountId, tail), ceo), 409, 'ACCOUNT_DEACTIVATED');
    }
    expectCode(await provision(gate, ceo, c, freshAddress()), 409, 'CLIENT_HAS_ACCOUNT');
    expect(await state()).toEqual(before);

    await ageLinks(h, account.email);
    const [again, ...rest] = await added(account.accountId, () => staff(gate, 'post', url(account.accountId, '/reactivate'), ceo, { email: account.email }), 200);
    expect(rest).toEqual([]);
    expect(again).toMatchObject({ entry_type: 'client_portal_reactivated', previous_value: { status: 'deactivated' }, new_value: { status: 'invited' }, ...byCeo(c.clientId) });
    expectCode(await login(gate, account.email), 401, 'INVALID_CREDENTIALS');
    expectCode(await refresh(gate, session.cookie), 401, 'UNAUTHENTICATED');
    await run();
    expect((await setPassword(gate, lastPortalToken(gate.email, account.email), NEW_PASSWORD)).status).toBe(204);
    expect((await login(gate, account.email, NEW_PASSWORD)).status).toBe(200);
    expectCode(await who(gate, session.accessToken), 401, 'UNAUTHENTICATED');
  });

  it('send the invitation again: one entry and one link; within 5 minutes it is 429 with nothing written', async () => {
    const c = await client();
    const account = await invite(gate, c);
    const before = await state();
    const soon = await staff(gate, 'post', url(account.accountId, '/send-link'), ceo);
    expectCode(soon, 429, 'TOO_MANY_ATTEMPTS');
    expect(Number(soon.headers['retry-after'])).toBeGreaterThan(0);
    expect(await state()).toEqual(before);
    await ageLinks(h, account.email);
    const [entry, ...more] = await added(account.accountId, () => staff(gate, 'post', url(account.accountId, '/send-link'), ceo), 202);
    expect(more).toEqual([]);
    expect(entry).toMatchObject({ entry_type: 'client_portal_link_requested', ...byCeo(c.clientId) });
  });

  it('reset password: cleared, every session and link ended, invited, a new link', async () => {
    const c = await client();
    const account = await activate(gate, c);
    const session = await signInPortal(gate, account);
    await ageLinks(h, account.email);
    gate.email.clear();
    const [entry, ...more] = await added(account.accountId, () => staff(gate, 'post', url(account.accountId, '/reset-password'), ceo), 202);
    expect(more).toEqual([]);
    expect(entry).toMatchObject({ entry_type: 'client_portal_link_requested', previous_value: { status: 'active' }, new_value: { status: 'invited' }, ...byCeo(c.clientId) });
    expectCode(await who(gate, session.accessToken), 401, 'UNAUTHENTICATED');
    expectCode(await refresh(gate, session.cookie), 401, 'UNAUTHENTICATED');
    expectCode(await login(gate, account.email), 401, 'INVALID_CREDENTIALS');
    await run();
    expect((await setPassword(gate, lastPortalToken(gate.email, account.email), NEW_PASSWORD)).status).toBe(204);
  });

  it('reset password over the link limit: 429, and the password is cleared and every session ended all the same', async () => {
    const c = await client();
    const account = await activate(gate, c);
    const session = await signInPortal(gate, account);
    const [entry, ...more] = await added(account.accountId, () => staff(gate, 'post', url(account.accountId, '/reset-password'), ceo), 429);
    expect(more).toEqual([]);
    expect(entry).toMatchObject({ entry_type: 'client_portal_link_requested', previous_value: { status: 'active' }, new_value: { status: 'invited' }, ...byCeo(c.clientId) });
    expectCode(await who(gate, session.accessToken), 401, 'UNAUTHENTICATED');
    expectCode(await refresh(gate, session.cookie), 401, 'UNAUTHENTICATED');
    expectCode(await login(gate, account.email), 401, 'INVALID_CREDENTIALS');
    expect((await staff(gate, 'get', url(account.accountId), ceo)).body.data.status).toBe('invited');
    expectCode(await staff(gate, 'post', url(account.accountId, '/reset-password'), ceo), 429, 'TOO_MANY_ATTEMPTS');
  });

  it('end all sessions: each dead, the password still works, one entry with the count; with none, nothing written', async () => {
    const c = await client();
    const account = await activate(gate, c);
    const sessions = [await signInPortal(gate, account), await signInPortal(gate, account)];
    const [entry, ...more] = await added(account.accountId, () => staff(gate, 'post', url(account.accountId, '/end-sessions'), ceo), 204);
    expect(more).toEqual([]);
    expect(entry).toMatchObject({ entry_type: 'client_portal_sessions_ended', ...byCeo(c.clientId) });
    expect(entry!.metadata).toMatchObject({ count: 2 });
    for (const s of sessions) {
      expectCode(await who(gate, s.accessToken), 401, 'UNAUTHENTICATED');
      expectCode(await refresh(gate, s.cookie), 401, 'UNAUTHENTICATED');
    }
    const before = await state();
    expect((await staff(gate, 'post', url(account.accountId, '/end-sessions'), ceo)).status).toBe(204);
    expect(await state()).toEqual(before);
    expect((await login(gate, account.email, PASSWORD)).status).toBe(200);
  });
});
