/**
 * Configuration cases (G0-36, G0-51), from the specification.
 *
 * Source: docs/backend/phases/PHASE-0-infrastructure.md
 *   - 9.10, rows G0-36 (a)-(o) and G0-51 (a)-(e);
 *   - 4.6 (mode table, the rules for each variable, TLS fail-closed, the `.env`
 *     rules, the scrub list, the client env files check);
 *   - 4.3 (what a valid PORTAL_JWT_SECRET is), RP-02, RP-03, RB2-02 to RB2-04.
 *
 * A case is an `env` object (the loaders take one: "Tests choose a mode by
 * passing an `env` object to the loader", 4.6) and what the spec says must
 * happen. Expectations use the platform's error shape (PM note on bf35351):
 * `ConfigError.variables` lists the variable NAMES, and no message or log line
 * may contain a value. `forbidden` lists every marker and piece of key material
 * that is present in the case, so the leak check can fail.
 *
 * No platform function is called here.
 */
import { parseEnv } from 'node:util';
import { marker } from './ids.ts';
import { generateEcKeyPair, TEST_APP_ORIGIN, TEST_TWO_FACTOR_KEY, TEST_TWO_FACTOR_KEYS, type EcKeyPair } from './keys.ts';

export const BACKEND_VARIABLES = ['LEDGER_APP_DATABASE_URL', 'JWT_PRIVATE_KEY', 'JWT_PUBLIC_KEY', 'PORTAL_JWT_SECRET'] as const;

/** An unroutable host: nothing in these cases can connect. */
export const CONFIG_HOST = 'db.gate-unroutable.invalid';

export type Env = Record<string, string | undefined>;

/** What `ConfigError.variables` must be. */
export type VariablesExpectation =
  | { readonly exact: readonly string[] } // exactly these names
  | { readonly includes: readonly string[] } // at least these names
  | { readonly onlyFrom: readonly string[] }; // non-empty, every name drawn from this set

export type ConfigExpectation =
  | { readonly throws: VariablesExpectation }
  | { readonly succeeds: true; readonly ssl?: 'verified' | 'off' };

export interface ConfigCase {
  readonly id: string;
  readonly description: string;
  readonly spec: string;
  readonly loader: 'api' | 'worker';
  readonly env: Env;
  /** Files to create in a temporary app directory (relative path -> contents), passed as `appDir`. */
  readonly appDirFiles?: Readonly<Record<string, string>>;
  readonly expect: ConfigExpectation;
  /**
   * Markers and key material present in the case. For a refusal: none may appear in the error message, its
   * issues, or the captured FATAL line. For a success: none may appear anywhere in the returned configuration.
   */
  readonly forbidden: readonly string[];
}

// ---------------------------------------------------------------------------
// Material
// ---------------------------------------------------------------------------

/** The base64 lines of a PEM, without the BEGIN/END lines: the "key material" a message must never hold. */
export function pemBody(pem: string): string[] {
  return pem
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('-----'));
}

const PAIR_A: EcKeyPair = generateEcKeyPair();
const PAIR_B: EcKeyPair = generateEcKeyPair();

/** `MARK-<label>-<hex>-xxxx…`: a marker that is also a valid PORTAL_JWT_SECRET (base64url, 45 bytes decoded). */
const secretWithMarker = (label: string): { text: string; marker: string } => {
  const m = marker(label);
  return { text: `${m}-${'x'.repeat(40)}`, marker: m };
};

interface Material {
  readonly env: Env;
  readonly markers: readonly string[];
}

/**
 * Four valid backend variables, with `APP_ORIGIN` and `TWO_FACTOR_KEYS`, which a full-mode API also needs but which
 * do not choose the mode (Phase 0 §4.11.2, §4.11.8). Where the format allows, the value carries a marker: the URL password, and
 * the portal secret. (The two keys are real PEMs; their lines are the key material to look for.)
 */
function backend(label: string, nodeEnv = 'test', pair: EcKeyPair = PAIR_A): Material {
  const pw = marker(`${label}-pw`);
  const secret = secretWithMarker(`${label}-secret`);
  return {
    env: {
      NODE_ENV: nodeEnv,
      LEDGER_APP_DATABASE_URL: `postgresql://ledger_app:${pw}@${CONFIG_HOST}:5432/ledger_dev?sslmode=require`,
      JWT_PRIVATE_KEY: pair.privateKeyPem,
      JWT_PUBLIC_KEY: pair.publicKeyPem,
      PORTAL_JWT_SECRET: secret.text,
      APP_ORIGIN: TEST_APP_ORIGIN,
      TWO_FACTOR_KEYS: TEST_TWO_FACTOR_KEYS,
    },
    markers: [pw, secret.marker, ...pemBody(pair.privateKeyPem), ...pemBody(pair.publicKeyPem)],
  };
}

