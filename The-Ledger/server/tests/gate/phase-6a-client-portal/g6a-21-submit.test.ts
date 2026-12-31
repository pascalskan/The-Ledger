/** PHASE-6a-client-portal.md §9: what a client sends. G6a-19 (the client's refusals), G6a-20 and G6a-21, with G6a-23. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { marker } from '../../support/ids.ts';
import { forbidInLogs } from '../../support/log-capture.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import {
  activate,
  ceoToken,
  expectCode,
  newClient,
  portal,
  portalGate,
  portalState,
  signInPortal,
  staff,
  type Account,
  type PortalGate,
} from '../../support/phase6a/app.ts';
import { seedPortalFixture, type Fixture } from '../../support/phase6a/fixture.ts';
import { REQUEST_TYPES, seedRequest } from '../../support/phase6a/requests.ts';

let h: Harness;
let f: Fixture;
let gate: PortalGate;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await drainOutbox(h);
  f = await seedPortalFixture(h);
  gate = await portalGate(h);
}, 60_000);
afterAll(async () => {
  await h?.close();
});

const company = () => f.users.companyId;
const state = () => portalState(h, company());

async function signedIn(): Promise<{ account: Account; token: string }> {
  const account = await activate(gate, await newClient(h, company(), f.users.ceo));
  return { account, token: (await signInPortal(gate, account)).accessToken };
}

function body(more: Record<string, unknown> = {}) {
  const made = { requestKey: randomUUID(), type: 'general_enquiry', subject: marker('subject'), details: marker('details'), ...more };
  for (const text of [made.subject, made.details]) if (typeof text === 'string' && text.startsWith('MARK')) forbidInLogs(text);
  return made;
}
const send = (token: string, sent: object) => portal(gate, 'post', '/requests', { token, body: sent });
const companyPhone = async (phone: string | null) => {
  await h.ownerQuery('UPDATE tenant.configurations SET contact_phone = $2 WHERE company_id = $1', [company(), phone]);
};

/** The number of rows of every table of the other modules' work. */
async function otherRows(): Promise<Record<string, number>> {
  const tables = (await h.ownerQuery<{ name: string }>(
    `SELECT schemaname || '.' || tablename AS name FROM pg_tables WHERE schemaname IN ('review', 'review_centre', 'financial', 'financial_normalization', 'operational') ORDER BY 1`,
  )).rows.map((r) => r.name);
  const counts: Record<string, number> = {};
  for (const name of tables) counts[name] = (await h.ownerQuery<{ n: number }>(`SELECT count(*)::int AS n FROM ${name}`)).rows[0]!.n;
  return counts;
}

describe('G6a-20 and G6a-21: every type is taken, and nothing outside the portal is written', () => {
  it('201 open, one entry and one event without a word of the text; no row in any other module', async () => {
    const { account, token } = await signedIn();
    const phone = '+44 7700 900123';
    await companyPhone(phone);
    const before = await otherRows();
    const schemas = new Set(Object.keys(before).map((name) => name.split('.')[0]));
    expect([...schemas].filter((s) => s!.startsWith('review')).length).toBeGreaterThan(0);
    expect([...schemas].filter((s) => s!.startsWith('financial')).length).toBeGreaterThan(0);
    expect(schemas.has('operational')).toBe(true);
    for (const type of REQUEST_TYPES) {
      const sent = body({ type, siteId: account.siteId });
      const res = await send(token, sent);
      expect([res.status, res.body.data?.status, res.body.data?.type], type).toEqual([201, 'open', type]);
      expect(res.body.data.companyPhone, type).toBe(type === 'emergency' ? phone : undefined);
      const id = res.body.data.requestId as string;
      const audit = (await h.ownerQuery('SELECT entry_type, actor_id, actor_role, client_id, site_id, new_value FROM audit.audit_entries WHERE source_object_id = $1', [id])).rows;
      expect(audit, type).toEqual([
        { entry_type: 'client_request_submitted', actor_id: account.accountId, actor_role: 'client', client_id: account.clientId, site_id: account.siteId, new_value: { status: 'open' } },
      ]);
      const events = (await h.ownerQuery('SELECT event_type, payload FROM intelligence.event_outbox WHERE source_object_id = $1', [id])).rows;
      expect(events, type).toEqual([
        { event_type: 'ClientRequestSubmitted', payload: { requestId: id, clientId: account.clientId, type, siteId: account.siteId } },
      ]);
      const trail = JSON.stringify([(await h.ownerQuery('SELECT a::text FROM audit.audit_entries a WHERE source_object_id = $1', [id])).rows, events]);
      expect(trail.includes(sent.subject as string) || trail.includes(sent.details as string), type).toBe(false);
      // Escalation at the moment of sending: the emergency only (§5.3).
      const seen = await staff(gate, 'get', `/client-requests/${id}`, await ceoToken(h, f.users.ceo));
      expect(seen.body.data.escalated, type).toBe(type === 'emergency');
    }
    expect(await otherRows()).toEqual(before);
  }, 60_000);

  it('a detail read is recorded and a list is not (§8)', async () => {
    const { account, token } = await signedIn();
    const id = (await send(token, body())).body.data.requestId as string;
    const viewed = async () => (await h.ownerQuery(`SELECT actor_id, actor_role FROM audit.audit_entries WHERE source_object_id = $1 AND entry_type = 'client_viewed_request'`, [id])).rows;
    expect((await portal(gate, 'get', '/requests', { token })).status).toBe(200);
    expect(await viewed()).toEqual([]);
    expect((await portal(gate, 'get', `/requests/${id}`, { token })).status).toBe(200);
    expect(await viewed()).toEqual([{ actor_id: account.accountId, actor_role: 'client' }]);
  });
});

