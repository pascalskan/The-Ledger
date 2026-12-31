/** PHASE-6a-client-portal.md §9: G6a-08, G6a-09 and G6a-13, with the sign-in and session rules of §4.2. */
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { TEST_APP_ORIGIN } from '../../support/keys.ts';
import { bounded, pollUntil } from '../../support/latch.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import {
  COOKIE,
  NEW_PASSWORD,
  PASSWORD,
  acrossAccountLock,
  activate,
  ceoToken,
  cookieOf,
  expectCode,
  freshAddress,
  invite,
  lastPortalToken,
  login,
  newClient,
  ownCompany,
  portal,
  portalGate,
  portalState,
  refresh,
  setClientStatus,
  setCompanyStatus,
  setPassword,
  signInPortal,
  staff,
  who,
  type Account,
  type PortalGate,
  type PortalSession,
} from '../../support/phase6a/app.ts';
import { seedPortalFixture, type Fixture } from '../../support/phase6a/fixture.ts';
import { passwordEngine } from '../../support/phase2/password-engine.ts';
import { secretToken } from '../../support/phase2/seed.ts';
import { start } from '../../support/phase2/http.ts';
import { FIXTURE_PASSWORD } from '../../support/users.ts';

let h: Harness;
let f: Fixture;
let gate: PortalGate;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await drainOutbox(h);
  f = await seedPortalFixture(h);
  gate = await portalGate(h, { engine: passwordEngine({ threads: 6 }) });
}, 60_000);
afterAll(async () => {
  await h?.close();
});
afterEach(() => {
  gate.engine.clear();
});

const company = () => f.users.companyId;
const client = () => newClient(h, company(), f.users.ceo);
const active = async () => activate(gate, await client());
const state = () => portalState(h, company());
const WRONG = 'not the password at all';

const sessionsOf = async (accountId: string) =>
  (await h.ownerQuery<{ revoked_reason: string | null }>('SELECT revoked_reason FROM portal.sessions WHERE account_id = $1 ORDER BY created_at, session_id', [accountId])).rows.map(
    (r) => r.revoked_reason,
  );

