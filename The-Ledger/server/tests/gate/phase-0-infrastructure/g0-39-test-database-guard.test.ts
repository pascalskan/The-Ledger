/**
 * G0-39 - Test-database isolation (D-12; R2-12, RP-01, RP-03, RP-04).
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md 9.10 (G0-39), 4.6 "Test-database guard", 9.12.
 *
 * What runs now:
 * - controls on the case data in `support/guard-cases.ts`: every refused case
 *   carries placeholder passwords that really occur in its URLs, so the later
 *   "no password in the message" check can fail; every URL is unroutable; each
 *   case has the one defect its row names;
 * - the G0-39(q) control that needs only the test database: the owner really
 *   owns `pg_catalog` (so excluding system schemas from the rebuild is needed),
 *   and the spec query excludes them while a naive "everything but public"
 *   query would not.
 *
 * What waits for the platform (`it.todo`): calling `assertTestDatabase` with
 * each case and asserting `TestDatabaseGuardError` (its `.rule` and `.variable`),
 * a message free of every placeholder password (`leakedSecrets`), and that no pg
 * client or pool was constructed (spy); (m), (n) and the implementation half of
 * (q). They need `server/platform/config` and `server/platform/testing`.
 */
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import {
  G039_STUB_CASES,
  GUARD_CASES,
  REBUILD_SCHEMA_QUERY,
  UNROUTABLE_HOST,
  guardArgs,
  leakedSecrets,
  type GuardCase,
} from '../../support/guard-cases.ts';
import { testUrls } from '../../support/test-env.ts';

const refusedCases = GUARD_CASES.filter((c) => c.expect === 'refuse');
const acceptedCases = GUARD_CASES.filter((c) => c.expect === 'accept');
const byId = (id: string): GuardCase => {
  const c = GUARD_CASES.find((x) => x.id === id);
  if (!c) throw new Error(`no case ${id}`);
  return c;
};

