/**
 * G0-36 and G0-51 - configuration: fail fast without leaking values, Replit's
 * injected variables, and no libpq fallback.
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md 9.10 (G0-36), 9.11 (G0-51), 4.6, 9.12.
 *
 * What runs now:
 * - controls on the case data in `support/config-cases.ts`: each refusal has the
 *   one defect its row names (and the baseline is genuinely valid), the markers
 *   and key material to look for really occur in the case, and the helpers the
 *   later tests rely on (temporary app dir, grandchild environment probe) work;
 * - the G0-51(e) control, which needs only `pg` and the test database: with the
 *   libpq variables set to the owner's credentials, a raw `new pg.Pool({
 *   connectionString })` built from a URL naming only host, port and database
 *   DOES connect as the owner (and so does the password-file variant). That is
 *   what proves the fallback the platform prevents is real here.
 *
 * What waits for the platform (`it.todo`): calling `loadApiConfig` /
 * `loadWorkerConfig` with each case and asserting "throws ConfigError whose
 * `.variables` are exactly [...]", a message, issues and FATAL line free of
 * every forbidden string, and for successes a deep scan of the returned object;
 * G0-36(e), (n), (o); G0-51(c), (d).
 */
import { createPublicKey } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import {
  BACKEND_VARIABLES,
  OWNER_PORT,
  SCRUB_KEPT,
  SCRUB_NAMES,
  dotEnvCase,
  envExampleCase,
  g036Cases,
  g051Incomplete,
  pemBody,
  type ConfigCase,
} from '../../support/config-cases.ts';
import { presenceInGrandchild, presenceInProcess } from '../../support/child-env.ts';
import { withTempAppDir } from '../../support/temp-app.ts';
import { testUrls, urlParts, withProcessEnv } from '../../support/test-env.ts';

const cases = g036Cases();
const byId = (id: string): ConfigCase => {
  const c = cases.find((x) => x.id === id);
  if (!c) throw new Error(`no case ${id}`);
  return c;
};
const refusals = cases.filter((c) => 'throws' in c.expect);
const successes = cases.filter((c) => 'succeeds' in c.expect);

const envText = (c: ConfigCase): string =>
  Object.values(c.env).filter((v): v is string => typeof v === 'string').join('\n');

const spkiOf = (pem: string): string => createPublicKey(pem).export({ type: 'spki', format: 'pem' }).toString().trim();
const derivedPublic = (privatePem: string): string => createPublicKey(privatePem).export({ type: 'spki', format: 'pem' }).toString().trim();