const claimsOf = (token: string): [Record<string, unknown>, Record<string, unknown>] =>
  token
    .split('.')
    .slice(0, 2)
    .map((part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>) as [Record<string, unknown>, Record<string, unknown>];

describe('§4.2: what a sign-in gives', () => {
  it('a 15 minute HS256 portal token with a sid, the cookie of the portal, one session, the entry and the event', async () => {
    const account = await active();
    const res = await login(gate, account.email.toUpperCase());
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data)).toEqual(['accessToken']);
    const [header, claims] = claimsOf(res.body.data.accessToken as string);
    expect(header.alg).toBe('HS256');
    expect(claims).toMatchObject({ sub: account.accountId, company_id: account.companyId, client_id: account.clientId, role: 'client', aud: 'ledger-portal' });
    expect(typeof claims.sid).toBe('string');
    expect(Number(claims.exp) - Number(claims.iat)).toBe(900);
    const { value, header: cookie } = cookieOf(res);
    const attributes = cookie.split(';').slice(1).map((a) => a.trim().toLowerCase());
    expect(attributes).toEqual(expect.arrayContaining(['path=/portal/v1/auth/refresh', 'httponly', 'secure', 'samesite=strict']));
    expect(value.startsWith(`${account.companyId}.`)).toBe(true);
    expect(res.text).not.toContain(value);
    expect((await who(gate, res.body.data.accessToken as string)).body.data).toMatchObject({ kind: 'portal_user', clientId: account.clientId });
    const audit = await h.ownerQuery('SELECT entry_type, actor_id, actor_role, client_id FROM audit.audit_entries WHERE source_object_id = $1 AND entry_type = $2', [account.accountId, 'client_portal_login']);
    expect(audit.rows).toEqual([{ entry_type: 'client_portal_login', actor_id: account.accountId, actor_role: 'client', client_id: account.clientId }]);
    const events = await h.ownerQuery('SELECT payload FROM intelligence.event_outbox WHERE source_object_id = $1 AND event_type = $2', [account.accountId, 'ClientPortalLogin']);
    expect(events.rows).toEqual([{ payload: { accountId: account.accountId, clientId: account.clientId } }]);
  });

  it('every /portal/v1/auth route refuses another origin, and those with a cookie refuse no origin', async () => {
    const account = await active();
    const session = await signInPortal(gate, account);
    const elsewhere = 'https://elsewhere.example';
    const bodies: Array<[string, object | undefined]> = [
      ['/auth/login', { email: account.email, password: PASSWORD }],
      ['/auth/refresh', undefined],
      ['/auth/refresh/logout', undefined],
      ['/auth/password-reset', { email: account.email }],
      ['/auth/password', { token: 'x', password: NEW_PASSWORD }],
    ];
    const before = await state();
    for (const [path, body] of bodies) {
      const res = await portal(gate, 'post', path, { origin: elsewhere, cookie: session.cookie, ...(body === undefined ? {} : { body }) });
      expect(res.status, path).toBe(403);
    }
    for (const [path, body] of bodies.slice(0, 3)) {
      const res = await portal(gate, 'post', path, { origin: null, cookie: session.cookie, ...(body === undefined ? {} : { body }) });
      expect(res.status, path).toBe(403);
    }
    expect(await state()).toEqual(before);
    expect((await refresh(gate, session.cookie)).status).toBe(200);
  });

  it('sign out: 204, the cookie cleared, both tokens dead, one entry; the same answer for a cookie that is nothing', async () => {
    const account = await active();
    const session = await signInPortal(gate, account);
    const out = await portal(gate, 'post', '/auth/refresh/logout', { cookie: session.cookie });
    expect(out.status).toBe(204);
    expect(cookieOf(out).header.toLowerCase()).toContain('max-age=0');
    expectCode(await who(gate, session.accessToken), 401, 'UNAUTHENTICATED');
    expectCode(await refresh(gate, session.cookie), 401, 'UNAUTHENTICATED');
    const audit = await h.ownerQuery('SELECT actor_role FROM audit.audit_entries WHERE source_object_id = $1 AND entry_type = $2', [account.accountId, 'client_portal_logout']);
    expect(audit.rows).toEqual([{ actor_role: 'client' }]);
    const before = await state();
    for (const cookie of [session.cookie, secretToken(company()).token, 'rubbish']) {
      expect((await portal(gate, 'post', '/auth/refresh/logout', { cookie })).status).toBe(204);
    }
    expect(await state()).toEqual(before);
  });
});

describe('G6a-08: one answer for every sign-in that fails', () => {
  it('unknown address, wrong password, invited, deactivated, client inactive: the same bytes, and one compare each', async () => {
    const wrong = await active();
    const invited = await invite(gate, await client());
    const c = await client();
    const gone = await activate(gate, c);
    expect((await staff(gate, 'post', `/client-portal/accounts/${gone.accountId}/deactivate`, await ceoToken(h, c.ceo))).status).toBe(200);
    const offClient = await client();
    const off = await activate(gate, offClient);
    await setClientStatus(gate, offClient, 'inactive');
    const before = await state();
    gate.engine.clear();
    const tries: Array<[string, string]> = [
      [freshAddress('nobody'), PASSWORD],
      [wrong.email, WRONG],
      [invited.email, PASSWORD],
      [gone.email, PASSWORD],
      [off.email, PASSWORD],
    ];
    const answers = [];
    const compares = [];
    for (const [email, password] of tries) {
      const res = await login(gate, email, password);
      answers.push([res.status, res.body.error?.code, res.body.error?.message, res.headers['set-cookie']]);
      compares.push(gate.engine.compared.length);
    }
    expect(answers).toEqual(tries.map(() => [401, 'INVALID_CREDENTIALS', 'The e-mail address or password is not correct.', undefined]));
    expect(compares).toEqual([1, 2, 3, 4, 5]);
    expect(await state()).toEqual(before);
    await setClientStatus(gate, offClient, 'active');
    expect((await login(gate, off.email)).status).toBe(200);
  });

  it('a suspended company is named only after the right password', async () => {
    const own = await ownCompany(h);
    const account = await activate(gate, own);
    await setCompanyStatus(h, own.companyId, 'suspended');
    expectCode(await login(gate, account.email, WRONG), 401, 'INVALID_CREDENTIALS');
    expectCode(await login(gate, account.email), 403, 'TENANT_SUSPENDED');
    expect(await sessionsOf(account.accountId)).toEqual([]);
  });

  it('is blocked after five failures, right password or not, for a known and an unknown address alike', async () => {
    const account = await active();
    for (const email of [account.email, freshAddress('nobody')]) {
      const statuses = [];
      for (let i = 0; i < 5; i += 1) statuses.push((await login(gate, email, WRONG)).status);
      expect(statuses).toEqual([401, 401, 401, 401, 401]);
      const sixth = await login(gate, email, PASSWORD);
      expectCode(sixth, 429, 'TOO_MANY_ATTEMPTS');
      expect(Number(sixth.headers['retry-after'])).toBeGreaterThan(0);
    }
    expect(await sessionsOf(account.accountId)).toEqual([]);
  });

  it('twenty guesses at once get five comparisons and no more', async () => {
    const account = await active();
    gate.engine.clear();
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => login(gate, account.email, `${WRONG} ${i}`)));
    expect(gate.engine.compared.length).toBeLessThanOrEqual(5);
    expect(gate.engine.compared.length).toBeGreaterThan(0);
    expect(results.filter((r) => r.status === 200)).toEqual([]);
    expectCode(await login(gate, account.email), 429, 'TOO_MANY_ATTEMPTS');
  });
});