/** `scheme://user:password@host...` pieces without validating anything. */
function pieces(value: string): { scheme: string; user: string; password: string | undefined; host: string; database: string; query: string } {
  const m = /^([a-z]+):\/\/(?:([^:@/]*)(?::([^@]*))?@)?([^:/?]*)(?::\d+)?(\/[^?]*)?(\?.*)?$/.exec(value);
  if (!m) throw new Error('case URL does not parse');
  return { scheme: m[1], user: m[2] ?? '', password: m[3], host: m[4], database: (m[5] ?? '').replace(/^\//, ''), query: m[6] ?? '' };
}

const urlValues = (c: GuardCase): Array<[string, string]> =>
  Object.entries(c.env).filter((e): e is [string, string] => typeof e[1] === 'string' && /^[a-z]+:\/\//.test(e[1]));

describe('G0-39 guard case data - controls (section 9.10)', () => {
  it('G0-39(controls-1): the cases cover rows (a)-(l), (o), (p) and the valid set, each id once', () => {
    const ids = GUARD_CASES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const rows = new Set(ids.map((id) => /G0-39\((valid|[a-z])/.exec(id)![1]));
    expect([...rows].filter((r) => r !== 'valid').sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'o', 'p']);
    expect(rows.has('valid')).toBe(true);
    expect(refusedCases.length).toBeGreaterThanOrEqual(19);
    expect(acceptedCases.length).toBeGreaterThanOrEqual(4);
    // 9.10 valid set: ledger_test in all three URLs, complete, ?sslmode=require.
    const v = pieces(byId('G0-39(valid-1)').env.LEDGER_APP_DATABASE_URL_TEST!);
    expect(v).toMatchObject({ scheme: 'postgresql', database: 'ledger_test', query: '?sslmode=require' });
    expect(v.user).not.toBe('');
    expect(v.password).toBeTruthy();
  });

  it('G0-39(controls-2): every refused case carries placeholder passwords that really occur in its URLs and variables', () => {
    for (const c of refusedCases) {
      expect(c.secrets.length, `${c.id} has no placeholder password`).toBeGreaterThan(0);
      const haystack = Object.values(c.env).filter((v): v is string => typeof v === 'string').join('\n');
      for (const secret of c.secrets) {
        expect(secret, c.id).toMatch(/^PW-/);
        expect(haystack.includes(secret), `${c.id}: ${secret} does not occur in the case`).toBe(true);
      }
      // Every password written into a URL of the case is a listed secret (none is left out of the grep).
      for (const [name, value] of urlValues(c)) {
        const pw = pieces(value).password;
        if (pw !== undefined && pw !== '') expect(c.secrets, `${c.id}: ${name} password not listed`).toContain(pw);
      }
    }
    // (o): the owner password in PGPASSWORD is one of the secrets the message must not contain.
    for (const id of ['G0-39(o1)', 'G0-39(o2)']) {
      const c = byId(id);
      expect(c.secrets).toContain(c.env.PGPASSWORD);
    }
  });

  it('G0-39(controls-3): the leak check can fail - it finds a password, a whole URL, and passes a clean message', () => {
    const c = byId('G0-39(a)');
    const [first] = c.secrets;
    const url = c.env.LEDGER_APP_DATABASE_URL_TEST!;
    expect(leakedSecrets(`bad database in ${url}`, c.secrets)).toEqual([pieces(url).password]);
    expect(leakedSecrets(`password ${first} rejected`, c.secrets)).toEqual([first]);
    expect(leakedSecrets('LEDGER_APP_DATABASE_URL_TEST names a database that does not end in _test', c.secrets)).toEqual([]);
    expect(leakedSecrets('', c.secrets)).toEqual([]);
  });

  it('G0-39(controls-4): every URL is unroutable, so nothing can connect even if a guard accepted it', () => {
    for (const c of GUARD_CASES) {
      for (const [name, value] of urlValues(c)) {
        const { host } = pieces(value);
        const ok = host === UNROUTABLE_HOST || host.startsWith('%2F') || host === 'helium';
        expect(ok, `${c.id} ${name} host ${host}`).toBe(true);
      }
    }
  });

  it('G0-39(controls-5): each refused case has the one defect its row names', () => {
    const app = (id: string): ReturnType<typeof pieces> => pieces(byId(id).env.LEDGER_APP_DATABASE_URL_TEST!);
    const worker = (id: string): ReturnType<typeof pieces> => pieces(byId(id).env.LEDGER_WORKER_DATABASE_URL_TEST!);
    const owner = (id: string): ReturnType<typeof pieces> => pieces(byId(id).env.LEDGER_MIGRATION_DATABASE_URL_TEST!);
    // (a)-(c): all three URLs name the bad database.
    for (const [id, db] of [['G0-39(a)', 'ledger_dev'], ['G0-39(b)', 'ledger_test_backup'], ['G0-39(c)', 'ledger_TEST']] as const) {
      expect([app(id).database, worker(id).database, owner(id).database], id).toEqual([db, db, db]);
    }
    // (d): the worker URL is absent / empty; the others are valid.
    expect(byId('G0-39(d1)').env.LEDGER_WORKER_DATABASE_URL_TEST).toBeUndefined();
    expect('LEDGER_WORKER_DATABASE_URL_TEST' in byId('G0-39(d1)').env).toBe(true);
    expect(byId('G0-39(d2)').env.LEDGER_WORKER_DATABASE_URL_TEST).toBe('');
    // (e): differing databases, every one of which ends in _test (so only the difference is wrong).
    expect([app('G0-39(e)').database, worker('G0-39(e)').database, owner('G0-39(e)').database]).toEqual(['ledger_test', 'other_test', 'ledger_test']);
    // (f): the runtime URL names the test database.
    expect(pieces(byId('G0-39(f1)').env.LEDGER_APP_DATABASE_URL!).database).toBe('ledger_test');
    expect(pieces(byId('G0-39(f2)').env.LEDGER_WORKER_DATABASE_URL!).database).toBe('ledger_test');
    expect(pieces(byId('G0-39(f3)').env.LEDGER_MIGRATION_DATABASE_URL!).database).toBe('ledger_test');
    // (g), (h), (l): a query parameter outside the allowlist; (i) socket; (j) empty path; (k) mysql.
    expect(app('G0-39(g)').query).toBe('?host=other');
    expect(app('G0-39(h)').query).toBe('?user=postgres');
    expect(app('G0-39(l)').query).toBe('?options=-c%20search_path%3Dx');
    expect(app('G0-39(i)').host).toBe('%2Fvar%2Frun%2Fpostgresql');
    expect(app('G0-39(j)').database).toBe('');
    expect(app('G0-39(k)').scheme).toBe('mysql');
    // (o): incomplete test URL, while the libpq variables hold owner credentials.
    expect(app('G0-39(o1)').password).toBeUndefined();
    expect(app('G0-39(o1)').user).toBe('ledger_app');
    expect(app('G0-39(o2)').user).toBe('');
    expect(app('G0-39(o2)').password).toBeTruthy();
    for (const id of ['G0-39(o1)', 'G0-39(o2)']) {
      expect(byId(id).env).toMatchObject({ PGUSER: 'postgres', PGHOST: UNROUTABLE_HOST });
      expect(byId(id).env.PGPASSWORD).toBeTruthy();
      expect(byId(id).env.PGDATABASE).toBe('heliumdb'); // not the test database: the incomplete URL is the only defect
    }
    // (p): the injected variables name the test database.
    expect(pieces(byId('G0-39(p1)').env.DATABASE_URL!).database).toBe('ledger_test');
    expect(byId('G0-39(p2)').env.PGDATABASE).toBe('ledger_test');
    // Every refused case other than these keeps the other two URLs valid (database ledger_test, user and password present).
    for (const c of refusedCases) {
      if (/\((a|b|c|d1|d2|e)\)/.test(c.id)) continue;
      const w = pieces(c.env.LEDGER_WORKER_DATABASE_URL_TEST!);
      expect(w, c.id).toMatchObject({ scheme: 'postgresql', database: 'ledger_test' });
      expect(w.user && w.password, c.id).toBeTruthy();
    }
  });

  it('G0-39(controls-6): the accepted cases are complete postgresql URLs on ledger_test; the Replit shape names other databases elsewhere', () => {
    for (const c of acceptedCases) {
      for (const name of ['LEDGER_APP_DATABASE_URL_TEST', 'LEDGER_WORKER_DATABASE_URL_TEST', 'LEDGER_MIGRATION_DATABASE_URL_TEST']) {
        const u = pieces(c.env[name]!);
        expect(u, `${c.id} ${name}`).toMatchObject({ scheme: 'postgresql', database: 'ledger_test' });
        expect(u.user && u.password, `${c.id} ${name}`).toBeTruthy();
      }
    }
    const replit = byId('G0-39(valid-4)').env;
    expect(pieces(replit.LEDGER_APP_DATABASE_URL!).database).toBe('ledger_dev');
    expect(pieces(replit.DATABASE_URL!).database).toBe('heliumdb');
    expect(replit.PGDATABASE).toBe('heliumdb');
  });

  it('G0-39(controls-7): the case env maps onto the guard named fields; a missing variable stays absent', () => {
    const full = guardArgs(byId('G0-39(valid-4)').env);
    expect(Object.keys(full).sort()).toEqual(
      ['appTestUrl', 'appUrl', 'migrationTestUrl', 'pgDatabase', 'replitDatabaseUrl', 'workerTestUrl', 'workerUrl'].sort(),
    );
    const noWorker = guardArgs(byId('G0-39(d1)').env);
    expect('workerTestUrl' in noWorker).toBe(false);
    expect(guardArgs(byId('G0-39(d2)').env).workerTestUrl).toBe('');
  });
});

describe('G0-39(q) control - the owner owns the system schemas, so the rebuild must exclude them (RP-04, RC3-01)', () => {
  const connect = async (): Promise<pg.Client> => {
    const client = new pg.Client({ connectionString: testUrls().owner });
    await client.connect();
    return client;
  };

  it('G0-39(q-control): the owner owns pg_catalog, pg_toast and information_schema in the test database', async () => {
    const client = await connect();
    try {
      const owned = await client.query<{ nspname: string }>(`SELECT nspname FROM pg_namespace WHERE nspowner = current_user::regrole`);
      const names = owned.rows.map((r) => r.nspname);
      for (const system of G039_STUB_CASES.q.systemSchemasOwnerOwns) expect(names, system).toContain(system);
      // A rebuild that kept the v0.5 rule "everything but public" would try to drop the system catalogue.
      const naive = await client.query<{ nspname: string }>(
        `SELECT nspname FROM pg_namespace WHERE nspowner = current_user::regrole AND nspname <> 'public'`,
      );
      expect(naive.rows.map((r) => r.nspname)).toContain('pg_catalog');
    } finally {
      await client.end();
    }
  });

  it('G0-39(q-query): the spec catalogue query (4.6) returns no system schema and no public', async () => {
    const client = await connect();
    try {
      const result = await client.query<{ nspname: string }>(REBUILD_SCHEMA_QUERY);
      const names = result.rows.map((r) => r.nspname);
      expect(names).not.toContain('public');
      expect(names).not.toContain('information_schema');
      expect(names.filter((n) => n.startsWith('pg_'))).toEqual([]);
    } finally {
      await client.end();
    }
  });
});

// ---------------------------------------------------------------------------
// Waiting for the platform (server/platform/config and server/platform/testing).
// ---------------------------------------------------------------------------

describe('G0-39 against assertTestDatabase (needs server/platform/config)', () => {
  for (const c of refusedCases) {
    it.todo(
      `${c.id}: ${c.description} -> TestDatabaseGuardError, rule in [${c.rules.join(', ')}], variable in [${c.variables.join(', ')}], no placeholder password in the message, no pg client or pool constructed: wire to platform after merge`,
    );
  }
  for (const c of acceptedCases) {
    it.todo(`${c.id}: ${c.description} -> passes: wire to platform after merge`);
  }
});

describe('G0-39(m), (n), (q) against the platform (need server/platform/testing and db/client)', () => {
  it.todo('G0-39(m): rebuildTestDatabase with an owner client whose current_database() returns ledger_dev -> refused before any DROP (the statement log shows none): wire to platform after merge');
  it.todo('G0-39(n): under Vitest, building a db/client.ts pool from a non-_test URL is refused before connecting: wire to platform after merge');
  it.todo('G0-39(q): the list of schemas the rebuild would drop contains audit, intelligence, drizzle and gate_test and no public, information_schema or pg_* schema: wire to platform after merge');
});
