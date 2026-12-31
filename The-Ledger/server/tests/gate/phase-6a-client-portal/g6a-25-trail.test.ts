/**
 * PHASE-6a-client-portal.md §9: G6a-25, and G6a-03 for the events, audit values and log lines: a whole life of a portal
 * account and of a request, and then a search of what it left behind for names, addresses, tokens and typed text.
 * The answers of the portal's own reads are searched by the route sweep.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { marker } from '../../support/ids.ts';
import { forbidInLogs } from '../../support/log-capture.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import {
  NEW_PASSWORD,
  PASSWORD,
  ageLinks,
  ceoToken,
  cookieOf,
  freshAddress,
  invite,
  login,
  portal,
  portalGate,
  portalMails,
  refresh,
  setPassword,
  signInPortal,
  staff,
  tokenIn,
  trail,
  type PortalGate,
} from '../../support/phase6a/app.ts';
import { seedPortalFixture, type Fixture } from '../../support/phase6a/fixture.ts';
import { seedRequest } from '../../support/phase6a/requests.ts';
import { deliver } from '../../support/phase2/users-api.ts';
import { signInAs } from '../../support/users.ts';

let h: Harness;
let f: Fixture;
let gate: PortalGate;
const typed: Record<string, string> = {};
const secrets: string[] = [];
let accountId: string;

const secretPart = (token: string): string => token.slice(token.indexOf('.') + 1);

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await drainOutbox(h);
  f = await seedPortalFixture(h);
  gate = await portalGate(h);
  h.logs.clear();
  const company = f.users.companyId;
  // X, whose site holds access notes and contacts and whose own record holds what must not leave.
  const c = { companyId: company, clientId: f.x.clientId, siteId: f.x.sites[0].siteId, ceo: f.users.ceo };
  const ceo = await ceoToken(h, f.users.ceo);
  const run = () => deliver(h, gate.worker, company);
  const links = new Set<string>();
  const newestLink = async (address: string): Promise<string> => {
    await run();
    const token = tokenIn(portalMails(gate.email, address).at(-1)!);
    links.add(secretPart(token));
    return token;
  };
  const keep = (accessToken: string, cookie: string) => secrets.push(accessToken, secretPart(cookie));

  typed.name = marker('contact-first');
  const account = await invite(gate, c, { contactName: typed.name });
  accountId = account.accountId;
  typed.address = account.email;
  await setPassword(gate, await newestLink(account.email));
  await login(gate, account.email, 'a wrong but memorable phrase');
  const one = await signInPortal(gate, account);
  keep(one.accessToken, one.cookie);
  const rotated = await refresh(gate, one.cookie);
  keep(rotated.body.data.accessToken as string, cookieOf(rotated).value);
  await portal(gate, 'post', '/auth/refresh/logout', { cookie: cookieOf(rotated).value });
  await ageLinks(h, account.email);
  await portal(gate, 'post', '/auth/password-reset', { body: { email: account.email } });
  await portal(gate, 'post', '/auth/password-reset', { body: { email: freshAddress('nobody') } });
  await setPassword(gate, await newestLink(account.email), NEW_PASSWORD);
  const two = await signInPortal(gate, account, NEW_PASSWORD);
  keep(two.accessToken, two.cookie);

  const at = `/client-portal/accounts/${accountId}`;
  typed.newName = marker('contact-second');
  typed.newAddress = freshAddress('second');
  forbidInLogs(typed.newName);
  await staff(gate, 'patch', at, ceo, { contactName: typed.newName });
  await staff(gate, 'patch', at, ceo, { email: typed.newAddress });
  await setPassword(gate, await newestLink(typed.newAddress));
  const three = await signInPortal(gate, { email: typed.newAddress });
  keep(three.accessToken, three.cookie);
  await staff(gate, 'put', `${at}/sites`, ceo, { allSites: false, siteIds: [c.siteId] });
  await staff(gate, 'post', `${at}/end-sessions`, ceo);
  await ageLinks(h, typed.newAddress);
  await staff(gate, 'post', `${at}/reset-password`, ceo);
  await newestLink(typed.newAddress);
  await ageLinks(h, typed.newAddress);
  await staff(gate, 'post', `${at}/send-link`, ceo);
  await newestLink(typed.newAddress);
  await staff(gate, 'post', `${at}/deactivate`, ceo);
  await ageLinks(h, typed.newAddress);
  await staff(gate, 'post', `${at}/reactivate`, ceo, { email: typed.newAddress });
  await newestLink(typed.newAddress);


  const pm1 = (await signInAs(h, f.users.pm1)).accessToken;
  const of = { companyId: company, clientId: c.clientId, accountId, by: f.users.ceo.userId, siteId: c.siteId } as const;
  const first = await seedRequest(h, of);
  const second = await seedRequest(h, { ...of, type: 'additional_service' });
  typed.note = marker('typed-note');
  typed.reason = marker('typed-reason');
  typed.subject = first.subject;
  typed.details = first.details;
  const jobId = randomUUID();
  await h.ownerQuery(
    `INSERT INTO operational.jobs (company_id, job_id, client_id, site_id, title, assigned_pm_id, scheduled_date, created_by) VALUES ($1, $2, $3, $4, $5, $6, current_date + 5, $7)`,
    [company, jobId, c.clientId, c.siteId, marker('linked-job'), f.users.pm1.userId, f.users.ceo.userId],
  );
  for (const [step, body] of [['acknowledge', undefined], ['start', undefined], ['resolve', { note: typed.note }], ['close', undefined]] as const) {
    const res = await staff(gate, 'post', `/client-requests/${first.requestId}/${step}`, pm1, body);
    expect(res.status, step).toBe(200);
  }
  expect((await staff(gate, 'post', `/client-requests/${second.requestId}/job`, pm1, { jobId })).status).toBe(200);
  expect((await staff(gate, 'post', `/client-requests/${second.requestId}/decline`, pm1, { reason: typed.reason })).status).toBe(200);
  await run();

  const hashes = (await h.ownerQuery<{ s: string }>(
    `SELECT password_hash AS s FROM portal.credentials WHERE account_id = $1 AND password_hash IS NOT NULL`,
    [accountId],
  )).rows.map((r) => r.s);
  secrets.push(...links, ...hashes, PASSWORD, NEW_PASSWORD, 'a wrong but memorable phrase');
  typed.client = (await h.ownerQuery<{ name: string }>('SELECT name FROM operational.clients WHERE client_id = $1', [c.clientId])).rows[0]!.name;
}, 120_000);
afterAll(async () => {
  await h?.close();
});

const left = async () => {
  const { audit, events } = await trail(h, f.users.companyId);
  return { audit: JSON.stringify(audit), events: JSON.stringify(events), logs: h.logs.raw().join('\n'), rows: { audit, events } };
};

describe('G6a-25: what is left behind holds no name, address, token or typed text', () => {
  it('the trail is there to be searched: every type of entry and event of §7 and §8 that these commands make', async () => {
    const { rows, logs } = await left();
    const audit = new Set(rows.audit.map((r) => r.entry_type as string));
    expect([...audit].filter((t) => t.startsWith('client_') || t === 'job_created_from_client_request').sort()).toEqual(
      [
        'client_portal_provisioned', 'client_portal_password_set', 'client_portal_login', 'client_portal_logout', 'client_portal_account_changed',
        'client_portal_scope_changed', 'client_portal_sessions_ended', 'client_portal_link_requested', 'client_portal_deactivated',
        'client_portal_reactivated', 'client_request_acknowledged', 'client_request_in_progress', 'client_request_resolved',
        'client_request_closed', 'client_request_declined', 'job_created_from_client_request',
      ].sort(),
    );
    const events = new Set(rows.events.map((r) => r.event_type as string));
    for (const type of ['PortalPasswordLinkRequested', 'ClientPortalProvisioned', 'ClientPortalDeactivated', 'ClientPortalLogin', 'ClientRequestAcknowledged', 'ClientRequestInProgress', 'ClientRequestResolved', 'ClientRequestDeclined', 'ClientRequestJobCreated']) {
      expect(events.has(type), type).toBe(true);
    }
    expect(logs.length).toBeGreaterThan(1000);
    expect(Object.keys(typed).length).toBe(9);
    expect(secrets.length).toBeGreaterThan(12);
    for (const s of [...secrets, ...Object.values(typed)]) expect(s.length).toBeGreaterThan(8);
  });

  it('no name, address, password, hash, token or typed text is in an audit entry, an event or a log line', async () => {
    const { audit, events, logs } = await left();
    const found: string[] = [];
    for (const [where, text] of Object.entries({ audit, events, logs })) {
      for (const [name, value] of Object.entries(typed)) if (text.includes(value)) found.push(`${where}: ${name}`);
      secrets.forEach((value, i) => {
        if (text.includes(value)) found.push(`${where}: secret ${i}`);
      });
    }
    expect(found).toEqual([]);
  });

  it('G6a-03: the access notes of the fixture, and the rest that must not leave, are in none of them', async () => {
    const { audit, events, logs } = await left();
    const never = [...f.x.never, ...f.y.never];
    expect(never.length).toBeGreaterThan(20);
    // The site the account was scoped to and the requests named is one that holds such things.
    const site = await h.ownerQuery<{ access_notes: string }>('SELECT access_notes FROM operational.sites WHERE site_id = $1', [f.x.sites[0].siteId]);
    expect(never).toContain(site.rows[0]!.access_notes);
    expect((await left()).audit).toContain(f.x.sites[0].siteId);
    const found = [audit, events, logs].map((text) => never.filter((m) => text.includes(m)).length);
    expect(found).toEqual([0, 0, 0]);
  });

  it('an event of a portal account or a request carries only the fields of §7', async () => {
    const { rows } = await left();
    const allowed: Record<string, string[]> = {
      PortalPasswordLinkRequested: ['accountId', 'purpose'],
      ClientPortalProvisioned: ['accountId', 'clientId'],
      ClientPortalDeactivated: ['accountId', 'clientId'],
      ClientPortalLogin: ['accountId', 'clientId'],
      ClientRequestAcknowledged: ['clientId', 'jobId', 'requestId', 'siteId', 'type'],
      ClientRequestInProgress: ['clientId', 'jobId', 'requestId', 'siteId', 'type'],
      ClientRequestResolved: ['clientId', 'jobId', 'requestId', 'siteId', 'type'],
      ClientRequestDeclined: ['clientId', 'jobId', 'requestId', 'siteId', 'type'],
      ClientRequestJobCreated: ['clientId', 'jobId', 'requestId'],
    };
    const mine = rows.events.filter((e) => (e.event_type as string) in allowed);
    expect(mine.length).toBeGreaterThan(9);
    const extra = mine.flatMap((e) => Object.keys(e.payload as object).filter((k) => !allowed[e.event_type as string]!.includes(k)).map((k) => `${e.event_type as string}.${k}`));
    expect(extra).toEqual([]);
  });
});
