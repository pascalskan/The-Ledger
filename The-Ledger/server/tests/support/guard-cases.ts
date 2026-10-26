/**
 * Test-database guard cases (G0-39), from the specification.
 *
 * Source: docs/backend/phases/PHASE-0-infrastructure.md
 *   - 9.10, row G0-39 (cases (a)-(l), (o), (p) and the valid set);
 *   - 4.6 "Test-database guard" (the rules the cases exercise, and the rule that
 *     the injected PGDATABASE is compared too);
 *   - 9.12 (what each case catches).
 *
 * A case is the set of environment variables the guard reads, by their spec
 * names (4.6 table). The guard's own function signature is not fixed by the
 * spec text, so a case does not guess it: the gate test converts a case's
 * `env` to the call once the platform exists.
 *
 * Every URL points at an unroutable `.invalid` host, so nothing can connect
 * even if a guard let one through, and every refused case carries PLACEHOLDER
 * PASSWORDS. The test greps the thrown message for each of them
 * (`leakedSecrets`), so "no password in the message" can fail. The placeholders
 * are unique per run; they are never real credentials.
 */
import { randomBytes } from 'node:crypto';

export type GuardEnv = Readonly<Record<string, string | undefined>>;

export interface GuardCase {
  readonly id: string;
  readonly description: string;
  readonly spec: string;
  readonly env: GuardEnv;
  readonly expect: 'refuse' | 'accept';
  /** For a refusal: the acceptable `TestDatabaseGuardError.rule` values (any one of them), and the acceptable `.variable` values. */
  readonly rules: readonly string[];
  readonly variables: readonly string[];
  /** Every placeholder secret present in `env` (URL passwords, PGPASSWORD, DATABASE_URL). */
  readonly secrets: readonly string[];
}

export const UNROUTABLE_HOST = 'db.gate-unroutable.invalid';

/** A fresh placeholder password: obviously fake, unique, safe in a URL. */
const placeholder = (label: string): string => `PW-${label}-${randomBytes(6).toString('hex')}`;

interface UrlParts {
  user?: string;
  password?: string;
  host?: string;
  port?: number | null;
  /** Path including the leading slash, or '' for none. */
  path?: string;
  query?: string;
  scheme?: string;
}

/** Builds a URL string from parts without any validation, so deliberately broken URLs can be made. */
function url(p: UrlParts): string {
  const auth = p.user === undefined && p.password === undefined ? '' : `${p.user ?? ''}${p.password !== undefined ? `:${p.password}` : ''}@`;
  const port = p.port === null ? '' : `:${p.port ?? 5432}`;
  return `${p.scheme ?? 'postgresql'}://${auth}${p.host ?? UNROUTABLE_HOST}${port}${p.path ?? ''}${p.query ?? ''}`;
}

interface Set3 {
  app: UrlParts;
  worker: UrlParts;
  owner: UrlParts;
}

const ROLE_USERS = { app: 'ledger_app', worker: 'ledger_worker', owner: 'postgres' } as const;

/** Three complete, valid test URLs on `database`, each with its own placeholder password. */
function validParts(label: string, database = 'ledger_test', query = '?sslmode=require'): { parts: Set3 } {
  const mk = (role: keyof typeof ROLE_USERS): UrlParts => ({
    user: ROLE_USERS[role],
    password: placeholder(`${label}-${role}`),
    path: `/${database}`,
    query,
  });
  const parts: Set3 = { app: mk('app'), worker: mk('worker'), owner: mk('owner') };
  return { parts };
}

const envOf = (s: Set3, extra: Record<string, string | undefined> = {}): GuardEnv => ({
  LEDGER_APP_DATABASE_URL_TEST: url(s.app),
  LEDGER_WORKER_DATABASE_URL_TEST: url(s.worker),
  LEDGER_MIGRATION_DATABASE_URL_TEST: url(s.owner),
  ...extra,
});

/** Every placeholder password found in the environment values: the secrets a message must not contain. */
const PLACEHOLDER = /PW-[A-Za-z0-9-]+-[0-9a-f]{12}/g;
const secretsIn = (env: GuardEnv): string[] => [
  ...new Set(Object.values(env).flatMap((v) => (v ? (v.match(PLACEHOLDER) ?? []) : []))),
];

/** Variable names, as in the 4.6 table. */
const V = {
  app: 'LEDGER_APP_DATABASE_URL_TEST',
  worker: 'LEDGER_WORKER_DATABASE_URL_TEST',
  owner: 'LEDGER_MIGRATION_DATABASE_URL_TEST',
} as const;
const ALL_TEST_URLS = [V.app, V.worker, V.owner] as const;