/** The markers and key material that actually occur in `env`, so a leak check on them cannot be vacuous. */
const presentIn = (env: Env, candidates: readonly string[]): string[] => {
  const text = Object.values(env).filter((v): v is string => typeof v === 'string').join('\n');
  return [...new Set(candidates.filter((c) => c !== '' && text.includes(c)))];
};

function made(
  c: Omit<ConfigCase, 'forbidden' | 'loader'> & { loader?: 'api' | 'worker'; extraForbidden?: readonly string[]; baseMarkers?: readonly string[] },
): ConfigCase {
  const { extraForbidden = [], baseMarkers = [], loader = 'api', ...rest } = c;
  // A refusal must not quote the two-factor key either. Not asked of a returned configuration, which holds the key.
  const twoFactor = 'throws' in c.expect ? [TEST_TWO_FACTOR_KEY.text] : [];
  return { ...rest, loader, forbidden: presentIn(c.env, [...baseMarkers, ...extraForbidden, ...twoFactor]) };
}

const without = (env: Env, ...names: string[]): Env => {
  const copy: Env = { ...env };
  for (const n of names) delete copy[n];
  return copy;
};

// ---------------------------------------------------------------------------
// G0-36 (a)-(i), (l), (m): refusals and the TLS rule
// ---------------------------------------------------------------------------

function g036a(): ConfigCase[] {
  // "Three of the four backend variables, each set to a marker" - one case per variable left out. The
  // spec says exactly the missing variable is named, so the three that are set must be valid values that
  // carry a marker (an invalid value would legitimately be named too).
  return BACKEND_VARIABLES.map((missing, i) => {
    const m = backend(`g036a${i}`);
    return made({
      id: `G0-36(a${i + 1})`,
      description: `three of the four backend variables set to marker values; ${missing} missing`,
      spec: '9.10; 4.6 mode table "some but not all"',
      env: without(m.env, missing),
      expect: { throws: { exact: [missing] } },
      baseMarkers: m.markers,
    });
  });
}

function g036b(): ConfigCase {
  const unrelated = marker('g036b-unrelated');
  return made({
    id: 'G0-36(b)',
    description: 'NODE_ENV=production and none of the four backend variables',
    spec: '9.10; 4.6 mode table',
    env: { NODE_ENV: 'production', UNRELATED_VARIABLE: unrelated, APP_ORIGIN: TEST_APP_ORIGIN, TWO_FACTOR_KEYS: TEST_TWO_FACTOR_KEYS },
    expect: { throws: { exact: [...BACKEND_VARIABLES] } },
    extraForbidden: [unrelated],
  });
}

function g036c(): ConfigCase {
  const m = backend('g036c');
  // Private key from pair A, public key from pair B: they do not match.
  return made({
    id: 'G0-36(c)',
    description: 'a mismatched key pair',
    spec: '9.10; 4.6 JWT_PUBLIC_KEY "match the private key"',
    // Loose: spec 4.6 does not say whether the private key, the public key or both are named.
    env: { ...m.env, JWT_PUBLIC_KEY: PAIR_B.publicKeyPem },
    expect: { throws: { onlyFrom: ['JWT_PRIVATE_KEY', 'JWT_PUBLIC_KEY'] } },
    baseMarkers: [...m.markers, ...pemBody(PAIR_B.publicKeyPem)],
  });
}

function g036d(): ConfigCase {
  const m = backend('g036d');
  const ten = Buffer.alloc(10, 7).toString('base64url');
  return made({
    id: 'G0-36(d)',
    description: 'a PORTAL_JWT_SECRET that decodes to 10 bytes',
    spec: '9.10; 4.3 "at least 32 bytes after decoding"',
    env: { ...m.env, PORTAL_JWT_SECRET: ten },
    expect: { throws: { exact: ['PORTAL_JWT_SECRET'] } },
    baseMarkers: [...m.markers, ten],
  });
}

