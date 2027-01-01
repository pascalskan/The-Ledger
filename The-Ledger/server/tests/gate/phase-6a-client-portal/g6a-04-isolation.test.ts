/** PHASE-6a-client-portal.md §9: G6a-04, G6a-05, G6a-06, G6a-29 and G6a-31. */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { bind, createApiApp, importAuthKeys, loadApiConfig } from '../../../platform/testing/index.ts';
import { portalAuthorityPort, type PortalAuthority } from '../../../platform/index.ts';
import { createPortalModule } from '../../../modules/portal/index.ts';
import { createPortalAuthorityCheck } from '../../../platform/auth/portal-authority-check.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { GATE_PORTAL_SESSION_ID } from '../../support/ids.ts';
import { encodeJwt, gateKeys, portalToken, TEST_APP_ORIGIN } from '../../support/keys.ts';
import { bounded, pollUntil } from '../../support/latch.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import {
  NEW_PASSWORD,
  PASSWORD,
  activate,
  ageLinks,
  ceoToken,
  cookieOf,
  expectCode,
  freshAddress,
  lastPortalToken,
  login,
  mountedRoutes,
  newClient,
  ownCompany,
  portal,
  portalGate,
  portalModules,
  portalProbe,
  portalState,
  refresh,
  setClientStatus,
  setCompanyStatus,
  setPassword,
  signInPortal,
  staff,
  who,
  withIds,
  type Account,
  type MountedRoute,
  type PortalGate,
  type PortalSession,
  type SmallClient,
} from '../../support/phase6a/app.ts';
import { seedPortalFixture, type Fixture } from '../../support/phase6a/fixture.ts';
import { deliver } from '../../support/phase2/users-api.ts';
import { start } from '../../support/phase2/http.ts';
import { recordingEmail } from '../../support/phase2/email.ts';
import { passwordEngine } from '../../support/phase2/password-engine.ts';
import { signInAs } from '../../support/users.ts';
import { apiEnv } from '../../support/test-env.ts';

let h: Harness;
let f: Fixture;
let gate: PortalGate;
let routes: Awaited<ReturnType<typeof mountedRoutes>>;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await drainOutbox(h);
  f = await seedPortalFixture(h);
  gate = await portalGate(h);
  routes = await mountedRoutes(h);
}, 60_000);
afterAll(async () => {
  await h?.close();
});
afterEach(() => {
  gate.engine.clear();
});

const company = () => f.users.companyId;
const client = () => newClient(h, company(), f.users.ceo);

/** Signed in, with both halves of the session shown to work. */
async function signedIn(c?: SmallClient): Promise<{ c: SmallClient; account: Account; session: PortalSession }> {
  const made = c ?? (await client());
  const account = await activate(gate, made);
  const session = await signInPortal(gate, account);
  expect((await who(gate, session.accessToken)).status).toBe(200);
  const first = await refresh(gate, session.cookie);
  expect(first.status).toBe(200);
  return { c: made, account, session: { accessToken: session.accessToken, cookie: cookieOf(first).value } };
}

/** The next request of each half is refused. */
async function expectShut(session: PortalSession, status = 401, code = 'UNAUTHENTICATED'): Promise<void> {
  expectCode(await who(gate, session.accessToken), status, code, 'the access token');
  expectCode(await refresh(gate, session.cookie), status, code, 'the refresh cookie');
}

const send = (route: MountedRoute, token: string | undefined) => {
  const test = request(gate.app)[route.method](withIds(route.path)).set('Origin', TEST_APP_ORIGIN);
  if (token !== undefined) test.set('Authorization', `Bearer ${token}`);
  return route.method === 'get' ? test : test.send({});
};