/** What a refusal must say: the `.rule` is one of `rules`, the `.variable` one of `variables`. */
interface Want {
  readonly rules: readonly string[];
  readonly variables: readonly string[];
}
const want = (rules: string[], variables: readonly string[]): Want => ({ rules, variables });

/** A refused case built from the valid set with one change. `mutate` edits the parts and may add env variables. */
function refused(
  id: string,
  description: string,
  spec: string,
  expected: Want,
  mutate: (s: Set3, extra: Record<string, string | undefined>) => void,
): GuardCase {
  const { parts } = validParts(id.replace(/\W+/g, ''));
  const extra: Record<string, string | undefined> = {};
  mutate(parts, extra);
  const env = envOf(parts, extra);
  return { id, description, spec, env, expect: 'refuse', rules: expected.rules, variables: expected.variables, secrets: secretsIn(env) };
}

function accepted(id: string, description: string, spec: string, query: string, extra: Record<string, string | undefined> = {}): GuardCase {
  const { parts } = validParts(id.replace(/\W+/g, ''), 'ledger_test', query);
  const env = envOf(parts, extra);
  return { id, description, spec, env, expect: 'accept', rules: [], variables: [], secrets: secretsIn(env) };
}

const setDb = (s: Set3, key: keyof Set3, database: string): void => {
  s[key] = { ...s[key], path: `/${database}` };
};
const setQuery = (s: Set3, query: string): void => {
  s.app = { ...s.app, query };
};
const setAllDb = (s: Set3, database: string): void => {
  for (const k of ['app', 'worker', 'owner'] as const) setDb(s, k, database);
};

/**
 * The Replit-shaped libpq variables for (o): the injected owner credentials. PGDATABASE names the
 * development database (heliumdb), so the only defect in the case is the incomplete test URL.
 */
const injectedOwner = (extra: Record<string, string | undefined>, label: string): void => {
  extra.PGUSER = 'postgres';
  extra.PGPASSWORD = placeholder(label);
  extra.PGHOST = UNROUTABLE_HOST;
  extra.PGDATABASE = 'heliumdb';
};

/**
 * Cases the guard must refuse, then the ones it must accept.
 *
 * `rules` and `variables` use the names in the platform's guard interface (PM note on bf35351):
 * `TestDatabaseGuardError.rule` is one of missing, invalid-url, incomplete, database-name,
 * differing-databases, matches-non-test-database, heliumdb; `.variable` names the offending variable.
 * Where the specification does not say which of several variables is reported first, or which of two
 * rules applies to an ambiguous shape, the case lists every acceptable value; the test requires one of them.
 */
