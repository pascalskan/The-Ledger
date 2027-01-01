/**
 * G0-31 to G0-35 and G0-48 - tokens, tenant context and routing.
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md 9.9; token rules in 4.3 (R2-14), S-09, S-10, R2-04.
 *
 * Two parts:
 * - controls on the case generator in `support/token-cases.ts`: each G0-32 attack token is decoded and proved to
 *   differ from the valid baseline in exactly the one way the spec row names, and the baseline itself is proved to
 *   be a properly signed token. Without these, an attack case that was malformed in two ways (or not at all)
 *   would still get a 401 from a correct platform and the gate would prove nothing;
 * - the cases sent to the full-mode app over Supertest: status and code, `WWW-Authenticate`, the request ID in
 *   the envelope, that the probe handler never ran, and that no token or header value was logged.
 *
 * G0-34 also holds the platform's part of the client portal (D-59, spec 4.11.5): `sid` in a portal token, the
 * `platform.portalAuthority` check on every portal request, and the request limit per portal account.
 *
 * All data is synthetic.
 */
import { createHmac, randomUUID, verify as cryptoVerify } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { Router, type Express } from 'express';
import request from 'supertest';
import {
  bind,
  buildRegistries,
  portalAuthorityPort,
  RegistryError,
  type ExecutionContext,
  type ModuleRegistration,
  type PortalAuthority,
} from '../../../platform/testing/index.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { GATE_PORTAL_SESSION_ID, gateIds, seededClientId, syntheticEmail } from '../../support/ids.ts';
import { gateKeys, nowSeconds, platformToken, portalToken } from '../../support/keys.ts';
import {
  G035_CASES,
  PROBE_PATHS,
  g032Baseline,
  g032Cases,
  g033Cases,
  validPlatformToken,
  validPortalToken,
  type CaseContext,
  type TokenCase,
} from '../../support/token-cases.ts';
import { PORTAL_AUTHORITY_STUB_MODULE, withPlatformStubs } from '../../support/probe-modules.ts';

const ctx: CaseContext = { ids: gateIds(), keys: gateKeys(), now: nowSeconds() };

interface Decoded {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signingInput: string;
  signature: Buffer;
}

function decode(token: string): Decoded {
  const [h, p, s] = token.split('.');
  return {
    header: JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as Record<string, unknown>,
    payload: JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Record<string, unknown>,
    signingInput: `${h}.${p}`,
    signature: Buffer.from(s ?? '', 'base64url'),
  };
}

const verifiesEs256 = (token: string, publicKeyPem: string): boolean => {
  const d = decode(token);
  return cryptoVerify('sha256', Buffer.from(d.signingInput), { key: publicKeyPem, dsaEncoding: 'ieee-p1363' }, d.signature);
};

const verifiesHs256 = (token: string, secret: Buffer): boolean => {
  const d = decode(token);
  const expected = createHmac('sha256', secret).update(d.signingInput).digest();
  return expected.length === d.signature.length && expected.equals(d.signature);
};

/** Claim names whose value differs between two payloads (a claim absent on one side counts). */
function differingClaims(a: Record<string, unknown>, b: Record<string, unknown>): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]))
    .sort();
}

const baselineToken = validPlatformToken(ctx);
const baseline = decode(baselineToken);
const cases = g032Cases(ctx);
const byId = (id: string): TokenCase => {
  const c = cases.find((x) => x.id === id);
  if (!c) throw new Error(`no case ${id}`);
  return c;
};
const presented = (c: TokenCase): Decoded => {
  if (!c.token) throw new Error(`${c.id} presents no token`);
  return decode(c.token);
};