describe('G6a-19: what a client is refused', () => {
  it('the same key again is 200 with the same request and nothing new; with other content it is 409', async () => {
    const { account, token } = await signedIn();
    const sent = body({ siteId: account.siteId });
    const first = await send(token, sent);
    const before = await state();
    const again = await send(token, sent);
    expect([again.status, again.body.data.requestId]).toEqual([200, first.body.data.requestId]);
    for (const other of [{ subject: 'Another' }, { details: 'Other details' }, { type: 'billing_query' }, { siteId: undefined }]) {
      expectCode(await send(token, { ...sent, ...other }), 409, 'ID_IN_USE', Object.keys(other)[0]);
    }
    expect(await state()).toEqual(before);
    // Another client's key is nobody else's: the same one is free.
    const theirs = await signedIn();
    expect((await send(theirs.token, { ...sent, siteId: theirs.account.siteId })).status).toBe(201);
  });

  it('a field that is missing, too long, unknown or not its kind is 400 and nothing is written', async () => {
    const { account, token } = await signedIn();
    const before = await state();
    const tries: Array<Record<string, unknown>> = [
      { subject: '' }, { subject: 'x'.repeat(151) }, { details: '  ' }, { details: 'x'.repeat(2001) }, { type: 'complaint' }, { requestKey: 'one' },
      { clientId: f.y.clientId }, { accountId: account.accountId }, { status: 'resolved' }, { requestKey: undefined }, { siteId: 'x' },
    ];
    const answers = [];
    for (const more of tries) answers.push([Object.keys(more)[0], (await send(token, body(more))).status]);
    expect(answers).toEqual(tries.map((more) => [Object.keys(more)[0], 400]));
    expect(await state()).toEqual(before);
  });

  it('an emergency with no company phone is 422 and nothing is written; another type is taken', async () => {
    const { token } = await signedIn();
    await companyPhone(null);
    try {
      const before = await state();
      expectCode(await send(token, body({ type: 'emergency' })), 422, 'EMERGENCY_UNAVAILABLE');
      expect(await state()).toEqual(before);
      expect((await send(token, body())).status).toBe(201);
    } finally {
      await companyPhone('+44 7700 900123');
    }
  });

  it('the 21st request of a client in a day is 429 with nothing written; another client is not touched', async () => {
    const { token } = await signedIn();
    const statuses = [];
    for (let i = 0; i < 20; i += 1) statuses.push((await send(token, body())).status);
    expect(statuses).toEqual(Array<number>(20).fill(201));
    const before = await state();
    const over = await send(token, body());
    expectCode(over, 429, 'RATE_LIMITED');
    expect(await state()).toEqual(before);
    expect((await send((await signedIn()).token, body())).status).toBe(201);
  }, 60_000);

  it('the 101st open request of a client is 429, however old the others are', async () => {
    const { account, token } = await signedIn();
    const old = { companyId: company(), clientId: account.clientId, accountId: account.accountId, by: f.users.ceo.userId, submittedSecondsAgo: 30 * 86_400 };
    for (let i = 0; i < 99; i += 1) await seedRequest(h, old);
    expect((await send(token, body())).status).toBe(201);
    const before = await state();
    expectCode(await send(token, body()), 429, 'RATE_LIMITED');
    expect(await state()).toEqual(before);
  }, 60_000);
});

// Not yet in this branch: a list filter naming a job the account does not see answers as an unknown id does.
it.fails('G6a-01: /requests?jobId= with another client\'s job, a hidden one or none at all is 404', async () => {
  // X's own account: X's draft and cancelled jobs are hidden from it, not merely somebody else's.
  const account = await activate(gate, { companyId: f.x.companyId, clientId: f.x.clientId, siteId: f.x.sites[0].siteId, ceo: f.users.ceo });
  const { accessToken: token } = await signInPortal(gate, account);
  expect((await portal(gate, 'get', `/requests?jobId=${f.x.jobs.scheduled.jobId}`, { token })).status).toBe(200);
  const answers = [];
  for (const jobId of [f.y.jobs.scheduled.jobId, f.other.jobs.scheduled.jobId, f.x.jobs.draft.jobId, f.x.jobs.cancelled.jobId, randomUUID()]) {
    answers.push((await portal(gate, 'get', `/requests?jobId=${jobId}`, { token })).status);
  }
  expect(answers).toEqual([404, 404, 404, 404, 404]);
});