describe('G0-36 case data - controls (section 9.10, 4.6)', () => {
  it('G0-36(controls-1): the cases cover rows (a)-(d), (f)-(m) and the worker, with ids unique', () => {
    const ids = cases.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const rows = new Set(ids.map((id) => /G0-36\(([a-z]+)/.exec(id)![1]));
    for (const row of ['a', 'b', 'c', 'd', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'worker']) {
      expect(rows.has(row) || [...rows].some((r) => r.startsWith(row)), `row ${row}`).toBe(true);
    }
    // (e), (n), (o) are built from files or processes at wiring time; their builders are checked below.
  });

  it('G0-36(controls-2): every case carries markers or key material that really occur in its environment', () => {
    for (const c of cases) {
      expect(c.forbidden.length, `${c.id} has nothing to look for`).toBeGreaterThan(0);
      const text = envText(c);
      for (const f of c.forbidden) expect(text.includes(f), `${c.id}: "${f.slice(0, 20)}..." not in the case`).toBe(true);
    }
    // Refusals that carry key material must list the private key lines too (the leak most worth catching).
    const privateKeyLines = pemBody(byId('G0-36(f)').env.JWT_PRIVATE_KEY!);
    expect(privateKeyLines.length).toBeGreaterThan(0);
    for (const line of privateKeyLines) expect(byId('G0-36(f)').forbidden).toContain(line);
  });

  it('G0-36(controls-3): the baseline backend variables are genuinely valid (so each refusal rests on its one defect)', () => {
    const base = byId('G0-36(f)').env; // only LEDGER_APP_DATABASE_URL differs from the baseline
    expect(spkiOf(base.JWT_PUBLIC_KEY!)).toBe(derivedPublic(base.JWT_PRIVATE_KEY!));
    const secretBytes = Buffer.from(base.PORTAL_JWT_SECRET!, 'base64url');
    expect(secretBytes.length).toBeGreaterThanOrEqual(32);
    expect(base.JWT_PRIVATE_KEY!.includes(base.PORTAL_JWT_SECRET!)).toBe(false);
    expect(base.JWT_PUBLIC_KEY!.includes(base.PORTAL_JWT_SECRET!)).toBe(false);
    const parts = urlParts(base.LEDGER_APP_DATABASE_URL === '' ? 'postgresql://u:p@h/d' : base.LEDGER_APP_DATABASE_URL!);
    expect(parts.user && parts.password).toBeTruthy();
    // The same baseline, as seen in a case that does not touch the URL:
    const other = byId('G0-36(i)').env;
    const u = urlParts(other.LEDGER_APP_DATABASE_URL!);
    expect(u).toMatchObject({ user: 'ledger_app', database: 'ledger_dev' });
    expect(u.password).toMatch(/^MARK-/);
    expect(other.LEDGER_APP_DATABASE_URL).toContain('sslmode=require');
  });

  it('G0-36(controls-4): (a) leaves out exactly one backend variable, the other three valid and carrying markers', () => {
    const a = cases.filter((c) => c.id.startsWith('G0-36(a'));
    expect(a).toHaveLength(4);
    for (const c of a) {
      const [missing] = (c.expect as { throws: { exact: string[] } }).throws.exact;
      expect(BACKEND_VARIABLES as readonly string[]).toContain(missing);
      for (const name of BACKEND_VARIABLES) expect(name in c.env, `${c.id} ${name}`).toBe(name !== missing);
      expect(c.forbidden.some((f) => f.startsWith('MARK-'))).toBe(true);
    }
  });

  it('G0-36(controls-5): (b) to (i), (l) each have the one defect their row names', () => {
    expect(Object.keys(byId('G0-36(b)').env).some((k) => (BACKEND_VARIABLES as readonly string[]).includes(k))).toBe(false);
    expect(byId('G0-36(b)').env.NODE_ENV).toBe('production');
    expect((byId('G0-36(b)').expect as { throws: { exact: string[] } }).throws.exact).toEqual([...BACKEND_VARIABLES]);
    // (c) the public key belongs to a different private key.
    const c = byId('G0-36(c)').env;
    expect(spkiOf(c.JWT_PUBLIC_KEY!)).not.toBe(derivedPublic(c.JWT_PRIVATE_KEY!));
    // (d) 10 bytes, (h) 40 characters / 30 bytes.
    expect(Buffer.from(byId('G0-36(d)').env.PORTAL_JWT_SECRET!, 'base64url').length).toBe(10);
    const h = byId('G0-36(h)').env.PORTAL_JWT_SECRET!;
    expect(h).toHaveLength(40);
    expect(Buffer.from(h, 'base64').length).toBe(30);
    // (f) the empty string; (g) the public key text.
    expect(byId('G0-36(f)').env.LEDGER_APP_DATABASE_URL).toBe('');
    expect(byId('G0-36(g)').env.PORTAL_JWT_SECRET).toBe(byId('G0-36(g)').env.JWT_PUBLIC_KEY);
    // (i) a VITE_ name that matches the 4.6 pattern.
    const vite = Object.keys(byId('G0-36(i)').env).filter((k) => k.startsWith('VITE_'));
    expect(vite).toEqual(['VITE_JWT_SECRET']);
    expect(/DATABASE|JWT|SECRET|KEY|PASSWORD|TOKEN/.test(vite[0])).toBe(true);
    // (l) PGOPTIONS.
    expect(byId('G0-36(l)').env.PGOPTIONS).toMatch(/^-c search_path=MARK-/);
  });

  it('G0-36(controls-6): (j) sets every owner variable to a marker value, with all four backend variables valid', () => {
    for (const id of ['G0-36(j-api)', 'G0-36(j-worker)']) {
      const c = byId(id);
      expect(c.env.NODE_ENV).toBe('production');
      expect(c.expect).toEqual({ succeeds: true });
      for (const name of ['DATABASE_URL', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'LEDGER_MIGRATION_DATABASE_URL', 'LEDGER_MIGRATION_DATABASE_URL_TEST']) {
        expect(c.env[name], `${id} ${name}`).toBeTruthy();
      }
      expect(c.env.PGPORT).toBe(OWNER_PORT);
      expect(c.forbidden).toContain(OWNER_PORT);
      expect(c.forbidden.filter((f) => f.startsWith('MARK-')).length).toBeGreaterThanOrEqual(7);
    }
    const api = byId('G0-36(j-api)').env;
    for (const name of BACKEND_VARIABLES) expect(api[name], name).toBeTruthy();
    expect(byId('G0-36(j-worker)').loader).toBe('worker');
    expect(byId('G0-36(j-worker)').env.LEDGER_WORKER_DATABASE_URL).toBeTruthy();
  });

  it('G0-36(controls-7): (k) writes a client/.env.local; the temporary app dir is created and removed', async () => {
    const k = cases.filter((c) => c.id.startsWith('G0-36(k'));
    expect(k.map((c) => (c.expect as { throws: { exact: string[] } }).throws.exact)).toEqual([['LEDGER_APP_DATABASE_URL'], ['VITE_PORTAL_SECRET']]);
    for (const c of k) {
      const [name] = (c.expect as { throws: { exact: string[] } }).throws.exact;
      expect(c.appDirFiles!['client/.env.local']).toMatch(new RegExp(`^${name}=MARK-`));
    }
    let seen = '';
    let dirPath = '';
    await withTempAppDir(k[0].appDirFiles!, (dir) => {
      dirPath = dir;
      seen = readFileSync(join(dir, 'client', '.env.local'), 'utf8');
    });
    expect(seen).toBe(k[0].appDirFiles!['client/.env.local']);
    expect(existsSync(dirPath)).toBe(false); // removed
    await expect(
      withTempAppDir({ 'x.txt': 'y' }, (dir) => {
        dirPath = dir;
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(existsSync(dirPath)).toBe(false); // removed even when the callback throws
  });

  it('G0-36(controls-8): (m) covers remote-without-TLS, sslmode=disable, verify-full and the helium allowlist', () => {
    const hosts = ['G0-36(m1)', 'G0-36(m2)', 'G0-36(m3)', 'G0-36(m4)'].map((id) => urlParts(byId(id).env.LEDGER_APP_DATABASE_URL!));
    expect(hosts.map((h) => h.host)).toEqual(['db.example.com', 'db.example.com', 'db.example.com', 'helium']);
    expect(hosts.map((h) => h.search)).toEqual(['', '?sslmode=disable', '?sslmode=verify-full', '']);
    for (const id of ['G0-36(m1)', 'G0-36(m2)', 'G0-36(m3)', 'G0-36(m4)']) expect(byId(id).env.NODE_ENV).toBe('production');
    expect(byId('G0-36(m1)').expect).toEqual({ throws: { exact: ['LEDGER_APP_DATABASE_URL'] } });
    expect(byId('G0-36(m3)').expect).toEqual({ succeeds: true, ssl: 'verified' });
    expect(byId('G0-36(m4)').expect).toEqual({ succeeds: true, ssl: 'off' });
  });

  it('G0-36(controls-9): the builders for (e) and (n) produce what the rows describe', () => {
    // (e): built from the text of the committed .env.example (which the platform creates).
    const example = [
      'LEDGER_APP_DATABASE_URL=postgresql://replace-me',
      'PORTAL_JWT_SECRET=replace-me',
      'JWT_PRIVATE_KEY=replace-me-private-key',
      'JWT_PUBLIC_KEY=replace-me-public-key',
      'PORT=5000',
    ].join('\n');
    const e = envExampleCase(example);
    expect(e.env).toMatchObject({ PORTAL_JWT_SECRET: 'replace-me', PORT: '5000', NODE_ENV: 'test' });
    expect(e.expect).toEqual({ throws: { includes: [...BACKEND_VARIABLES] } });
    expect(e.forbidden).toContain('replace-me-private-key');
    expect(e.forbidden).not.toContain('5000'); // too short to be a meaningful leak check
    // (n): a .env file that defines a variable unique to this run.
    const n = dotEnvCase();
    expect(n.files['.env']).toBe(`${n.name}=${n.value}\n`);
    expect(n.name).toMatch(/^GATE_G036N_[A-Z0-9_]+$/);
    expect(process.env[n.name]).toBeUndefined();
    expect(dotEnvCase().name).not.toBe(n.name);
  });

  it('G0-36(controls-10): (o) the grandchild probe sees a variable that is set, and not one that is not', async () => {
    expect(SCRUB_NAMES).toEqual(expect.arrayContaining(['DATABASE_URL', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'LEDGER_MIGRATION_DATABASE_URL', 'LEDGER_MIGRATION_DATABASE_URL_TEST']));
    expect(SCRUB_KEPT).toEqual(expect.arrayContaining([...BACKEND_VARIABLES]));
    const set = Object.fromEntries(SCRUB_NAMES.map((n) => [n, 'gate-marker-value']));
    // Some of these may already be set by the harness (the test-database URLs); withProcessEnv restores every one.
    await withProcessEnv(set, async () => {
      expect(Object.values(presenceInProcess(SCRUB_NAMES)).every(Boolean)).toBe(true);
      expect(Object.values(presenceInGrandchild(SCRUB_NAMES)).every(Boolean)).toBe(true);
      // Deleting them from process.env (what scrubbing does) is visible to a NEW grandchild.
      for (const n of SCRUB_NAMES) delete process.env[n];
      expect(Object.values(presenceInProcess(SCRUB_NAMES)).some(Boolean)).toBe(false);
      expect(Object.values(presenceInGrandchild(SCRUB_NAMES)).some(Boolean)).toBe(false);
    });
  });
});

describe('G0-51 case data and the fallback control (section 9.11)', () => {
  const incomplete = g051Incomplete();

  it('G0-51(controls-1): (a) and (b) are each missing exactly one part, with owner credentials in PG*', () => {
    expect(incomplete.map((c) => c.missingPart)).toEqual(['password', 'user', 'host', 'database']);
    const parsed = incomplete.map((c) => {
      const raw = c.env.LEDGER_APP_DATABASE_URL!;
      const m = /^postgresql:\/\/([^:@/]*)(?::([^@]*))?@([^:/]*):?\d*\/(.*)$/.exec(raw)!;
      return { user: m[1], password: m[2], host: m[3], database: m[4] };
    });
    expect(parsed[0]).toMatchObject({ user: 'ledger_app', password: undefined });
    expect(parsed[1]).toMatchObject({ user: '', host: expect.stringContaining('.invalid') });
    expect(parsed[1].password).toMatch(/^MARK-/);
    expect(parsed[2]).toMatchObject({ user: 'ledger_app', host: '' });
    expect(parsed[3]).toMatchObject({ user: 'ledger_app', database: '' });
    for (const c of incomplete) {
      expect(c.env).toMatchObject({ PGUSER: 'postgres', PGDATABASE: 'ledger_dev' });
      expect(c.env.PGPASSWORD).toMatch(/^MARK-/);
      expect(c.forbidden).toContain(c.env.PGPASSWORD);
      const text = Object.values(c.env).join('\n');
      for (const f of c.forbidden) expect(text.includes(f), `${c.id}: ${f.slice(0, 16)}`).toBe(true);
    }
  });

  // The control that makes G0-51 non-vacuous: the fallback the platform prevents is real in this environment.
  const owner = (): ReturnType<typeof urlParts> => urlParts(testUrls().owner);
  const hostOnlyUrl = (): string => {
    const o = owner();
    return `postgresql://${o.host}:${o.port}/${o.database}`;
  };
  const probe = async (): Promise<{ user: string; database: string }> => {
    const pool = new pg.Pool({ connectionString: hostOnlyUrl(), max: 1, connectionTimeoutMillis: 5000 });
    try {
      const result = await pool.query<{ user: string; database: string }>('SELECT current_user AS "user", current_database() AS database');
      return result.rows[0];
    } finally {
      await pool.end();
    }
  };

  it('G0-51(e1): control - with PG* set to the owner credentials, a raw Pool from a host/port/database-only URL connects as the OWNER', async () => {
    const o = owner();
    const seen = await withProcessEnv(
      { PGHOST: o.host, PGPORT: String(o.port), PGUSER: o.user, PGPASSWORD: o.password, PGDATABASE: o.database, PGPASSFILE: undefined },
      probe,
    );
    expect(seen).toEqual({ user: o.user, database: o.database });
    expect(seen.user).not.toBe('ledger_app'); // not the role any runtime URL names
  });

  // Expected: node-postgres prints a one-line "pgpass support is deprecated" warning here. The password-file fallback is
  // exactly what this control proves real, so the warning is kept (PM ruling).
  it('G0-51(e2): control - the password FILE fallback is real too (PGUSER and PGPASSFILE only, no PGPASSWORD)', async () => {
    const o = owner();
    const escape = (v: string): string => v.replace(/\\/g, '\\\\').replace(/:/g, '\\:');
    const line = [o.host, String(o.port), o.database, o.user, o.password].map(escape).join(':');
    const seen = await withTempAppDir({ 'pgpass.gate': `${line}\n` }, (dir) =>
      withProcessEnv(
        { PGHOST: o.host, PGPORT: String(o.port), PGUSER: o.user, PGDATABASE: o.database, PGPASSWORD: undefined, PGPASSFILE: join(dir, 'pgpass.gate') },
        probe,
      ),
    );
    expect(seen).toEqual({ user: o.user, database: o.database });
  });
});

// ---------------------------------------------------------------------------
// Waiting for the platform (server/platform/config, and the harness role clients).
// ---------------------------------------------------------------------------

describe('G0-36 against loadApiConfig / loadWorkerConfig (need server/platform/config)', () => {
  const describeExpectation = (c: ConfigCase): string => {
    if ('succeeds' in c.expect) {
      return `succeeds${c.expect.ssl === 'verified' ? ' with ssl.rejectUnauthorized true' : c.expect.ssl === 'off' ? ' with ssl false' : ' and the returned object holds none of the forbidden strings'}`;
    }
    const t = c.expect.throws;
    const vars = 'exact' in t ? `.variables exactly [${t.exact.join(', ')}]` : 'includes' in t ? `.variables include [${t.includes.join(', ')}]` : `.variables non-empty, drawn from [${t.onlyFrom.join(', ')}]`;
    return `throws ConfigError with ${vars}; message, issues and FATAL line hold no forbidden string`;
  };
  for (const c of cases) {
    it.todo(`${c.id}: ${c.description} -> ${describeExpectation(c)}: wire to platform after merge`);
  }
  it.todo('G0-36(e): every value from the committed .env.example -> throws ConfigError naming every backend variable, no value in the message (build the case with envExampleCase(<text of .env.example>)): wire to platform after merge');
  it.todo('G0-36(n): .env in a temporary app dir - first load without REPL_ID loads the marker variable; load with REPL_ID loads nothing and logs exactly one WARN naming .env without its contents (dotEnvCase()): wire to platform after merge');
  it.todo('G0-36(o): in a spawned Node process set the SCRUB_NAMES, print them from process.env and a grandchild (all present), run the API start sequence to scrubOwnerVariables(), print again (all absent; SCRUB_KEPT still present): wire to platform after merge');
});

describe('G0-51 against the platform (needs server/platform/config, db/client and the harness role clients)', () => {
  for (const c of g051Incomplete()) {
    it.todo(`${c.id}: ${c.description} -> ConfigError naming LEDGER_APP_DATABASE_URL and the missing ${c.missingPart}, no value in the message, no Pool constructed: wire to platform after merge`);
  }
  it.todo('G0-51(c): a complete LEDGER_APP_DATABASE_URL_TEST with PG* set to the owner credentials -> the Pool constructor receives host, port, user, password, database and ssl and NO connectionString; the probe query returns current_user ledger_app and current_database ledger_test: wire to platform after merge');
  it.todo('G0-51(d): as (c) for loadWorkerConfig and the harness role clients -> every pool current_user is the role named in its own URL: wire to platform after merge');
});
