/**
 * Per-run key material and a token factory for the gate (spec §9.1:
 * "An ES256 key pair and portal secret generated per run, plus a token factory").
 *
 * Tokens are built here with `node:crypto`, not with the platform's
 * `signPlatformToken` / `signPortalToken`: the gate must be able to mint every
 * malformed shape in G0-32 (no `exp`, `alg: none`, a future `iat`, a 24-hour
 * lifetime, …) that a correct signer would refuse to produce, and it must not
 * depend on the implementation it is testing.
 *
 * Claim sets follow §4.3 exactly:
 *   platform: iss 'the-ledger', aud 'ledger-platform', sub, company_id, role, email, sid, iat, exp (15 min), ES256
 *   portal:   iss 'the-ledger', aud 'ledger-portal',   sub, company_id, client_id, role 'client', sid, iat, exp, HS256
 */
import { createHash, createHmac, generateKeyPairSync, randomBytes, sign as cryptoSign } from 'node:crypto';
import { GATE_PORTAL_SESSION_ID, GATE_SESSION_IDS } from './ids.ts';
import { forbidInLogs } from './log-capture.ts';

export const TOKEN_ISSUER = 'the-ledger';
export const PLATFORM_AUDIENCE = 'ledger-platform';
export const PORTAL_AUDIENCE = 'ledger-portal';
export const TOKEN_LIFETIME_SECONDS = 15 * 60;

export interface EcKeyPair {
  /** PKCS#8 PEM (`JWT_PRIVATE_KEY`). */
  readonly privateKeyPem: string;
  /** SPKI PEM (`JWT_PUBLIC_KEY`). */
  readonly publicKeyPem: string;
}

export interface GateKeys extends EcKeyPair {
  /** `PORTAL_JWT_SECRET`: base64url text of 32 random bytes (§4.3). */
  readonly portalSecret: string;
  /** The decoded portal secret — the actual HS256 key. */
  readonly portalSecretBytes: Buffer;
}

export function generateEcKeyPair(): EcKeyPair {
  const { privateKey, publicKey } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  return { privateKeyPem: privateKey, publicKeyPem: publicKey };
}

let runKeys: GateKeys | undefined;

/**
 * The key material, generated once per test process. Vitest runs each gate
 * file in its own worker (`fileParallelism: false`), so in practice this is
 * once per gate file. That is enough: the spec needs a key pair the platform
 * has never seen (§9.1), and a file builds its app and its tokens from this
 * same object (`keyEnv()` / `platformToken()`), so they always agree.
 */
export function gateKeys(): GateKeys {
  if (!runKeys) {
    const pair = generateEcKeyPair();
    const portalSecretBytes = randomBytes(32);
    runKeys = Object.freeze({
      ...pair,
      portalSecretBytes,
      portalSecret: portalSecretBytes.toString('base64url'),
    });
  }
  return runKeys;
}

/** `APP_ORIGIN` of every gate environment (Phase 0 §4.11.2). Made up; nothing is served there. */
export const TEST_APP_ORIGIN = 'https://app.gate.example.invalid';

/**
 * The two-factor key of the gate (Phase 0 §4.11.8: `<key id>:<key>`, 32 bytes). Made up, and not a secret: derived
 * from a fixed label, so it is the same in every gate file and a secret sealed by one can be opened by another.
 */
export const TEST_TWO_FACTOR_KEY = Object.freeze({
  id: 'gate1',
  text: createHash('sha256').update('ledger gate two-factor key: test value only').digest('base64url'),
});
export const TEST_TWO_FACTOR_KEYS = `${TEST_TWO_FACTOR_KEY.id}:${TEST_TWO_FACTOR_KEY.text}`;

/** Variables the API loader needs for keys (the database URL comes from test-env.ts). */
export function keyEnv(keys: GateKeys = gateKeys()): Record<string, string> {
  forbidInLogs(TEST_TWO_FACTOR_KEY.text);
  return {
    TWO_FACTOR_KEYS: TEST_TWO_FACTOR_KEYS,
    JWT_PRIVATE_KEY: keys.privateKeyPem,
    JWT_PUBLIC_KEY: keys.publicKeyPem,
    PORTAL_JWT_SECRET: keys.portalSecret,
  };
}

// ---------------------------------------------------------------------------
// Raw JWT encoding
// ---------------------------------------------------------------------------

export const b64url = (input: string | Buffer): string =>
  (typeof input === 'string' ? Buffer.from(input, 'utf8') : input).toString('base64url');

export type JwtSigner =
  | { alg: 'ES256'; privateKeyPem: string }
  | { alg: 'HS256'; secret: Buffer }
  | { alg: 'none' };

