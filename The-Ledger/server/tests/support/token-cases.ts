/**
 * Token attack cases, written from the specification (no platform call).
 *
 * - G0-32 (spec section 9.9, rows (a)-(t); verification rules in section 4.3 and R2-14)
 * - G0-33 (section 9.9): token types cannot be swapped
 * - G0-35 (section 9.9): unmatched API paths never reach the frontend
 *
 * Each case says what to send and what the spec says must come back. A gate
 * test sends the case to the probe route over Supertest and asserts the
 * response, that the probe handler never ran, and that no log line holds the
 * token. The tokens are built by `keys.ts` (node:crypto, not the platform
 * signer), so every malformed shape in G0-32 can be minted.
 *
 * Every case is built from an explicit `now`, so a test can decode the token
 * and prove it differs from the valid baseline in exactly the intended claim.
 */
import {
  bearer,
  encodeJwt,
  generateEcKeyPair,
  platformClaims,
  platformToken,
  portalToken,
  tamperSignature,
  type ClaimOverrides,
  type GateKeys,
  type PlatformRole,
} from './keys.ts';
import type { GateIds } from './ids.ts';

/**
 * The probe routes that the test engineer registers (section 9.1: probe routes in
 * namespace `/__probe`). The spec fixes only `/__probe/echo` and `/__probe/items/:id`
 * by name (G0-27); the context route below is the one G0-31 and G0-32 use.
 */
export const PROBE_PATHS = Object.freeze({
  apiContext: '/api/v1/__probe/context',
  portalContext: '/portal/v1/__probe/context',
  apiEcho: '/api/v1/__probe/echo',
  apiItem: (id: string): string => `/api/v1/__probe/items/${id}`,
});

export type ErrorCode = 'UNAUTHENTICATED' | 'TOKEN_EXPIRED';

export interface TokenCase {
  /** Spec row, e.g. `G0-32(c)`. Cases with sub-variants use `G0-32(r1)`. */
  readonly id: string;
  readonly description: string;
  readonly method: 'GET';
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string>>;
  /** The token presented, if any, for log-leak checks. */
  readonly token?: string;
  readonly expect: { readonly status: number; readonly code?: string; readonly wwwAuthenticate?: boolean };
}

export interface CaseContext {
  readonly ids: GateIds;
  readonly keys: GateKeys;
  /** Seconds since the epoch used as "now" for every claim. */
  readonly now: number;
}

const FIFTEEN_MINUTES = 15 * 60;

/** Deterministic per context, so two tokens built from one context differ only where a case says. */
const caseEmail = (ctx: CaseContext): string => `u1.${ctx.ids.userU1.slice(0, 8)}@gate.example.invalid`;

function who(ctx: CaseContext, role: PlatformRole = 'pm') {
  return { userId: ctx.ids.userU1, companyId: ctx.ids.companyA, role, email: caseEmail(ctx) };
}

function portalWho(ctx: CaseContext) {
  return { portalAccountId: ctx.ids.portalAccount, companyId: ctx.ids.companyA, clientId: ctx.ids.clientId };
}

/** A valid platform token for the given context. */
export function validPlatformToken(ctx: CaseContext, o: ClaimOverrides = {}): string {
  return platformToken(who(ctx), { iat: ctx.now, ...o });
}

/** A valid portal token for the given context. */
export function validPortalToken(ctx: CaseContext, o: ClaimOverrides = {}): string {
  return portalToken(portalWho(ctx), { iat: ctx.now, ...o });
}

function authorised(
  id: string,
  description: string,
  authorization: string | undefined,
  expect: TokenCase['expect'],
  token?: string,
  extra: { query?: Record<string, string> } = {},
): TokenCase {
  return {
    id,
    description,
    method: 'GET',
    path: PROBE_PATHS.apiContext,
    headers: authorization === undefined ? {} : { Authorization: authorization },
    query: extra.query ?? {},
    token,
    expect,
  };
}

const rejected = (code: ErrorCode = 'UNAUTHENTICATED'): TokenCase['expect'] => ({ status: 401, code, wwwAuthenticate: true });

/**
 * The accepted baseline: a valid platform token must pass. Without it, a probe
 * route that rejected everything would "pass" every attack case below.
 */
export function g032Baseline(ctx: CaseContext): TokenCase {
  const token = validPlatformToken(ctx);
  return authorised('G0-32(baseline)', 'a valid platform token is accepted', bearer(token), { status: 200 }, token);
}