/** (e) needs the committed `.env.example`, which the platform creates: build the case from its text. */
export function envExampleCase(exampleText: string): ConfigCase {
  const parsed = parseEnv(exampleText);
  const env: Env = { NODE_ENV: 'test', ...parsed };
  // Every value is a candidate leak, except tiny ones that could appear in any sentence.
  const values = Object.values(parsed).filter((v): v is string => typeof v === 'string' && v.length >= 8);
  return made({
    id: 'G0-36(e)',
    description: 'every value from the committed .env.example',
    spec: '9.10; 4.6 ".env.example ... every value deliberately fails validation"',
    env,
    expect: { throws: { includes: [...BACKEND_VARIABLES] } },
    extraForbidden: values,
  });
}

function g036f(): ConfigCase {
  const m = backend('g036f');
  return made({
    id: 'G0-36(f)',
    description: 'all four set, but LEDGER_APP_DATABASE_URL is the empty string',
    spec: '9.10; 4.6 "Empty means absent"',
    env: { ...m.env, LEDGER_APP_DATABASE_URL: '' },
    expect: { throws: { exact: ['LEDGER_APP_DATABASE_URL'] } },
    baseMarkers: m.markers,
  });
}

function g036g(): ConfigCase {
  const m = backend('g036g');
  return made({
    id: 'G0-36(g)',
    description: 'PORTAL_JWT_SECRET set to the text of JWT_PUBLIC_KEY (a pasted key is not a secret)',
    spec: '9.10; 4.6 PORTAL_JWT_SECRET "equals, or is contained in, JWT_PRIVATE_KEY or JWT_PUBLIC_KEY"',
    env: { ...m.env, PORTAL_JWT_SECRET: m.env.JWT_PUBLIC_KEY },
    expect: { throws: { exact: ['PORTAL_JWT_SECRET'] } },
    baseMarkers: m.markers,
  });
}

function g036h(): ConfigCase {
  const m = backend('g036h');
  const thirty = Buffer.alloc(30, 9).toString('base64'); // 40 characters
  return made({
    id: 'G0-36(h)',
    description: 'a 40-character PORTAL_JWT_SECRET that decodes to 30 bytes',
    spec: '9.10; 4.3 "measured after decoding"',
    env: { ...m.env, PORTAL_JWT_SECRET: thirty },
    expect: { throws: { exact: ['PORTAL_JWT_SECRET'] } },
    baseMarkers: [...m.markers, thirty],
  });
}

function g036i(): ConfigCase {
  const m = backend('g036i');
  const leaked = marker('g036i-vite');
  return made({
    id: 'G0-36(i)',
    description: 'an extra VITE_JWT_SECRET variable',
    spec: '9.10; 4.6 "No backend secret behind a VITE_ prefix"',
    env: { ...m.env, VITE_JWT_SECRET: leaked },
    expect: { throws: { exact: ['VITE_JWT_SECRET'] } },
    baseMarkers: m.markers,
    extraForbidden: [leaked],
  });
}

function g036k(): ConfigCase[] {
  return [
    ['G0-36(k1)', 'LEDGER_APP_DATABASE_URL', 'a client/.env.local defining a backend variable'],
    ['G0-36(k2)', 'VITE_PORTAL_SECRET', 'a client/.env.local defining a VITE_ name that looks like a secret'],
  ].map(([id, variable, description], i) => {
    const m = backend(`g036k${i}`);
    const value = marker(`g036k${i}-file`);
    return made({
      id,
      description,
      spec: '9.10; 4.6 "No backend secret in the frontend\'s own env files (R3-17)"',
      // Outside production, the loader reads variable NAMES only from the client env files.
      env: m.env,
      appDirFiles: { 'client/.env.local': `${variable}=${value}\n` },
      expect: { throws: { exact: [variable] } },
      baseMarkers: m.markers,
      extraForbidden: [value],
    });
  });
}

function g036l(): ConfigCase {
  const m = backend('g036l');
  const options = marker('g036l-options');
  return made({
    id: 'G0-36(l)',
    description: 'PGOPTIONS is set',
    spec: '9.10; 4.6 "PGOPTIONS ... the loader refuses to start"; RP-03',
    env: { ...m.env, PGOPTIONS: `-c search_path=${options}` },
    expect: { throws: { exact: ['PGOPTIONS'] } },
    baseMarkers: m.markers,
    extraForbidden: [options],
  });
}