describe('G6a-09: refresh tokens, the cap and the race with deactivation', () => {
  it('a refresh rotates the token; the one just rotated is told it was overtaken and ends nothing', async () => {
    const account = await active();
    const session = await signInPortal(gate, account);
    const next = await refresh(gate, session.cookie);
    expect(next.status).toBe(200);
    expect(cookieOf(next).value).not.toBe(session.cookie);
    expectCode(await refresh(gate, session.cookie), 409, 'REFRESH_SUPERSEDED');
    expect((await refresh(gate, cookieOf(next).value)).status).toBe(200);
    expect(await sessionsOf(account.accountId)).toEqual([null]);
  });

  it('a token rotated long ago and used again revokes its session, and that one only', async () => {
    const account = await active();
    const other = await signInPortal(gate, account);
    const session = await signInPortal(gate, account);
    const sid = claimsOf(session.accessToken)[1].sid as string;
    const stolen = secretToken(account.companyId);
    await h.ownerQuery(
      `INSERT INTO portal.refresh_tokens (company_id, session_id, token_hash, issued_at, expires_at, rotated_at)
       VALUES ($1, $2, $3, clock_timestamp() - interval '1 hour', clock_timestamp() + interval '6 days', clock_timestamp() - interval '1 minute')`,
      [account.companyId, sid, stolen.hash],
    );
    expectCode(await refresh(gate, stolen.token), 401, 'UNAUTHENTICATED');
    expectCode(await who(gate, session.accessToken), 401, 'UNAUTHENTICATED');
    expectCode(await refresh(gate, session.cookie), 401, 'UNAUTHENTICATED');
    expect((await who(gate, other.accessToken)).status).toBe(200);
    expect((await sessionsOf(account.accountId)).sort()).toEqual([null, 'token_reuse'].sort());
    const audit = await h.ownerQuery('SELECT actor_id, metadata FROM audit.audit_entries WHERE source_object_id = $1 AND entry_type = $2', [account.accountId, 'client_portal_sessions_ended']);
    expect(audit.rows).toHaveLength(1);
  });

  it('a refresh token past its 7 days is refused', async () => {
    const account = await active();
    const session = await signInPortal(gate, account);
    const life = await h.ownerQuery<{ days: number; most: number }>(
      `SELECT round(extract(epoch FROM t.expires_at - t.issued_at) / 86400)::int AS days,
              round(extract(epoch FROM s.absolute_expires_at - s.created_at) / 86400)::int AS most
         FROM portal.refresh_tokens t JOIN portal.sessions s USING (company_id, session_id) WHERE s.account_id = $1`,
      [account.accountId],
    );
    expect(life.rows).toEqual([{ days: 7, most: 30 }]);
    const old = secretToken(account.companyId);
    const sid = claimsOf(session.accessToken)[1].sid as string;
    await h.ownerQuery(
      `UPDATE portal.refresh_tokens SET rotated_at = clock_timestamp() - interval '8 days' WHERE session_id = $1`,
      [sid],
    );
    await h.ownerQuery(
      `INSERT INTO portal.refresh_tokens (company_id, session_id, token_hash, issued_at, expires_at)
       VALUES ($1, $2, $3, clock_timestamp() - interval '8 days', clock_timestamp() - interval '1 second')`,
      [account.companyId, sid, old.hash],
    );
    expectCode(await refresh(gate, old.token), 401, 'UNAUTHENTICATED');
  });

  it('the 21st session ends the one least recently refreshed', async () => {
    const account = await active();
    const sessions: PortalSession[] = [];
    for (let i = 0; i < 20; i += 1) sessions.push(await signInPortal(gate, account));
    // The first is refreshed, so that the second is now the oldest.
    const refreshed = await refresh(gate, sessions[0]!.cookie);
    expect(refreshed.status).toBe(200);
    expect((await who(gate, sessions[1]!.accessToken)).status).toBe(200);
    await signInPortal(gate, account);
    const reasons = await sessionsOf(account.accountId);
    expect([reasons.length, reasons.filter((r) => r === null).length, reasons.filter((r) => r === 'session_limit').length]).toEqual([21, 20, 1]);
    expectCode(await who(gate, sessions[1]!.accessToken), 401, 'UNAUTHENTICATED');
    expect((await who(gate, sessions[0]!.accessToken)).status).toBe(200);
  }, 60_000);

  const DEACTIVATE = `UPDATE portal.accounts SET status = 'deactivated', deactivated_at = clock_timestamp(), deactivated_by = created_by, updated_at = clock_timestamp() WHERE account_id = $1`;

  it('a refresh that waits for a deactivation gets nothing', async () => {
    const account = await active();
    const session = await signInPortal(gate, account);
    const before = await h.ownerQuery('SELECT count(*)::int AS n FROM portal.refresh_tokens');
    const res = await acrossAccountLock(h, account.accountId, () => refresh(gate, session.cookie), DEACTIVATE);
    expectCode(res, 401, 'UNAUTHENTICATED');
    expect((await h.ownerQuery('SELECT count(*)::int AS n FROM portal.refresh_tokens')).rows).toEqual(before.rows);
  });

  it('a sign-in that waits for a deactivation gets nothing', async () => {
    const account = await active();
    const res = await acrossAccountLock(h, account.accountId, () => login(gate, account.email), DEACTIVATE);
    expectCode(res, 401, 'INVALID_CREDENTIALS');
    expect(await sessionsOf(account.accountId)).toEqual([]);
  });

  it('a sign-in whose password is changed while it is compared gets nothing', async () => {
    const account = await active();
    const latch = gate.engine.hold();
    const signing = start(login(gate, account.email));
    await bounded(latch.reached, 10_000, 'the compare');
    await h.ownerQuery(`UPDATE portal.credentials SET password_hash = $2 WHERE account_id = $1`, [account.accountId, `$2b$12$${'a'.repeat(53)}`]);
    latch.release();
    expectCode(await signing, 401, 'INVALID_CREDENTIALS');
    expect(await sessionsOf(account.accountId)).toEqual([]);
  });
});