describe('G0-32 case generator - controls (section 9.9, 4.3)', () => {
  it('G0-32(controls-1): the baseline token is a correctly signed ES256 platform token with the 4.3 claims', () => {
    expect(baseline.header).toMatchObject({ alg: 'ES256' });
    expect(baseline.payload).toMatchObject({
      iss: 'the-ledger',
      aud: 'ledger-platform',
      sub: ctx.ids.userU1,
      company_id: ctx.ids.companyA,
      role: 'pm',
      iat: ctx.now,
      exp: ctx.now + 900,
    });
    expect(Object.keys(baseline.payload).sort()).toEqual(['aud', 'company_id', 'email', 'exp', 'iat', 'iss', 'role', 'sid', 'sub']);
    expect(verifiesEs256(baselineToken, ctx.keys.publicKeyPem)).toBe(true);
    expect(g032Baseline(ctx).expect.status).toBe(200);
  });

  it('G0-32(controls-2): the cases cover rows (a) to (t), each once, every attack refused with 401', () => {
    const ids = cases.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const letters = new Set(ids.map((id) => /G0-32\(([a-z])/.exec(id)![1]));
    expect([...letters].sort().join('')).toBe('abcdefghijklmnopqrst');
    for (const c of cases) {
      expect(c.expect.status, c.id).toBe(401);
      expect(c.expect.wwwAuthenticate, c.id).toBe(true);
      // Section 9.9: (c) is TOKEN_EXPIRED; every other case is UNAUTHENTICATED.
      expect(c.expect.code, c.id).toBe(c.id === 'G0-32(c)' ? 'TOKEN_EXPIRED' : 'UNAUTHENTICATED');
    }
  });

  it('G0-32(controls-3): claim-level attacks differ from the baseline in exactly the intended claims, and are correctly signed', () => {
    const expectedDiff: Record<string, string[]> = {
      'G0-32(c)': ['exp', 'iat'],
      'G0-32(h)': ['aud'],
      'G0-32(i)': ['iss'],
      'G0-32(j)': ['company_id'],
      'G0-32(k)': ['company_id'],
      'G0-32(l)': ['role'],
      'G0-32(n)': ['exp'],
      'G0-32(o)': ['exp'],
      'G0-32(p)': ['exp', 'iat'],
      'G0-32(q)': ['exp', 'iat'],
    };
    for (const [id, keys] of Object.entries(expectedDiff)) {
      const d = presented(byId(id));
      expect(differingClaims(d.payload, baseline.payload), id).toEqual(keys);
      // Signed with the run key: the signature is not what gets these refused.
      expect(verifiesEs256(byId(id).token!, ctx.keys.publicKeyPem), id).toBe(true);
    }
  });

  it('G0-32(controls-4): the time-based attacks have the exact shape the rows name', () => {
    const c = presented(byId('G0-32(c)')).payload as { iat: number; exp: number };
    expect(c.exp).toBeLessThan(ctx.now); // expired ...
    expect(ctx.now - c.iat).toBeLessThan(15 * 60); // ... but inside the 15-minute age limit,
    expect(c.exp - c.iat).toBeLessThanOrEqual(900); // ... with a valid lifetime: expiry is the only defect
    expect('exp' in presented(byId('G0-32(n)')).payload).toBe(false);
    const o = presented(byId('G0-32(o)')).payload as { iat: number; exp: number };
    expect(o.iat).toBe(ctx.now);
    expect(o.exp - o.iat).toBe(24 * 60 * 60); // exactly 24 hours after iat
    const p = presented(byId('G0-32(p)')).payload as { iat: number; exp: number };
    expect(p.iat).toBe(ctx.now + 600);
    expect(p.exp - p.iat).toBe(900); // a valid lifetime: the future iat is the only defect
    const q = presented(byId('G0-32(q)')).payload as { iat: number; exp: number };
    expect(Number.isInteger(q.iat)).toBe(false);
    expect(Number.isInteger(q.exp)).toBe(true);
    expect(q.exp - q.iat).toBeLessThanOrEqual(900);
    expect(q.iat).toBeLessThan(ctx.now);
  });

  it('G0-32(controls-5): signature and algorithm attacks are what they claim to be', () => {
    // (d) same header and payload as a valid token, signature changed, no longer verifies.
    const d = presented(byId('G0-32(d)'));
    expect(d.header).toEqual(baseline.header);
    expect(d.payload).toEqual(baseline.payload);
    expect(d.signature.equals(baseline.signature)).toBe(false);
    expect(d.signature.length).toBe(64);
    expect(verifiesEs256(byId('G0-32(d)').token!, ctx.keys.publicKeyPem)).toBe(false);
    // (e) alg none, empty signature, otherwise the valid claims.
    const e = presented(byId('G0-32(e)'));
    expect(e.header.alg).toBe('none');
    expect(e.signature.length).toBe(0);
    expect(byId('G0-32(e)').token!.endsWith('.')).toBe(true);
    expect(e.payload).toEqual(baseline.payload);
    // (f) algorithm confusion: HS256, genuinely signed with the portal secret, platform claims.
    const f = presented(byId('G0-32(f)'));
    expect(f.header.alg).toBe('HS256');
    expect(verifiesHs256(byId('G0-32(f)').token!, ctx.keys.portalSecretBytes)).toBe(true);
    expect(f.payload).toEqual(baseline.payload);
    expect(f.payload.aud).toBe('ledger-platform');
    // (g) a real ES256 signature, from a key that is not this run's.
    const g = presented(byId('G0-32(g)'));
    expect(g.header.alg).toBe('ES256');
    expect(g.payload).toEqual(baseline.payload);
    expect(verifiesEs256(byId('G0-32(g)').token!, ctx.keys.publicKeyPem)).toBe(false);
    expect(g.signature.length).toBe(64);
  });

  it('G0-32(controls-6): the header-level attacks send what the rows name', () => {
    expect(byId('G0-32(a)').headers).toEqual({});
    expect(byId('G0-32(b)').headers.Authorization).toMatch(/^Basic [A-Za-z0-9+/=]+$/);
    // (m) the valid token only in the query string; no Authorization header at all.
    const m = byId('G0-32(m)');
    expect(m.headers).toEqual({});
    expect(Object.values(m.query)).toContain(m.token);
    expect(verifiesEs256(m.token!, ctx.keys.publicKeyPem)).toBe(true); // a fully valid token, refused only for where it is
    // (r) scheme case and spacing; the token inside is valid.
    const tokenOf = (id: string): string => byId(id).token!;
    expect(byId('G0-32(r1)').headers.Authorization).toBe(`bearer ${tokenOf('G0-32(r1)')}`);
    expect(byId('G0-32(r2)').headers.Authorization).toBe(`BEARER ${tokenOf('G0-32(r2)')}`);
    expect(byId('G0-32(r3)').headers.Authorization).toBe(`Bearer  ${tokenOf('G0-32(r3)')}`);
    for (const id of ['G0-32(r1)', 'G0-32(r2)', 'G0-32(r3)']) {
      expect(verifiesEs256(tokenOf(id), ctx.keys.publicKeyPem), id).toBe(true);
    }
    // (s) exactly 5 000 characters. (t) two valid-looking tokens separated by a comma.
    expect(byId('G0-32(s)').headers.Authorization).toHaveLength(5000);
    const t = byId('G0-32(t)').headers.Authorization;
    expect(t.split(',')).toHaveLength(2);
    for (const part of t.split(',')) expect(part.trim()).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(t.split(',')[0]).not.toBe(t.split(',')[1]);
  });
});

describe('G0-33 and G0-35 case generators - controls (section 9.9)', () => {
  it('G0-33(controls): the swapped tokens are genuine tokens of the other type, on the other surface', () => {
    const [portalOnApi, platformOnPortal] = g033Cases(ctx);
    const portal = decode(portalOnApi.token!);
    expect(portal.header.alg).toBe('HS256');
    expect(portal.payload).toMatchObject({ aud: 'ledger-portal', role: 'client', client_id: ctx.ids.clientId, sub: ctx.ids.portalAccount, sid: GATE_PORTAL_SESSION_ID });
    expect(verifiesHs256(portalOnApi.token!, ctx.keys.portalSecretBytes)).toBe(true);
    expect(portalOnApi.path).toBe(PROBE_PATHS.apiContext);
    expect(portalOnApi.token).toBe(validPortalToken(ctx));

    const platform = decode(platformOnPortal.token!);
    expect(platform.header.alg).toBe('ES256');
    expect(verifiesEs256(platformOnPortal.token!, ctx.keys.publicKeyPem)).toBe(true);
    expect(platformOnPortal.path).toBe(PROBE_PATHS.portalContext);
    for (const c of [portalOnApi, platformOnPortal]) expect(c.expect).toEqual({ status: 401, wwwAuthenticate: true });
  });

  it('G0-35(controls): the four requests are in the spec order, none of them expects HTML', () => {
    expect(G035_CASES.map((c) => [c.path, c.token, c.expect.status])).toEqual([
      ['/api/v1/nothing', 'platform', 404],
      ['/api/v1/nothing', 'none', 401],
      ['/api/foo', 'none', 404],
      ['/portal/v1/nothing', 'portal', 404],
    ]);
    expect(G035_CASES[0].expect.code).toBe('NOT_FOUND');
    for (const c of G035_CASES) expect(c.expect.html).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Against the platform: the case data above is sent to the probe routes over Supertest.
// ---------------------------------------------------------------------------

let gate: Harness;

beforeAll(async () => {
  gate = await createHarness();
  await gate.fixtures();
});
afterAll(async () => {
  await gate?.close();
});

/** Sends one token case to the full-mode app. */
function send(app: Express, c: TokenCase): request.Test {
  let req = request(app).get(c.path);
  for (const [name, value] of Object.entries(c.headers)) req = req.set(name, value);
  if (Object.keys(c.query).length > 0) req = req.query({ ...c.query });
  return req;
}

/** Everything of a case that must never be logged: the token, and the whole Authorization header value. */
const secretsOf = (c: TokenCase): string[] =>
  [c.token, c.headers.Authorization, ...Object.values(c.query)].filter((v): v is string => typeof v === 'string' && v.length > 20);

describe('G0-31 tenant context from the token (S-10)', () => {
  it('G0-31: a valid platform token for company A, user U1, role pm -> contextOf(req) is that context, causation null', async () => {
    const token = platformToken({ userId: gate.ids.userU1, companyId: gate.ids.companyA, role: 'pm', email: syntheticEmail('g031') });
    const res = await request(gate.api.app).get(PROBE_PATHS.apiContext).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      companyId: gate.ids.companyA,
      actor: { kind: 'user', userId: gate.ids.userU1, role: 'pm' },
      causation: null,
    });
    // The context never carries the token's other claims.
    expect(Object.keys(res.body.actor).sort()).toEqual(['kind', 'role', 'userId']);
  });
});

describe('G0-32 token verification rules against the probe route (4.3, R2-14)', () => {
  it('G0-32(baseline): a valid platform token reaches the probe handler', async () => {
    const c = g032Baseline(ctx);
    const before = gate.kit.runs('context');
    const res = await send(gate.api.app, c);
    expect(res.status).toBe(200);
    expect(gate.kit.runs('context')).toBe(before + 1);
  });

  // D-55. Built inside the test: the server's clock then is never earlier than the one the token
  // was built from, so +3 is at most 3 seconds ahead, and +120 stays far beyond the tolerance.
  it.each([
    ['a few seconds ahead -> accepted', 3, 200],
    ['clearly beyond the tolerance -> 401 UNAUTHENTICATED', 120, 401],
  ] as const)('G0-32(p2): iat %s, on both surfaces', async (_case, ahead, status) => {
    const iat = Math.floor(Date.now() / 1000) + ahead;
    const platform = platformToken(
      { userId: gate.ids.userU1, companyId: gate.ids.companyA, role: 'pm', email: syntheticEmail('g032p2') },
      { iat },
    );
    const portal = portalToken(
      { portalAccountId: gate.ids.portalAccount, companyId: gate.ids.companyA, clientId: gate.ids.clientId },
      { iat },
    );
    for (const [path, token] of [
      [PROBE_PATHS.apiContext, platform],
      [PROBE_PATHS.portalContext, portal],
    ] as const) {
      const res = await request(gate.api.app).get(path).set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(status);
      if (status === 401) expect(res.body?.error?.code).toBe('UNAUTHENTICATED');
    }
  });

  for (const c of cases) {
    it(`${c.id}: ${c.description} -> ${c.expect.status} ${c.expect.code}, WWW-Authenticate set, handler not run, nothing secret logged`, async () => {
      const before = gate.kit.runs('context');
      const res = await send(gate.api.app, c);
      expect(res.status).toBe(c.expect.status);
      expect(res.body?.error?.code).toBe(c.expect.code);
      expect(res.headers['www-authenticate']).toBeTruthy();
      expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
      expect(gate.kit.runs('context'), 'the probe handler ran').toBe(before);
      expect(gate.logs.leaks(secretsOf(c)), 'a token or header value was logged').toEqual([]);
    });
  }
});

describe('G0-33 token types cannot be swapped', () => {
  for (const c of g033Cases(ctx)) {
    it(`${c.id}: ${c.description} -> 401, handler not run`, async () => {
      const before = gate.kit.runs('context');
      const res = await send(gate.api.app, c);
      expect(res.status).toBe(401);
      expect(res.headers['www-authenticate']).toBeTruthy();
      expect(gate.kit.runs('context')).toBe(before);
      expect(gate.logs.leaks(secretsOf(c))).toEqual([]);
    });
  }

  it('G0-33(control): each token type is accepted on its own surface', async () => {
    const platform = await request(gate.api.app).get(PROBE_PATHS.apiContext).set('Authorization', `Bearer ${validPlatformToken(ctx)}`);
    const portal = await request(gate.api.app).get(PROBE_PATHS.portalContext).set('Authorization', `Bearer ${validPortalToken(ctx)}`);
    expect([platform.status, portal.status]).toEqual([200, 200]);
  });
});

describe('G0-34 portal middleware', () => {
  it('G0-34: a valid portal token -> actor portal_user { portalAccountId, clientId, role client } with the token company', async () => {
    const token = validPortalToken(ctx);
    const res = await request(gate.api.app).get(PROBE_PATHS.portalContext).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      companyId: ctx.ids.companyA,
      actor: { kind: 'portal_user', portalAccountId: ctx.ids.portalAccount, clientId: ctx.ids.clientId, role: 'client' },
      causation: null,
      requestId: res.headers['x-request-id'],
    });
  });
});

/** What the portal's authority port does next, and what it was asked. Company A is at lifecycle version 1. */
interface Portal {
  answer: (accountId: string, uow: Parameters<PortalPortCheck>[0]) => Promise<PortalAuthority | null>;
  readonly calls: Array<{ accountId: string; sessionId: string; context: ExecutionContext }>;
}
type PortalPortCheck = import('../../../platform/testing/index.ts').PortalAuthorityPort['check'];

const liveAt = (accountId: string, tenantLifecycleVersion = 1): PortalAuthority => ({
  clientId: seededClientId(accountId),
  session: { live: true, tenantLifecycleVersion },
});

/** A full app whose portal authority port answers as the returned switch says. A new app: a new request count. */
async function portalApp(portalRequestClock?: () => number): Promise<{ app: Express; portal: Portal }> {
  const portal: Portal = { answer: async (accountId) => liveAt(accountId), calls: [] };
  const own: ModuleRegistration = {
    name: 'gate_own_portal',
    providesPorts: [
      bind(portalAuthorityPort, () => ({
        async check(uow, accountId, sessionId) {
          portal.calls.push({ accountId, sessionId, context: uow.context });
          return portal.answer(accountId, uow);
        },
      })),
    ],
  };
  const built = await gate.buildApp({
    modules: [...gate.kit.modules, own],
    ...(portalRequestClock === undefined ? {} : { portalRequestClock }),
  });
  return { app: built.app, portal };
}

const asPortal = (app: Express, token: string) => request(app).get(PROBE_PATHS.portalContext).set('Authorization', `Bearer ${token}`);

const accountToken = (portalAccountId: string): string =>
  portalToken({ portalAccountId, companyId: ctx.ids.companyA, clientId: seededClientId(portalAccountId) });

describe('G0-34 portal tokens name a session (PA6a-02)', () => {
  it.each([
    ['no sid', { omit: ['sid'] }],
    ['a sid that is not a UUID', { set: { sid: 'not-a-uuid' } }],
  ] as const)('G0-34(sid): %s -> 401 before the port is asked', async (_case, overrides) => {
    const { app, portal } = await portalApp();
    const token = validPortalToken(ctx, overrides);
    const before = gate.kit.runs('context');
    const res = await asPortal(app, token);
    expect([res.status, res.body.error.code]).toEqual([401, 'UNAUTHENTICATED']);
    expect(res.headers['www-authenticate']).toBeTruthy();
    expect(portal.calls).toEqual([]);
    expect(gate.kit.runs('context')).toBe(before);
    expect(gate.logs.leaks([token])).toEqual([]);
    // Control: the same claims with the sid are accepted.
    expect((await asPortal(app, validPortalToken(ctx))).status).toBe(200);
  });
});

describe('G0-34 the portal authority check, on every request (PA6a-03)', () => {
  it('G0-34(port): each request asks once, for the account and session of the token, in a system context of its company', async () => {
    const { app, portal } = await portalApp();
    const token = validPortalToken(ctx);
    const first = await asPortal(app, token);
    const second = await asPortal(app, token);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(portal.calls.map((c) => [c.accountId, c.sessionId, c.context.companyId, c.context.actor])).toEqual(
      Array.from({ length: 2 }, () => [ctx.ids.portalAccount, GATE_PORTAL_SESSION_ID, ctx.ids.companyA, { kind: 'system', component: 'platform.portalAuthority' }]),
    );
  });

  const session = (live: boolean, tenantLifecycleVersion: number) => ({ live, tenantLifecycleVersion });
  const REFUSED: Array<[string, (accountId: string) => PortalAuthority | null]> = [
    ['no such account', () => null],
    ['another client than the token names', (id) => ({ ...liveAt(id), clientId: randomUUID() })],
    ['a session that is unknown', (id) => ({ clientId: seededClientId(id), session: null })],
    ['a session that is not live', (id) => ({ clientId: seededClientId(id), session: session(false, 1) })],
    ["a session older than the company's lifecycle version", (id) => liveAt(id, 0)],
  ];

  it.each(REFUSED)('G0-34(refused): the port answers %s -> the 401 of an ended staff session, and nothing runs', async (_case, answer) => {
    const { app, portal } = await portalApp();
    const token = validPortalToken(ctx);
    expect((await asPortal(app, token)).status).toBe(200); // control: the same token, a live account
    portal.answer = async (accountId) => answer(accountId);
    const before = gate.kit.runs('context');
    const res = await asPortal(app, token);
    // A staff token whose session is unknown: what an ended staff session answers.
    const staff = await request(app)
      .get(PROBE_PATHS.apiContext)
      .set('Authorization', `Bearer ${validPlatformToken(ctx, { set: { sid: randomUUID() } })}`);
    expect([staff.status, staff.body.error.code]).toEqual([401, 'UNAUTHENTICATED']);
    const seen = (r: request.Response) => [r.status, r.headers['www-authenticate'], { ...r.body.error, requestId: undefined }];
    expect(seen(res)).toEqual(seen(staff));
    expect(gate.kit.runs('context')).toBe(before);
    expect(gate.logs.leaks([token])).toEqual([]);
  });

  it("G0-34(version): a session newer than the company's cached version is accepted", async () => {
    const { app, portal } = await portalApp();
    portal.answer = async (accountId) => liveAt(accountId, 2);
    expect((await asPortal(app, validPortalToken(ctx))).status).toBe(200);
  });

  const FAILED: Array<[string, Portal['answer']]> = [
    ['throws', async () => { throw new Error('gate: the portal read failed'); }],
    ['answers nothing', async () => undefined as never],
    ['answers a lifecycle version that is not an integer', async (id) => liveAt(id, 1.5)],
  ];

  it.each(FAILED)('G0-34(closed): the port %s -> 500 INTERNAL_ERROR, and nothing runs', async (_case, answer) => {
    const { app, portal } = await portalApp();
    const token = validPortalToken(ctx);
    portal.answer = answer;
    const before = gate.kit.runs('context');
    const res = await asPortal(app, token);
    expect([res.status, res.body.error.code]).toEqual([500, 'INTERNAL_ERROR']);
    expect(gate.kit.runs('context')).toBe(before);
    expect(gate.logs.leaks([token])).toEqual([]);
  });

  it('G0-34(closed): the port does not answer within 2 seconds -> 500 INTERNAL_ERROR, and nothing runs', async () => {
    const { app, portal } = await portalApp();
    // A read that is stuck in the database, as G2-64 makes the staff one.
    portal.answer = async (accountId, uow) => {
      await uow.tx.execute(sql`SELECT pg_sleep(6)`);
      return liveAt(accountId);
    };
    const before = gate.kit.runs('context');
    const started = Date.now();
    const res = await asPortal(app, validPortalToken(ctx));
    expect([res.status, res.body.error.code]).toEqual([500, 'INTERNAL_ERROR']);
    expect(Date.now() - started).toBeLessThan(5_000); // the limit cut it short, not the read's end
    expect(gate.kit.runs('context')).toBe(before);
  });

  it('G0-34(provider): an API with portal routers and no provider of the port does not start', () => {
    const modules = withPlatformStubs(gate.kit.modules).filter((m) => m.name !== PORTAL_AUTHORITY_STUB_MODULE);
    const build = (list: ModuleRegistration[]) => () =>
      buildRegistries({ modules: list, process: 'api', pool: gate.pools.app, logger: gate.logger, nodeEnv: 'test' });
    expect(build(modules)).toThrow(RegistryError);
    expect(build(modules)).toThrow(/platform\.portalAuthority/);
    expect(build(withPlatformStubs(gate.kit.modules))).not.toThrow(); // control
  });
});

describe('G0-34 public portal routes (D-59)', () => {
  it('G0-34(public): a public portal route outside /auth is refused at start-up', () => {
    const own = (publicRoutes: ModuleRegistration['publicRoutes']): ModuleRegistration => ({
      name: 'gate_own_public',
      portalRouters: { '/__own': () => Router() },
      publicRoutes,
    });
    const build = (module: ModuleRegistration) => () =>
      buildRegistries({ modules: withPlatformStubs([module]), process: 'api', pool: gate.pools.app, logger: gate.logger, nodeEnv: 'test' });
    const route = { surface: 'portal', method: 'POST', path: '/__own/open', handler: () => (_req: unknown, res: { end(): void }) => res.end() } as const;
    expect(build(own([route as never]))).toThrow(RegistryError);
    expect(build(own([route as never]))).toThrow(/outside \/auth/);
    expect(build(own([]))).not.toThrow(); // control: the same module without the route
  });
});

describe('G0-34 the request limit per portal account (PA6a-09)', () => {
  const statuses = async (app: Express, token: string, count: number): Promise<number[]> => {
    const seen: number[] = [];
    for (let i = 0; i < count; i += 1) seen.push((await asPortal(app, token)).status);
    return seen;
  };
  const passes = Array.from({ length: 60 }, () => 200);

  it('G0-34(limit): 60 in a minute pass, the next is 429 with Retry-After, another account is unaffected, and a new minute starts over', async () => {
    let now = 1_000_000;
    const { app, portal } = await portalApp(() => now);
    const token = accountToken(randomUUID());
    expect(await statuses(app, token, 60)).toEqual(passes);
    now += 15_000;
    const before = gate.kit.runs('context');
    const asked = portal.calls.length;
    const over = await asPortal(app, token);
    expect([over.status, over.body.error.code, over.headers['retry-after']]).toEqual([429, 'RATE_LIMITED', '45']);
    expect(gate.kit.runs('context')).toBe(before);
    expect(portal.calls.length, 'an account over its limit costs no unit: the port is not asked').toBe(asked);
    expect((await asPortal(app, accountToken(randomUUID()))).status).toBe(200);
    now += 44_999;
    expect((await asPortal(app, token)).status).toBe(429);
    now += 1;
    expect((await asPortal(app, token)).status).toBe(200);
  });

  it('G0-34(limit): an ended session costs at most 60 checks and uses up none of its account\'s allowance', async () => {
    const { app, portal } = await portalApp(() => 1_000_000);
    const id = randomUUID();
    const tokenOf = (sid: string) =>
      portalToken({ portalAccountId: id, companyId: ctx.ids.companyA, clientId: seededClientId(id) }, { set: { sid } });
    portal.answer = async (accountId) => ({ clientId: seededClientId(accountId), session: null });
    expect(await statuses(app, tokenOf(randomUUID()), 61)).toEqual([...Array.from({ length: 60 }, () => 401), 429]);
    expect(portal.calls.length).toBe(60);
    portal.answer = async (accountId) => liveAt(accountId);
    expect(await statuses(app, tokenOf(randomUUID()), 61)).toEqual([...passes, 429]);
  });
});

describe('G0-35 unmatched API paths never reach the frontend', () => {
  it('G0-35: the four requests in order; none returns HTML and none reaches the frontend handler', async () => {
    const built = await gate.buildApp();
    let reachedFrontend = 0;
    // The frontend is mounted LAST (PS-02 step 5): a catch-all that would answer anything left over.
    built.app.use((_req, res) => {
      reachedFrontend += 1;
      res.status(200).type('html').send('<html><body>FRONTEND-SENTINEL</body></html>');
    });
    const tokens = { platform: validPlatformToken(ctx), portal: validPortalToken(ctx), none: undefined };
    for (const c of G035_CASES) {
      const req = request(built.app).get(c.path);
      const t = tokens[c.token];
      const res = await (t === undefined ? req : req.set('Authorization', `Bearer ${t}`));
      expect(res.status, c.id).toBe(c.expect.status);
      if (c.expect.code) expect(res.body.error.code, c.id).toBe(c.expect.code);
      expect(res.headers['content-type'], c.id).not.toMatch(/html/);
      expect(res.text, c.id).not.toContain('FRONTEND-SENTINEL');
    }
    expect(reachedFrontend).toBe(0);
    // Control: a path that is not the API's reaches the frontend handler.
    const spa = await request(built.app).get('/portal/projects');
    expect(spa.status).toBe(200);
    expect(spa.text).toContain('FRONTEND-SENTINEL');
    expect(reachedFrontend).toBe(1);
  });
});

describe('G0-48 namespaces, public routes and contextOf (R2-04)', () => {
  const token = (): string => platformToken({ userId: gate.ids.userU1, companyId: gate.ids.companyA, role: 'pm', email: syntheticEmail('g048') });
  const authed = (path: string): request.Test => request(gate.api.app).get(path).set('Authorization', `Bearer ${token()}`);

  it("G0-48(a): GET /api/v1/__beta/x with a valid token -> no X-Alpha header (Alpha's middleware never runs on Beta's paths)", async () => {
    const res = await authed('/api/v1/__beta/x');
    expect(res.status).toBe(200);
    expect(res.headers['x-alpha']).toBeUndefined();
    expect(gate.kit.runs('beta-x')).toBeGreaterThan(0);
  });

  it("G0-48(a)(control): Alpha's middleware does run on Alpha's own paths", async () => {
    const res = await authed('/api/v1/__alpha/ping');
    expect(res.status).toBe(200);
    expect(res.headers['x-alpha']).toBe('1');
  });

  it('G0-48(b): POST /api/v1/__alpha/login without a token reaches the public handler', async () => {
    const before = gate.kit.runs('alpha-login');
    const res = await request(gate.api.app).post('/api/v1/__alpha/login');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ public: true });
    expect(gate.kit.runs('alpha-login')).toBe(before + 1);
  });

  it('G0-48(c): GET /api/v1/__alpha/login without a token -> 401 (only the declared method and path are public)', async () => {
    const before = gate.kit.runs('alpha-login');
    const res = await request(gate.api.app).get('/api/v1/__alpha/login');
    expect(res.status).toBe(401);
    expect(gate.kit.runs('alpha-login')).toBe(before);
  });

  it('G0-48(d): the public handler calls contextOf(req) -> 500 INTERNAL_ERROR, MissingRequestContextError in the log', async () => {
    gate.logs.clear();
    const res = await request(gate.api.app).post('/api/v1/__alpha/login').query({ mode: 'context' });
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(res.body.error.message).toBe('An unexpected error occurred.');
    const errors = gate.logs.atLevel('ERROR');
    expect(errors.some((l) => JSON.stringify(l).includes('MissingRequestContextError'))).toBe(true);
  });

  it('G0-48(e): a handler that reads the context after await setTimeout(0), outside the request async scope, still behaves', async () => {
    const res = await authed('/api/v1/__probe/deferred-context');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ companyId: gate.ids.companyA, actor: { kind: 'user', userId: gate.ids.userU1, role: 'pm' } });
  });
});
