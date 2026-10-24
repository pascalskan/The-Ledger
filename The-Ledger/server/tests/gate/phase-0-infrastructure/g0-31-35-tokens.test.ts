/**
 * G0-31 to G0-35 and G0-48 - tokens, tenant context and routing.
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md 9.9; token rules in 4.3 (R2-14), S-09, S-10, R2-04.
 *
 * What runs now: the controls on the case generator in `support/token-cases.ts`.
 * Each G0-32 attack token is decoded and proved to differ from the valid
 * baseline in exactly the one way the spec row names, and the baseline itself
 * is proved to be a properly signed token. Without these, an attack case that
 * was accidentally malformed in two ways (or not at all) would still get a
 * 401 from a correct platform and the gate would prove nothing.
 *
 * What waits for the platform (`it.todo`): sending each case to the probe
 * route over Supertest and asserting the response, that the probe handler
 * never ran, that nothing was logged with the token, and the context checks of
 * G0-31, G0-34 and G0-48. They need `createApiApp`, the probe registrations
 * and the log capture, none of which exist on this branch. Wire them after the
 * merge; do not leave a todo behind.
 *
 * No database is used. All data is synthetic.
 */
import { createHmac, verify as cryptoVerify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { gateIds } from '../../support/ids.ts';
import { gateKeys, nowSeconds } from '../../support/keys.ts';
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
    expect(Object.keys(baseline.payload).sort()).toEqual(['aud', 'company_id', 'email', 'exp', 'iat', 'iss', 'role', 'sub']);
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
// Waiting for the platform. Each todo names the row it will become.
// ---------------------------------------------------------------------------

describe('G0-32 against the probe route (needs createApiApp, the probe registrations and log capture)', () => {
  for (const c of cases) {
    it.todo(`${c.id}: ${c.description} -> ${c.expect.status} ${c.expect.code}, WWW-Authenticate set, handler not run, token not logged: wire to platform after merge`);
  }
  it.todo('G0-32(baseline): a valid platform token reaches the probe handler: wire to platform after merge');
});

describe('G0-31, G0-33, G0-34, G0-35, G0-48 (need the platform)', () => {
  it.todo('G0-31: a valid platform token (company A, user U1, role pm) -> contextOf(req) is company A, actor { kind: user, userId: U1, role: pm }, causation null: wire to platform after merge');
  it.todo('G0-33(a): a valid portal token on /api/v1/__probe -> 401 and the handler does not run: wire to platform after merge');
  it.todo('G0-33(b): a valid platform token on /portal/v1/__probe -> 401 and the handler does not run: wire to platform after merge');
  it.todo('G0-34: a valid portal token on /portal/v1/__probe -> actor { kind: portal_user, portalAccountId, clientId, role: client } with the token company: wire to platform after merge');
  for (const c of G035_CASES) {
    it.todo(`${c.id}: ${c.description} -> ${c.expect.status}${c.expect.code ? ` ${c.expect.code}` : ''}, not HTML: wire to platform after merge`);
  }
  it.todo('G0-48(a): GET /api/v1/__beta/x with a valid token -> no X-Alpha header (Alpha middleware never runs on Beta paths): wire to platform after merge');
  it.todo('G0-48(b): POST /api/v1/__alpha/login without a token reaches the public handler: wire to platform after merge');
  it.todo('G0-48(c): GET /api/v1/__alpha/login without a token -> 401 (only the declared method and path are public): wire to platform after merge');
  it.todo('G0-48(d): the public handler calls contextOf(req) -> 500 INTERNAL_ERROR, MissingRequestContextError in the log: wire to platform after merge');
  it.todo('G0-48(e): a handler reads the context after await setTimeout(0) outside run() -> the request still behaves, contextOf does not depend on AsyncLocalStorage: wire to platform after merge');
});