export const GUARD_CASES: readonly GuardCase[] = Object.freeze([
  // Loose on `variable`: spec 9.10 does not fix the order in which the three test URLs are checked.
  refused('G0-39(a)', 'database ledger_dev', '9.10', want(['database-name'], ALL_TEST_URLS), (s) => setAllDb(s, 'ledger_dev')),
  // Loose on `variable`: spec 9.10 does not fix the order in which the three test URLs are checked.
  refused('G0-39(b)', 'database ledger_test_backup (suffix, not "_test")', '9.10', want(['database-name'], ALL_TEST_URLS), (s) => setAllDb(s, 'ledger_test_backup')),
  // Loose on `variable`: spec 9.10 does not fix the order in which the three test URLs are checked.
  refused('G0-39(c)', 'database ledger_TEST (case-sensitive)', '9.10; 4.6', want(['database-name'], ALL_TEST_URLS), (s) => setAllDb(s, 'ledger_TEST')),
  refused('G0-39(d1)', 'a test URL is missing (worker)', '9.10; 4.6 "missing or empty"', want(['missing'], [V.worker]), (_s, extra) => { extra[V.worker] = undefined; }),
  refused('G0-39(d2)', 'a test URL is empty (worker)', '9.10; 4.6 "missing or empty"', want(['missing'], [V.worker]), (_s, extra) => { extra[V.worker] = ''; }),
  refused('G0-39(d3)', 'a test URL with no database path at all (no slash after the port)', '4.6 "an empty database path"', want(['invalid-url', 'incomplete'], [V.worker]), (s) => { s.worker = { ...s.worker, path: '' }; }),
  // Loose on `variable`: spec 9.10 does not say which of the differing URLs is the one reported.
  refused('G0-39(e)', 'the three URLs name different databases (all end in _test)', '9.10; 4.6', want(['differing-databases'], ALL_TEST_URLS), (s) => setDb(s, 'worker', 'other_test')),
  // Loose on `variable`: spec 4.6 does not say whether the runtime URL or the test URL is named.
  refused('G0-39(f1)', 'test database equals the database in LEDGER_APP_DATABASE_URL', '9.10; 4.6', want(['matches-non-test-database'], ['LEDGER_APP_DATABASE_URL', V.app]), (_s, extra) => {
    extra.LEDGER_APP_DATABASE_URL = url({ user: 'ledger_app', password: placeholder('f1-runtime'), path: '/ledger_test' });
  }),
  // Loose on `variable`: spec 4.6 does not say whether the runtime URL or the test URL is named.
  refused('G0-39(f2)', 'test database equals the database in LEDGER_WORKER_DATABASE_URL', '4.6', want(['matches-non-test-database'], ['LEDGER_WORKER_DATABASE_URL', V.worker]), (_s, extra) => {
    extra.LEDGER_WORKER_DATABASE_URL = url({ user: 'ledger_worker', password: placeholder('f2-runtime'), path: '/ledger_test' });
  }),
  // Loose on `variable`: spec 4.6 does not say whether the runtime URL or the test URL is named.
  refused('G0-39(f3)', 'test database equals the database in LEDGER_MIGRATION_DATABASE_URL', '4.6', want(['matches-non-test-database'], ['LEDGER_MIGRATION_DATABASE_URL', V.owner]), (_s, extra) => {
    extra.LEDGER_MIGRATION_DATABASE_URL = url({ user: 'postgres', password: placeholder('f3-runtime'), path: '/ledger_test' });
  }),
  refused('G0-39(g)', '/ledger_test?host=other (query overrides the host)', '9.10; 4.6 query allowlist', want(['invalid-url'], [V.app]), (s) => setQuery(s, '?host=other')),
  refused('G0-39(h)', '/ledger_test?user=postgres (query overrides the user)', '9.10; 4.6 query allowlist', want(['invalid-url'], [V.app]), (s) => setQuery(s, '?user=postgres')),
  refused('G0-39(i)', 'a socket URL', '9.10; 4.6', want(['invalid-url'], [V.app]), (s) => {
    s.app = { ...s.app, host: '%2Fvar%2Frun%2Fpostgresql', port: null, query: '' };
  }),
  // Loose on `rule`: spec 4.6 lists an empty database path with the URL-shape rules and a missing database
  // under "incomplete" too, so spec 9.10 does not fix which rule reports it.
  refused('G0-39(j)', 'an empty database path', '9.10; 4.6', want(['invalid-url', 'incomplete'], [V.app]), (s) => { s.app = { ...s.app, path: '/' }; }),
  refused('G0-39(k)', 'a mysql:// URL', '9.10; 4.6 "only postgres: and postgresql:"', want(['invalid-url'], [V.app]), (s) => { s.app = { ...s.app, scheme: 'mysql', port: 3306 }; }),
  refused('G0-39(l)', '/ledger_test?options=-c%20search_path%3Dx (session settings in the query)', '9.10; 4.6 query allowlist', want(['invalid-url'], [V.app]), (s) => setQuery(s, '?options=-c%20search_path%3Dx')),
  // (o): no password / no user, while the libpq variables hold the owner credentials (RP-03). The owner
  // placeholder password is in PGPASSWORD, and must not appear in the message either.
  refused('G0-39(o1)', 'a test URL with no password, while PGUSER and PGPASSWORD hold the owner credentials', '9.10; RP-03', want(['incomplete'], [V.app]), (s, extra) => {
    s.app = { ...s.app, password: undefined };
    injectedOwner(extra, 'o1-pg');
  }),
  refused('G0-39(o2)', 'a test URL with no user, while PGUSER and PGPASSWORD hold the owner credentials', '9.10; RP-03', want(['incomplete'], [V.app]), (s, extra) => {
    s.app = { ...s.app, user: undefined };
    injectedOwner(extra, 'o2-pg');
  }),
  // (p) is loose on `rule`: spec 4.6 words it "the database named by the injected DATABASE_URL or PGDATABASE
  // (heliumdb)" and does not fix whether that is the heliumdb or the matches-non-test-database rule.
  refused('G0-39(p1)', 'DATABASE_URL names ledger_test (as if the Replit development database were the test database)', '9.10; 4.6; RP-01', want(['heliumdb', 'matches-non-test-database'], ['DATABASE_URL']), (_s, extra) => {
    extra.DATABASE_URL = url({ user: 'postgres', password: placeholder('p1-injected'), path: '/ledger_test' });
  }),
  refused('G0-39(p2)', 'PGDATABASE is ledger_test', '4.6 "DATABASE_URL or PGDATABASE"; RP-01', want(['heliumdb', 'matches-non-test-database'], ['PGDATABASE']), (_s, extra) => { extra.PGDATABASE = 'ledger_test'; }),
  // Accepted: the valid set of 9.10, and the Replit shape (runtime and injected variables name other databases).
  accepted('G0-39(valid-1)', 'ledger_test in all three URLs, complete, with ?sslmode=require', '9.10', '?sslmode=require'),
  accepted('G0-39(valid-2)', 'the same without any query', '4.6', ''),
  accepted('G0-39(valid-3)', 'every allowlisted query parameter', '4.6 query allowlist', '?sslmode=require&sslrootcert=%2Ftmp%2Fgate-root.pem&channel_binding=prefer&application_name=gate'),
  accepted('G0-39(valid-4)', 'Replit shape: runtime URLs name ledger_dev, injected DATABASE_URL and PGDATABASE name heliumdb', '2.5; 4.6', '?sslmode=require', {
    LEDGER_APP_DATABASE_URL: url({ user: 'ledger_app', password: placeholder('v4-app'), path: '/ledger_dev' }),
    LEDGER_WORKER_DATABASE_URL: url({ user: 'ledger_worker', password: placeholder('v4-worker'), path: '/ledger_dev' }),
    DATABASE_URL: url({ user: 'postgres', password: placeholder('v4-injected'), host: 'helium', path: '/heliumdb' }),
    PGDATABASE: 'heliumdb',
  }),
]);