function g036m(): ConfigCase[] {
  const pw = marker('g036m-pw');
  const tail = '5432/ledger_dev';
  const url = (host: string, query: string): string => `postgresql://ledger_app:${pw}@${host}:${tail}${query}`;
  const prod = backend('g036m', 'production');
  const mk = (id: string, description: string, host: string, query: string, expectation: ConfigExpectation): ConfigCase =>
    made({
      id,
      description,
      spec: '9.10; 4.6 "TLS fails closed in production (RB2-03)"',
      env: { ...prod.env, LEDGER_APP_DATABASE_URL: url(host, query) },
      expect: expectation,
      baseMarkers: prod.markers,
      extraForbidden: [pw],
    });
  return [
    mk('G0-36(m1)', 'production, remote host db.example.com, no sslmode', 'db.example.com', '', { throws: { exact: ['LEDGER_APP_DATABASE_URL'] } }),
    mk('G0-36(m2)', 'production, remote host db.example.com, sslmode=disable', 'db.example.com', '?sslmode=disable', { throws: { exact: ['LEDGER_APP_DATABASE_URL'] } }),
    mk('G0-36(m3)', 'production, remote host db.example.com, sslmode=verify-full', 'db.example.com', '?sslmode=verify-full', { succeeds: true, ssl: 'verified' }),
    mk('G0-36(m4)', 'production, host helium, no sslmode (internal allowlist)', 'helium', '', { succeeds: true, ssl: 'off' }),
  ];
}

function g036worker(): ConfigCase {
  const unrelated = marker('g036w-unrelated');
  return made({
    id: 'G0-36(worker)',
    description: 'loadWorkerConfig with no LEDGER_WORKER_DATABASE_URL',
    spec: '9.10; 4.6 "The worker never has a frontend-only mode"',
    loader: 'worker',
    env: { NODE_ENV: 'test', UNRELATED_VARIABLE: unrelated, APP_ORIGIN: TEST_APP_ORIGIN },
    expect: { throws: { exact: ['LEDGER_WORKER_DATABASE_URL'] } },
    extraForbidden: [unrelated],
  });
}

// ---------------------------------------------------------------------------
// G0-36(j): Replit's injected variables are never read (RP-02)
// ---------------------------------------------------------------------------

/** The owner (superuser) values of (j): every one carries a marker, and the port a number only these use. */
export const OWNER_PORT = '54999';

function g036j(): ConfigCase[] {
  const markers = {
    databaseUrl: marker('g036j-databaseurl'),
    host: marker('g036j-pghost'),
    user: marker('g036j-pguser'),
    password: marker('g036j-pgpassword'),
    database: marker('g036j-pgdatabase'),
    migration: marker('g036j-migration'),
    migrationTest: marker('g036j-migrationtest'),
  };
  const owner: Env = {
    DATABASE_URL: `postgresql://postgres:${markers.databaseUrl}@${CONFIG_HOST}:5432/heliumdb`,
    PGHOST: `${markers.host}.invalid`,
    PGPORT: OWNER_PORT,
    PGUSER: `postgres-${markers.user}`,
    PGPASSWORD: markers.password,
    PGDATABASE: `heliumdb-${markers.database}`,
    LEDGER_MIGRATION_DATABASE_URL: `postgresql://postgres:${markers.migration}@${CONFIG_HOST}:5432/ledger_dev`,
    LEDGER_MIGRATION_DATABASE_URL_TEST: `postgresql://postgres:${markers.migrationTest}@${CONFIG_HOST}:5432/ledger_test`,
  };
  const prod = backend('g036j', 'production');
  const workerPw = marker('g036j-workerpw');
  const forbidden = [...Object.values(markers), OWNER_PORT];
  return [
    made({
      id: 'G0-36(j-api)',
      description: 'production, all four set, plus the injected owner variables: loadApiConfig succeeds and returns none of them',
      spec: '9.10; 4.6 "Never read by any loader"; RP-02',
      env: { ...prod.env, ...owner },
      expect: { succeeds: true },
      extraForbidden: forbidden,
    }),
    made({
      id: 'G0-36(j-worker)',
      description: 'the same environment: loadWorkerConfig succeeds and returns none of the owner values',
      spec: '9.10; 4.6 "Never read by any loader"; RP-02',
      loader: 'worker',
      env: {
        NODE_ENV: 'production',
        LEDGER_WORKER_DATABASE_URL: `postgresql://ledger_worker:${workerPw}@${CONFIG_HOST}:5432/ledger_dev?sslmode=require`,
        APP_ORIGIN: TEST_APP_ORIGIN,
        ...owner,
      },
      expect: { succeeds: true },
      extraForbidden: forbidden,
    }),
  ];
}

// ---------------------------------------------------------------------------
// G0-36(n), (o): the .env on Replit, and scrubbing
// ---------------------------------------------------------------------------