describe('G6a-13: the portal cannot fill the password queue', () => {
  it('beyond five places the portal is told the service is busy, and a member of staff still signs in', async () => {
    const latch = gate.engine.hold();
    const flood = Array.from({ length: 5 }, () => start(login(gate, freshAddress('flood'), WRONG)));
    // Six turns are running at once at most: the portal's five have theirs, and one is left.
    await pollUntil(async () => gate.engine.compared.length === 5, { label: 'the five portal comparisons' });
    const extra = await Promise.all(Array.from({ length: 5 }, () => login(gate, freshAddress('flood'), WRONG)));
    expect(extra.map((r) => [r.status, r.body.error?.code])).toEqual(extra.map(() => [503, 'SERVICE_BUSY']));
    const signing = start(
      request(gate.app).post('/api/v1/auth/login').set('Origin', TEST_APP_ORIGIN).send({ email: f.users.pm1.email, password: FIXTURE_PASSWORD }),
    );
    // While the flood is still held, the member of staff is at their comparison.
    await pollUntil(async () => gate.engine.compared.length === 6, { label: 'the staff comparison' });
    latch.release();
    const res = await signing;
    expect([res.status, res.body.data?.next]).toEqual([200, 'code']);
    expect((await Promise.all(flood)).map((r) => r.status)).toEqual([401, 401, 401, 401, 401]);
  });
});