/** The named fields of `assertTestDatabase` (PM note on platform commit bf35351). */
export interface GuardArgs {
  appTestUrl?: string;
  workerTestUrl?: string;
  migrationTestUrl?: string;
  appUrl?: string;
  workerUrl?: string;
  migrationUrl?: string;
  replitDatabaseUrl?: string;
  pgDatabase?: string;
}

/** Maps a case environment (spec variable names) to the guard named fields. A missing variable stays absent. */
export function guardArgs(env: GuardEnv): GuardArgs {
  const args: GuardArgs = {};
  const set = <K extends keyof GuardArgs>(key: K, name: string): void => {
    const v = env[name];
    if (v !== undefined) args[key] = v as GuardArgs[K];
  };
  set('appTestUrl', V.app);
  set('workerTestUrl', V.worker);
  set('migrationTestUrl', V.owner);
  set('appUrl', 'LEDGER_APP_DATABASE_URL');
  set('workerUrl', 'LEDGER_WORKER_DATABASE_URL');
  set('migrationUrl', 'LEDGER_MIGRATION_DATABASE_URL');
  set('replitDatabaseUrl', 'DATABASE_URL');
  set('pgDatabase', 'PGDATABASE');
  return args;
}

/** The secrets of `secrets` that occur in `message` (an empty array means the message is clean). */
export function leakedSecrets(message: string, secrets: readonly string[]): string[] {
  return secrets.filter((s) => message.includes(s));
}

/**
 * Cases whose behaviour needs a stub or a live owner client rather than just an environment: G0-39(m), (n)
 * and (q) (9.10). They are listed here so the gate file's todos and the later wiring share one source.
 */
export const G039_STUB_CASES = Object.freeze({
  m: { database: 'ledger_dev', description: 'rebuildTestDatabase with an owner client whose current_database() returns ledger_dev' },
  n: { database: 'ledger_dev', description: 'under Vitest, build a db/client.ts pool from a non-_test URL' },
  q: {
    mustDrop: ['audit', 'intelligence', 'drizzle', 'gate_test'],
    mustNotDrop: ['public', 'information_schema', 'pg_*'],
    systemSchemasOwnerOwns: ['pg_catalog', 'pg_toast', 'information_schema'],
  },
});

/** The catalogue query the rebuild uses (4.6, lifecycle step 2). Used for the G0-39(q) control only. */
export const REBUILD_SCHEMA_QUERY =
  "SELECT nspname FROM pg_namespace WHERE nspowner = current_user::regrole AND nspname <> 'public' AND nspname <> 'information_schema' AND nspname NOT LIKE 'pg\\_%'";