export interface DotEnvCase {
  readonly id: 'G0-36(n)';
  /** A variable name unique to this run, so a leak into `process.env` is attributable. */
  readonly name: string;
  readonly value: string;
  readonly files: Readonly<Record<string, string>>;
  /** A synthetic Replit marker; any non-empty value counts (4.6: "REPL_ID or REPLIT_DEPLOYMENT is present"). */
  readonly replId: string;
}

export function dotEnvCase(): DotEnvCase {
  const name = `GATE_G036N_${marker('g036n').replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}`;
  const value = marker('g036n-value');
  return { id: 'G0-36(n)', name, value, files: { '.env': `${name}=${value}\n` }, replId: 'gate-synthetic-repl' };
}

/** The names (o) sets, prints, scrubs and prints again. 4.6 "Owner variables are removed": every name starting with PG. */
export const SCRUB_NAMES: readonly string[] = Object.freeze([
  'DATABASE_URL',
  'PGHOST',
  'PGPORT',
  'PGUSER',
  'PGPASSWORD',
  'PGDATABASE',
  'PGSSLMODE', // not in the (o) list; proves the prefix rule, not just the five named variables
  'PGAPPNAME',
  'LEDGER_MIGRATION_DATABASE_URL',
  'LEDGER_MIGRATION_DATABASE_URL_TEST',
]);

/**
 * What an entry point removes besides the owner variables: hardenEnvironment deletes the runtime credentials
 * (accepted beyond the spec, as a narrowing of accidental use). The API consumes the four backend variables; the
 * worker consumes its URL.
 */
export const HARDENED_API: readonly string[] = Object.freeze([...BACKEND_VARIABLES, 'RESEND_API_KEY']);
export const HARDENED_WORKER: readonly string[] = Object.freeze(['LEDGER_WORKER_DATABASE_URL', 'RESEND_API_KEY']);

/** Variables neither the scrub nor the hardening removes (4.6: "NODE_ENV is not touched"), so they must survive. */
export const SCRUB_KEPT_API: readonly string[] = Object.freeze(['NODE_ENV', 'LOG_LEVEL', 'PORT']);
export const SCRUB_KEPT_WORKER: readonly string[] = Object.freeze(['NODE_ENV', 'LOG_LEVEL', 'OUTBOX_BATCH_SIZE']);

// ---------------------------------------------------------------------------
// G0-51 (a), (b): incomplete URLs, with the libpq variables set to the owner's credentials
// ---------------------------------------------------------------------------

export interface IncompleteUrlCase {
  readonly id: string;
  readonly description: string;
  /** The word the issue's `problem` must contain (user, password, host, database). */
  readonly missingPart: 'user' | 'password' | 'host' | 'database';
  readonly env: Env;
  readonly forbidden: readonly string[];
}

export function g051Incomplete(): IncompleteUrlCase[] {
  const pw = marker('g051-pw');
  const owner = marker('g051-ownerpw');
  const form: Array<[string, IncompleteUrlCase['missingPart'], string]> = [
    ['G0-51(a)', 'password', `postgresql://ledger_app@${CONFIG_HOST}:5432/ledger_dev`],
    ['G0-51(b1)', 'user', `postgresql://:${pw}@${CONFIG_HOST}:5432/ledger_dev`],
    ['G0-51(b2)', 'host', `postgresql://ledger_app:${pw}@:5432/ledger_dev`],
    ['G0-51(b3)', 'database', `postgresql://ledger_app:${pw}@${CONFIG_HOST}:5432/`],
  ];
  return form.map(([id, missingPart, url]) => {
    const base = backend(id.replace(/\W/g, ''));
    const env: Env = {
      ...base.env,
      LEDGER_APP_DATABASE_URL: url,
      PGHOST: CONFIG_HOST,
      PGPORT: '5432',
      PGUSER: 'postgres',
      PGPASSWORD: owner,
      PGDATABASE: 'ledger_dev',
    };
    return {
      id,
      description: `LEDGER_APP_DATABASE_URL with no ${missingPart}, while PG* hold the owner credentials`,
      missingPart,
      env,
      forbidden: presentIn(env, [pw, owner, ...base.markers]),
    };
  });
}

// ---------------------------------------------------------------------------
// The G0-36 list
// ---------------------------------------------------------------------------

/** Every G0-36 case that needs no file from the platform (so (e) is built separately by `envExampleCase`). */
export function g036Cases(): ConfigCase[] {
  return [
    ...g036a(),
    g036b(),
    g036c(),
    g036d(),
    g036f(),
    g036g(),
    g036h(),
    g036i(),
    ...g036j(),
    ...g036k(),
    g036l(),
    ...g036m(),
    g036worker(),
  ];
}
