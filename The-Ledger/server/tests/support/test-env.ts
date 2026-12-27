/**
 * The test-database URLs and the environment objects the gate passes to the
 * platform loaders (spec §4.6, §9.1).
 *
 * This is the only support file that reads `process.env` or `.env`. Gate tests pass
 * explicit `env` objects to `loadApiConfig` / `loadWorkerConfig` ("Tests choose
 * a mode by passing an `env` object to the loader", §4.6); only G0-36(o) and
 * G0-51 need the real process environment, and they set and restore it
 * themselves through `withProcessEnv`.
 *
 * URL values are secrets (they hold role passwords). Nothing here logs,
 * prints or puts one in an error message; `describeUrl` gives a password-free
 * label for assertion messages.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { keyEnv, TEST_APP_ORIGIN } from './keys.ts';

export const TEST_URL_VARIABLES = [
  'LEDGER_APP_DATABASE_URL_TEST',
  'LEDGER_WORKER_DATABASE_URL_TEST',
  'LEDGER_MIGRATION_DATABASE_URL_TEST',
] as const;

export type TestUrlVariable = (typeof TEST_URL_VARIABLES)[number];

export interface TestUrls {
  /** `ledger_app` on the test database. */
  readonly app: string;
  /** `ledger_worker` on the test database. */
  readonly worker: string;
  /** The owner (`postgres` superuser on both hosts) on the test database. */
  readonly owner: string;
}

let fileValues: Record<string, string | undefined> | undefined;

/**
 * On the laptop the worktree's git-ignored `.env` holds the mirror URLs; on
 * Replit they come from Secrets and there is no `.env` (RB2-04, RP-07). The
 * file is parsed, not loaded: nothing is written to `process.env`, so the rest
 * of the gate keeps full control of what the platform loaders see (G0-36,
 * G0-51 set the real environment themselves). Variables already present in
 * the environment win. Never read on Replit.
 */
function fileEnv(): Record<string, string | undefined> {
  if (fileValues) return fileValues;
  const onReplit = Boolean(process.env.REPL_ID || process.env.REPLIT_DEPLOYMENT);
  const file = resolve(process.cwd(), '.env');
  fileValues = !onReplit && existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
  return fileValues;
}

function readTestUrl(name: TestUrlVariable): string {
  const value = process.env[name]?.trim() || fileEnv()[name]?.trim();
  if (!value) throw new Error(`gate: ${name} is not set (see spec §9.1)`);
  return value;
}

export function testUrls(): TestUrls {
  return Object.freeze({
    app: readTestUrl('LEDGER_APP_DATABASE_URL_TEST'),
    worker: readTestUrl('LEDGER_WORKER_DATABASE_URL_TEST'),
    owner: readTestUrl('LEDGER_MIGRATION_DATABASE_URL_TEST'),
  });
}

/** `postgresql://<user>@<host>:<port>/<db>` — never the password. */
export function describeUrl(url: string): string {
  const u = new URL(url);
  return `${u.protocol}//${decodeURIComponent(u.username)}@${u.hostname}:${u.port || '5432'}${u.pathname}`;
}

export interface UrlParts {
  user: string;
  password: string;
  host: string;
  port: number;
  database: string;
  search: string;
}

export function urlParts(url: string): UrlParts {
  const u = new URL(url);
  return {
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    host: u.hostname,
    port: u.port ? Number(u.port) : 5432,
    database: decodeURIComponent(u.pathname.replace(/^\//, '')),
    search: u.search,
  };
}

/** Rebuilds a URL from parts, percent-encoding the credentials. */
export function buildUrl(p: Partial<UrlParts> & Pick<UrlParts, 'host' | 'database'>, protocol = 'postgresql:'): string {
  const auth =
    p.user !== undefined
      ? `${encodeURIComponent(p.user)}${p.password !== undefined ? `:${encodeURIComponent(p.password)}` : ''}@`
      : '';
  const port = p.port !== undefined ? `:${p.port}` : '';
  return `${protocol}//${auth}${p.host}${port}/${encodeURIComponent(p.database)}${p.search ?? ''}`;
}

/** The same URL with a different database name (G0-39). */
export function withDatabase(base: string, database: string): string {
  const p = urlParts(base);
  return buildUrl({ ...p, database });
}

/** Full-mode API variables for the test database (§4.6): `ledger_app` URL plus this run's keys. */
export function apiEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    NODE_ENV: 'test',
    LOG_LEVEL: 'debug',
    LEDGER_APP_DATABASE_URL: testUrls().app,
    APP_ORIGIN: TEST_APP_ORIGIN,
    ...keyEnv(),
    ...overrides,
  };
}

/** Frontend-only API variables (§4.6): development, none of the four backend variables. */
export function frontendOnlyEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return { NODE_ENV: 'development', LOG_LEVEL: 'debug', ...overrides };
}

/** Test-sized outbox settings (§4.5: "All are configurable, so tests run in milliseconds"). */
export interface OutboxSettings {
  OUTBOX_MAX_ATTEMPTS?: number;
  OUTBOX_BASE_BACKOFF_MS?: number;
  OUTBOX_POLL_INTERVAL_MS?: number;
  OUTBOX_BATCH_SIZE?: number;
  OUTBOX_STALE_LOCK_MS?: number;
}

export const DEFAULT_TEST_OUTBOX: Required<OutboxSettings> = {
  OUTBOX_MAX_ATTEMPTS: 5,
  OUTBOX_BASE_BACKOFF_MS: 20,
  OUTBOX_POLL_INTERVAL_MS: 10,
  OUTBOX_BATCH_SIZE: 10,
  OUTBOX_STALE_LOCK_MS: 300_000,
};

/** Worker variables for the test database (§4.6): `ledger_worker` URL plus outbox settings. */
export function workerEnv(
  outbox: OutboxSettings = {},
  overrides: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  const settings = { ...DEFAULT_TEST_OUTBOX, ...outbox };
  return {
    NODE_ENV: 'test',
    LOG_LEVEL: 'debug',
    LEDGER_WORKER_DATABASE_URL: testUrls().worker,
    APP_ORIGIN: TEST_APP_ORIGIN,
    ...Object.fromEntries(Object.entries(settings).map(([k, v]) => [k, String(v)])),
    ...overrides,
  };
}

/**
 * Runs `fn` with the given process-environment variables set (or deleted, for
 * `undefined`), restoring every touched variable afterwards, even on failure.
 * Used where the platform or the `pg` driver reads the real environment
 * (G0-51's libpq variables, G0-36(o)'s spawned processes).
 */
export async function withProcessEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const saved = new Map<string, string | undefined>();
  for (const [name, value] of Object.entries(vars)) {
    saved.set(name, process.env[name]);
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  try {
    return await fn();
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

/** A copy of the current process environment (for spawning child processes in G0-36(o)). */
export function processEnvSnapshot(): Record<string, string> {
  return Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
}

/** What the operating system and Node need in a child process's environment; nothing secret (spec 5.4's system names). */
export function systemEnv(): Record<string, string> {
  const names = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'TZ', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'LANG', 'LC_ALL'];
  return Object.fromEntries(names.flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]!]])));
}

/** G2-34 measures the machine and needs a build, so it runs only when asked for. */
export const loadCheckRequested = (): boolean => process.env.GATE_LOAD_CHECK === '1';