/** G0-32 rows (a)-(t). Every case is refused with 401; (c) is TOKEN_EXPIRED, all others UNAUTHENTICATED. */
export function g032Cases(ctx: CaseContext): TokenCase[] {
  const { now, keys } = ctx;
  const valid = validPlatformToken(ctx);
  const withClaims = (o: ClaimOverrides): string => validPlatformToken(ctx, o);
  const otherKeys = generateEcKeyPair();
  const two = withClaims({ iat: now - 1, exp: now - 1 + FIFTEEN_MINUTES });
  const tokenCase = (id: string, description: string, token: string, code: ErrorCode = 'UNAUTHENTICATED'): TokenCase =>
    authorised(id, description, bearer(token), rejected(code), token);

  const cases: TokenCase[] = [
    authorised('G0-32(a)', 'no Authorization header', undefined, rejected()),
    authorised('G0-32(b)', 'Basic scheme', `Basic ${Buffer.from('gate-user:gate-pass').toString('base64')}`, rejected()),
    // Expired by one minute, issued 14 minutes ago: inside the 15-minute age limit and a valid 13-minute
    // lifetime, so expiry is the only defect.
    tokenCase('G0-32(c)', 'expired token', withClaims({ iat: now - 14 * 60, exp: now - 60 }), 'TOKEN_EXPIRED'),
    tokenCase('G0-32(d)', 'valid token with one signature byte changed', tamperSignature(valid)),
    tokenCase(
      'G0-32(e)',
      'alg none, empty signature',
      encodeJwt(platformClaims(who(ctx), { iat: now }), { alg: 'none' }),
    ),
    tokenCase(
      'G0-32(f)',
      'algorithm confusion: HS256 signed with PORTAL_JWT_SECRET, carrying platform claims',
      encodeJwt(platformClaims(who(ctx), { iat: now }), { alg: 'HS256', secret: keys.portalSecretBytes }),
    ),
    tokenCase(
      'G0-32(g)',
      'ES256 token signed by a different key pair',
      encodeJwt(platformClaims(who(ctx), { iat: now }), { alg: 'ES256', privateKeyPem: otherKeys.privateKeyPem }),
    ),
    tokenCase('G0-32(h)', 'wrong aud', withClaims({ set: { aud: 'ledger-portal' } })),
    tokenCase('G0-32(i)', 'wrong iss', withClaims({ set: { iss: 'someone-else' } })),
    tokenCase('G0-32(j)', 'no company_id', withClaims({ omit: ['company_id'] })),
    tokenCase('G0-32(k)', 'company_id is not a UUID', withClaims({ set: { company_id: 'not-a-uuid' } })),
    tokenCase('G0-32(l)', "role 'client' in a platform token", withClaims({ set: { role: 'client' } })),
    authorised('G0-32(m)', 'valid token in the query string only', undefined, rejected(), valid, {
      query: { access_token: valid, token: valid },
    }),
    tokenCase('G0-32(n)', 'no exp', withClaims({ omit: ['exp'] })),
    tokenCase('G0-32(o)', 'exp 24 hours after iat', withClaims({ exp: now + 24 * 60 * 60 })),
    // iat 10 minutes ahead; exp keeps the valid 15-minute lifetime, so only the future iat is wrong.
    tokenCase('G0-32(p)', 'iat 10 minutes in the future', withClaims({ iat: now + 10 * 60, exp: now + 10 * 60 + FIFTEEN_MINUTES })),
    // Non-integer iat in the past; exp is an integer and the lifetime stays under 15 minutes.
    tokenCase('G0-32(q)', 'non-integer iat', withClaims({ exp: now + 800, set: { iat: now - 30.5 } })),
    authorised('G0-32(r1)', "scheme 'bearer' (lower case)", `bearer ${valid}`, rejected(), valid),
    authorised('G0-32(r2)', "scheme 'BEARER' (upper case)", `BEARER ${valid}`, rejected(), valid),
    authorised('G0-32(r3)', "'Bearer' followed by two spaces", `Bearer  ${valid}`, rejected(), valid),
    authorised('G0-32(s)', 'Authorization header of 5 000 characters', `Bearer ${'a'.repeat(5000 - 'Bearer '.length)}`, rejected()),
    authorised('G0-32(t)', 'two tokens separated by a comma', `Bearer ${valid}, Bearer ${two}`, rejected(), valid),
  ];
  return cases;
}

/** G0-33: a portal token on the platform surface and a platform token on the portal surface. Both are 401. */
export function g033Cases(ctx: CaseContext): TokenCase[] {
  const portal = validPortalToken(ctx);
  const platform = validPlatformToken(ctx);
  return [
    {
      id: 'G0-33(a)',
      description: 'a valid portal token on /api/v1/__probe',
      method: 'GET',
      path: PROBE_PATHS.apiContext,
      headers: { Authorization: bearer(portal) },
      query: {},
      token: portal,
      expect: { status: 401, wwwAuthenticate: true },
    },
    {
      id: 'G0-33(b)',
      description: 'a valid platform token on /portal/v1/__probe',
      method: 'GET',
      path: PROBE_PATHS.portalContext,
      headers: { Authorization: bearer(platform) },
      query: {},
      token: platform,
      expect: { status: 401, wwwAuthenticate: true },
    },
  ];
}

export interface RoutingCase {
  readonly id: string;
  readonly description: string;
  readonly path: string;
  /** Which valid token to send, if any. */
  readonly token: 'platform' | 'portal' | 'none';
  readonly expect: { readonly status: number; readonly code?: string; readonly html: false };
}

/** G0-35, in the spec's order: none of them returns HTML. */
export const G035_CASES: readonly RoutingCase[] = Object.freeze([
  { id: 'G0-35(a)', description: 'GET /api/v1/nothing with a valid platform token', path: '/api/v1/nothing', token: 'platform', expect: { status: 404, code: 'NOT_FOUND', html: false } },
  { id: 'G0-35(b)', description: 'GET /api/v1/nothing without a token', path: '/api/v1/nothing', token: 'none', expect: { status: 401, html: false } },
  { id: 'G0-35(c)', description: 'GET /api/foo', path: '/api/foo', token: 'none', expect: { status: 404, html: false } },
  { id: 'G0-35(d)', description: 'GET /portal/v1/nothing with a valid portal token', path: '/portal/v1/nothing', token: 'portal', expect: { status: 404, html: false } },
]);