/** Encodes and signs a JWT exactly as given — no claim is added or checked. */
export function encodeJwt(
  payload: Record<string, unknown>,
  signer: JwtSigner,
  headerExtra: Record<string, unknown> = {},
): string {
  const header = { alg: signer.alg, typ: 'JWT', ...headerExtra };
  const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  let signature: Buffer;
  switch (signer.alg) {
    case 'ES256':
      // JWS ES256 uses the raw r||s (IEEE P1363) encoding, not DER.
      signature = cryptoSign('sha256', Buffer.from(signingInput), {
        key: signer.privateKeyPem,
        dsaEncoding: 'ieee-p1363',
      });
      break;
    case 'HS256':
      signature = createHmac('sha256', signer.secret).update(signingInput).digest();
      break;
    case 'none':
      signature = Buffer.alloc(0);
      break;
  }
  // G1-70: no token in a log line. The signed part also matches a tampered copy.
  forbidInLogs(signingInput);
  return `${signingInput}.${b64url(signature)}`;
}

/** Changes one byte of the signature, keeping the token well-formed base64url (G0-32(d)). */
export function tamperSignature(token: string): string {
  const [h, p, s] = token.split('.');
  const sig = Buffer.from(s, 'base64url');
  sig[0] ^= 0x01;
  return `${h}.${p}.${sig.toString('base64url')}`;
}

export const nowSeconds = (): number => Math.floor(Date.now() / 1000);

// ---------------------------------------------------------------------------
// Claim builders
// ---------------------------------------------------------------------------

export type PlatformRole = 'ceo' | 'pm' | 'worker';

export interface PlatformClaimsInput {
  userId: string;
  companyId: string;
  role: PlatformRole;
  email: string;
}

export interface PortalClaimsInput {
  portalAccountId: string;
  companyId: string;
  clientId: string;
}

export interface ClaimOverrides {
  /** Issued-at, in seconds. Default: now. */
  iat?: number;
  /** Expiry, in seconds. Default: iat + 15 minutes. */
  exp?: number;
  /** Claims to delete after building (e.g. `['exp']`, `['company_id']`). */
  omit?: readonly string[];
  /** Claims to set or replace after building (e.g. `{ role: 'client' }`, `{ iat: 1.5 }`). */
  set?: Record<string, unknown>;
}

function applyOverrides(base: Record<string, unknown>, o: ClaimOverrides): Record<string, unknown> {
  const claims: Record<string, unknown> = { ...base, ...(o.set ?? {}) };
  for (const key of o.omit ?? []) delete claims[key];
  return claims;
}

export function platformClaims(input: PlatformClaimsInput, o: ClaimOverrides = {}): Record<string, unknown> {
  const iat = o.iat ?? nowSeconds();
  return applyOverrides(
    {
      iss: TOKEN_ISSUER,
      aud: PLATFORM_AUDIENCE,
      sub: input.userId,
      company_id: input.companyId,
      role: input.role,
      email: input.email,
      sid: GATE_SESSION_IDS[input.role],
      iat,
      exp: o.exp ?? iat + TOKEN_LIFETIME_SECONDS,
    },
    o,
  );
}

export function portalClaims(input: PortalClaimsInput, o: ClaimOverrides = {}): Record<string, unknown> {
  const iat = o.iat ?? nowSeconds();
  return applyOverrides(
    {
      iss: TOKEN_ISSUER,
      aud: PORTAL_AUDIENCE,
      sub: input.portalAccountId,
      company_id: input.companyId,
      client_id: input.clientId,
      role: 'client',
      sid: GATE_PORTAL_SESSION_ID,
      iat,
      exp: o.exp ?? iat + TOKEN_LIFETIME_SECONDS,
    },
    o,
  );
}

/** A platform access token, ES256-signed with this run's key unless `signer` says otherwise. */
export function platformToken(
  input: PlatformClaimsInput,
  o: ClaimOverrides & { signer?: JwtSigner } = {},
): string {
  const keys = gateKeys();
  return encodeJwt(platformClaims(input, o), o.signer ?? { alg: 'ES256', privateKeyPem: keys.privateKeyPem });
}

/** A portal access token, HS256-signed with this run's portal secret unless `signer` says otherwise. */
export function portalToken(
  input: PortalClaimsInput,
  o: ClaimOverrides & { signer?: JwtSigner } = {},
): string {
  const keys = gateKeys();
  return encodeJwt(portalClaims(input, o), o.signer ?? { alg: 'HS256', secret: keys.portalSecretBytes });
}

export const bearer = (token: string): string => `Bearer ${token}`;
