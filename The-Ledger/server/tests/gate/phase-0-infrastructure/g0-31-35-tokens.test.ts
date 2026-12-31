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
 * All data is synthetic.
 */
import { createHmac, verify as cryptoVerify } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { gateIds, syntheticEmail } from '../../support/ids.ts';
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
    expect(portal.payload).toMatchObject({ aud: 'ledger-portal', role: 'client', client_id: ctx.ids.clientId, sub: ctx.ids.portalAccount });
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