describe('G6a-04: a token of one surface is nothing on the other', () => {
  it('the portal module is given its own capability and e-mail, and never the staff tokens\'', () => {
    expect([...(createPortalModule().capabilities ?? [])].sort()).toEqual(['email', 'portal_auth']);
  });

  it('a portal token is 401 on every /api/v1 route behind a token, and nothing is written', async () => {
    const { session } = await signedIn();
    expect(routes.api.length).toBeGreaterThan(150);
    for (const prefix of ['/api/v1/clients', '/api/v1/review', '/api/v1/financial', '/api/v1/stock', '/api/v1/assets', '/api/v1/client-']) {
      expect(routes.api.some((r) => r.path.startsWith(prefix)), prefix).toBe(true);
    }
    expect(routes.api.filter((r) => r.path.startsWith('/api/v1/client-'))).not.toEqual([]);
    const before = await portalState(h, company());
    const let_in: string[] = [];
    for (const route of routes.api) {
      const res = await send(route, session.accessToken);
      if (res.status !== 401) let_in.push(`${route.method} ${route.path}: ${res.status}`);
    }
    expect(let_in).toEqual([]);
    expect(await portalState(h, company())).toEqual(before);
  });

  it('a staff token of every role is 401 on every /portal/v1 route behind a token', async () => {
    expect(routes.portal.length).toBeGreaterThan(0);
    const tokens = [await ceoToken(h, f.users.ceo), (await signInAs(h, f.users.pm1)).accessToken, (await signInAs(h, f.users.worker1)).accessToken];
    const let_in: string[] = [];
    for (const route of routes.portal) {
      for (const [i, token] of tokens.entries()) {
        const res = await send(route, token);
        if (res.status !== 401) let_in.push(`${['ceo', 'pm', 'worker'][i]} ${route.method} ${route.path}: ${res.status}`);
      }
    }
    expect(let_in).toEqual([]);
  });

  it('a portal token signed otherwise, for another audience, or with no sid or another is 401', async () => {
    const { session } = await signedIn();
    const claims = JSON.parse(Buffer.from(session.accessToken.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
    const keys = gateKeys();
    const right = { alg: 'HS256', secret: keys.portalSecretBytes } as const;
    // The control: the same claims, signed as the portal signs, pass.
    expect((await who(gate, encodeJwt(claims, right))).status).toBe(200);
    const { sid: _sid, ...noSid } = claims;
    const forged: Array<[string, string]> = [
      ['the platform key and ES256', encodeJwt(claims, { alg: 'ES256', privateKeyPem: keys.privateKeyPem })],
      ['another secret', encodeJwt(claims, { alg: 'HS256', secret: Buffer.alloc(48, 7) })],
      ['no signature', encodeJwt(claims, { alg: 'none' })],
      ['the platform audience', encodeJwt({ ...claims, aud: 'ledger-platform' }, right)],
      ['no sid', encodeJwt(noSid, right)],
      ['an unknown sid', encodeJwt({ ...claims, sid: GATE_PORTAL_SESSION_ID }, right)],
      ['a staff role', encodeJwt({ ...claims, role: 'ceo' }, right)],
      ['another client', encodeJwt({ ...claims, client_id: f.y.clientId }, right)],
      ['another company', encodeJwt({ ...claims, company_id: f.other.companyId }, right)],
    ];
    const answers = [];
    for (const [name, token] of forged) answers.push([name, (await who(gate, token)).status]);
    expect(answers).toEqual(forged.map(([name]) => [name, 401]));
    // The real module answers the platform's question: a token the harness's stand-in would accept is refused.
    expect((await who(gate, portalToken({ portalAccountId: claims.sub as string, companyId: company(), clientId: claims.client_id as string }))).status).toBe(401);
  });
});

describe('G6a-05: how access ends, on the next request', () => {
  it('an ended session', async () => {
    const { account, session, c } = await signedIn();
    expect((await staff(gate, 'post', `/client-portal/accounts/${account.accountId}/end-sessions`, await ceoToken(h, c.ceo))).status).toBe(204);
    await expectShut(session);
  });

  it('a deactivated account', async () => {
    const { account, session, c } = await signedIn();
    expect((await staff(gate, 'post', `/client-portal/accounts/${account.accountId}/deactivate`, await ceoToken(h, c.ceo))).status).toBe(200);
    await expectShut(session);
  });

  it('a client made inactive, with nothing written to the account', async () => {
    const { account, session, c } = await signedIn();
    const row = async () => (await h.ownerQuery('SELECT a::text AS row FROM portal.accounts a WHERE account_id = $1', [account.accountId])).rows;
    const before = await row();
    await setClientStatus(gate, c, 'inactive');
    await expectShut(session);
    expect(await row()).toEqual(before);
  });

  it('a changed address', async () => {
    const { account, session, c } = await signedIn();
    expect((await staff(gate, 'patch', `/client-portal/accounts/${account.accountId}`, await ceoToken(h, c.ceo), { email: freshAddress() })).status).toBe(200);
    await expectShut(session);
  });

  it('a suspended company, and its sessions stay dead when it is active again', async () => {
    const own = await ownCompany(h);
    const { account, session } = await signedIn(own);
    await setCompanyStatus(h, own.companyId, 'suspended');
    await expectShut(session, 403, 'TENANT_SUSPENDED');
    await setCompanyStatus(h, own.companyId, 'active');
    await expectShut(session);
    expect((await login(gate, account.email)).status).toBe(200);
  });
});

describe('G6a-06: the platform fails closed on what the portal answers', () => {
  type Mode = 'real' | 'throws' | 'slow' | 'other client' | 'nothing';
  let mode: Mode = 'real';
  afterEach(() => {
    mode = 'real';
  });

  it('a port that throws, is too slow, answers another client or no account is refused; the real answer passes', async () => {
    const real = createPortalModule();
    const binding = real.providesPorts![0]!;
    const faulty = bind(portalAuthorityPort, (deps) => {
      const port = binding.create(deps) as { check(uow: never, a: string, s: string): Promise<PortalAuthority | null> };
      return {
        async check(uow, accountId, sessionId) {
          if (mode === 'throws') throw new Error('gate: the port failed');
          if (mode === 'slow') await (uow as unknown as { tx: { execute(q: unknown): Promise<unknown> } }).tx.execute(sql`SELECT pg_sleep(30)`);
          if (mode === 'nothing') return null;
          const answer = await port.check(uow as never, accountId, sessionId);
          return mode === 'other client' && answer !== null ? { ...answer, clientId: f.y.clientId } : answer;
        },
      };
    });
    const modules = (await portalModules(() => new Date())).map((m) => (m.name === 'portal' ? { ...m, providesPorts: [faulty] } : m));
    const { app } = await h.buildApp({ env: apiEnv({ TENANT_STATUS_CACHE_MS: '0' }), modules: [...modules, portalProbe], emailTransport: recordingEmail().transport, passwordEngine: passwordEngine() });
    const { session } = await signedIn();
    const ask = () => request(app).get('/portal/v1/__who/who').set('Authorization', `Bearer ${session.accessToken}`);
    expect((await ask()).status).toBe(200);
    const answers: Array<[Mode, number, boolean]> = [];
    for (const each of ['throws', 'slow', 'other client', 'nothing'] as const) {
      mode = each;
      const res = await ask();
      answers.push([each, res.status, res.body.data === undefined]);
    }
    expect(answers.filter(([, status, empty]) => status < 400 || !empty)).toEqual([]);
    expect(answers.filter(([m]) => m === 'other client' || m === 'nothing').map(([, s]) => s)).toEqual([401, 401]);
    mode = 'real';
    expect((await ask()).status).toBe(200);
  }, 60_000);
});

describe('G6a-06: with nobody to answer, nobody passes', () => {
  it('an app with portal routes and no provider of platform.portalAuthority does not start', async () => {
    const config = loadApiConfig(apiEnv(), { loadDotEnv: false });
    if (config.mode !== 'full') throw new Error('gate: full mode');
    const { logger } = await h.buildApp();
    const auth = await importAuthKeys(config);
    const unprovided = (await portalModules(() => new Date())).map((m) => (m.name === 'portal' ? { ...m, providesPorts: [] } : m));
    expect(() =>
      createApiApp({ config, logger, db: h.pools.app, auth, modules: [...unprovided, portalProbe], emailTransport: recordingEmail().transport }),
    ).toThrow(/platform\.portalAuthority/);
  });

  it('and the check itself, with no provider, refuses rather than letting the request by', async () => {
    const check = createPortalAuthorityCheck({ platformPorts: { portalAuthority: () => undefined } } as never);
    const subject = { companyId: company(), accountId: randomUUID(), sessionId: randomUUID(), clientId: randomUUID() } as never;
    await expect(check(subject, 1)).rejects.toThrow();
  });
});

describe('G6a-29: the request limit is per account', () => {
  it('the 61st request in a minute is 429 and another account is not touched', async () => {
    const one = await signedIn();
    const two = await signedIn();
    const statuses: number[] = [];
    // `signedIn` has made one request of this account.
    for (let i = 0; i < 59; i += 1) statuses.push((await who(gate, one.session.accessToken)).status);
    expect(statuses).toEqual(Array<number>(59).fill(200));
    const over = await who(gate, one.session.accessToken);
    expectCode(over, 429, 'RATE_LIMITED');
    expect((await who(gate, two.session.accessToken)).status).toBe(200);
  }, 60_000);
});

describe('G6a-31: a client switched off and on again', () => {
  it('the old session is dead for good, the password works again, and a link used meanwhile is refused', async () => {
    const { account, session, c } = await signedIn();
    await ageLinks(h, account.email);
    expect((await portal(gate, 'post', '/auth/password-reset', { body: { email: account.email } })).status).toBe(202);
    await deliver(h, gate.worker, c.companyId);
    const link = lastPortalToken(gate.email, account.email);
    await setClientStatus(gate, c, 'inactive');
    await expectShut(session);
    expectCode(await login(gate, account.email), 401, 'INVALID_CREDENTIALS');
    expectCode(await setPassword(gate, link, NEW_PASSWORD), 400, 'INVALID_LINK');
    await setClientStatus(gate, c, 'active');
    await expectShut(session);
    const fresh = await signInPortal(gate, account, PASSWORD);
    expect((await who(gate, fresh.accessToken)).status).toBe(200);
    await expectShut(session);
  });

  it('a sign-in held across the switch off and on gives a session that never works', async () => {
    const c = await client();
    const account = await activate(gate, c);
    // With twenty live sessions the next sign-in locks the oldest, after it has read the client: it is held there.
    for (let i = 0; i < 20; i += 1) await signInPortal(gate, account);
    const res = await h.pools.owner.withClient(async (holder) => {
      await holder.query('BEGIN');
      try {
        await holder.query('SELECT 1 FROM portal.sessions WHERE account_id = $1 ORDER BY created_at LIMIT 1 FOR UPDATE', [account.accountId]);
        const signing = start(login(gate, account.email));
        await pollUntil(
          async () => (await h.ownerQuery(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rowCount !== 0,
          { label: 'the sign-in waiting' },
        );
        await bounded(setClientStatus(gate, c, 'inactive'), 10_000, 'switching off');
        await bounded(setClientStatus(gate, c, 'active'), 10_000, 'switching on');
        await holder.query('COMMIT');
        return await signing;
      } finally {
        await holder.query('ROLLBACK').catch(() => undefined);
      }
    });
    expect(res.status).toBe(200);
    const held = { accessToken: res.body.data.accessToken as string, cookie: cookieOf(res).value };
    await expectShut(held);
    expect((await who(gate, (await signInPortal(gate, account)).accessToken)).status).toBe(200);
  }, 60_000);
});
