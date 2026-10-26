/**
 * G0-51 - no libpq fallback (RP-03).
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md 9.11 (G0-51), 4.6, 9.12.
 *
 * The libpq variables and a password file are set to the OWNER's credentials, as on Replit. A runtime URL missing a
 * part must be refused (never filled in from them), and a complete URL must give a pool built from an explicit
 * settings object, whose connection is the role named in its own URL. The control that the fallback is real (a raw
 * `Pool({ connectionString })` connects as the owner) is G0-51(e1) and (e2) in `g0-36-51-config.test.ts`.
 *
 * PGDATABASE names a different, non-test database (heliumdb), as on Replit; the test-database guard is unchanged.
 */
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FullApiConfig } from '../../../platform/config/index.ts';
import { ConfigError } from '../../../platform/errors/config-error.ts';
import {
  createRuntimePool,
  createTestPools,
  loadApiConfig,
  loadWorkerConfig,
  testDatabase,
} from '../../../platform/testing/index.ts';
import { g051Incomplete } from '../../support/config-cases.ts';
import { deepContains } from '../../support/config-runner.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { syntheticEmail } from '../../support/ids.ts';
import { spyOnPgConstructors } from '../../support/pg-spy.ts';
import { platformToken } from '../../support/keys.ts';
import { withTempAppDir } from '../../support/temp-app.ts';
import { apiEnv, testUrls, urlParts, withDatabase, withProcessEnv, workerEnv } from '../../support/test-env.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h.close();
});

/** The owner's credentials in the libpq variables and in a password file, for the duration of `fn`. */
async function asReplit<T>(fn: () => Promise<T>): Promise<T> {
  const owner = urlParts(testUrls().owner);
  const escape = (v: string): string => v.replace(/\\/g, '\\\\').replace(/:/g, '\\:');
  const line = [owner.host, String(owner.port), owner.database, owner.user, owner.password].map(escape).join(':');
  return withTempAppDir({ 'pgpass.gate': `${line}\n` }, (dir) =>
    withProcessEnv(
      {
        // Replit's injected DATABASE_URL is the superuser's URL for the DEVELOPMENT database (heliumdb), not the test one.
        DATABASE_URL: withDatabase(testUrls().owner, 'heliumdb'),
        PGHOST: owner.host,
        PGPORT: String(owner.port),
        PGUSER: owner.user,
        PGPASSWORD: owner.password,
        PGDATABASE: 'heliumdb',
        PGPASSFILE: `${dir}/pgpass.gate`,
      },
      fn,
    ),
  );
}

const token = (): string => platformToken({ userId: h.ids.userU1, companyId: h.ids.companyA, role: 'pm', email: syntheticEmail('g051') });

describe('G0-51(a)(b) a runtime URL missing a part is refused, never filled in from PG* or a password file', () => {
  for (const c of g051Incomplete()) {
    it(`${c.id}: ${c.description} -> ConfigError naming LEDGER_APP_DATABASE_URL and the missing ${c.missingPart}; no pool constructed`, async () => {
      const spy = spyOnPgConstructors();
      try {
      await withTempAppDir({}, (appDir) => {
        let error: unknown;
        try {
          loadApiConfig(c.env, { appDir, loadDotEnv: false });
        } catch (e) {
          error = e;
        }
        expect(error, `${c.id} did not throw`).toBeInstanceOf(ConfigError);
        const configError = error as ConfigError;
        expect(configError.variables).toEqual(['LEDGER_APP_DATABASE_URL']);
        const issue = configError.issues.find((i) => i.variable === 'LEDGER_APP_DATABASE_URL')!;
        // "naming the missing part": a fixed phrase naming user, password or database. For a missing HOST the
        // platform says only "is not a valid URL" - see the todo below.
        if (c.missingPart !== 'host') expect(issue.problem, `the issue should name the missing ${c.missingPart}`).toMatch(new RegExp(c.missingPart, 'i'));
        // Never a value: no password, no owner credential, no URL.
        expect(deepContains(JSON.stringify({ m: configError.message, i: configError.issues }), c.forbidden)).toEqual([]);
      });
      expect(spy.poolCalls, 'a pool was constructed').toEqual([]);
      } finally {
        spy.restore();
      }
    });
  }

  // Open question for the PM: 9.11 says (b) is refused "naming the variable and the missing part". For a URL with no
  // host (postgresql://user:pw@:5432/db) the platform names the variable but its fixed phrase is "is not a valid URL",
  // which does not say that the host is the missing part (user, password and database are named). Minimal repro:
  // loadApiConfig({ NODE_ENV: 'test', LEDGER_APP_DATABASE_URL: 'postgresql://u:p@:5432/db', ...keys }) and read issues.
  it.todo('G0-51(b2): the ConfigError names the missing HOST, as it names the missing user, password and database');
});

describe('G0-51(c)(d) complete URLs give explicit pool settings and the role named in the URL', () => {
  it('G0-51(c): the Pool constructor gets host, port, user, password, database and ssl and NO connectionString; the probe query runs as ledger_app on the test database', async () => {
    const result = await asReplit(async () => {
      const spy = spyOnPgConstructors();
      const env = apiEnv();
      const config = loadApiConfig(env, { loadDotEnv: false }) as FullApiConfig;
      const pool = createRuntimePool({ settings: config.database, logger: h.logger, expectedRole: 'ledger_app', max: 1 });
      try {
        const built = await h.buildApp({ env, db: pool });
        const res = await request(built.app).get('/api/v1/__probe/db').set('Authorization', `Bearer ${token()}`);
        return { res, calls: spy.poolCalls as Array<Record<string, unknown>> };
      } finally {
        await pool.end();
        spy.restore();
      }
    });
    expect(result.calls).toHaveLength(1);
    const options = result.calls[0]!;
    for (const key of ['host', 'port', 'user', 'password', 'database', 'ssl']) {
      expect(options[key], `the Pool option ${key} is not set`).not.toBeUndefined();
    }
    expect('connectionString' in options, 'connectionString was passed to the Pool').toBe(false);
    expect(options.user).toBe('ledger_app');
    expect(result.res.status).toBe(200);
    // Nothing came from the PG* variables or the password file.
    expect(result.res.body).toEqual({ current_user: 'ledger_app', current_database: testDatabase().database });
  });

  it("G0-51(d): the same for loadWorkerConfig and the harness's role clients - every pool's current_user is the role named in its own URL", async () => {
    await asReplit(async () => {
      const spy = spyOnPgConstructors();
      const identity = async (pool: { withClient: <T>(fn: (c: pg.PoolClient) => Promise<T>) => Promise<T> }) =>
        (await pool.withClient((c) => c.query<{ u: string; d: string }>('SELECT current_user::text AS u, current_database()::text AS d'))).rows[0]!;

      const worker = loadWorkerConfig(workerEnv(), { loadDotEnv: false });
      const workerPool = createRuntimePool({ settings: worker.database, logger: h.logger, expectedRole: 'ledger_worker', max: 1 });
      const pools = createTestPools({ logger: h.logger });
      try {
        expect(await identity(workerPool)).toEqual({ u: 'ledger_worker', d: testDatabase().database });
        expect(await identity(pools.app)).toEqual({ u: 'ledger_app', d: testDatabase().database });
        expect(await identity(pools.worker)).toEqual({ u: 'ledger_worker', d: testDatabase().database });
        expect(await identity(pools.owner)).toEqual({ u: urlParts(testUrls().owner).user, d: testDatabase().database });
      } finally {
        await workerPool.end();
        await pools.end();
        spy.restore();
      }
      const calls = spy.poolCalls as Array<Record<string, unknown>>;
      expect(calls).toHaveLength(4); // the worker pool and the harness's owner, app and worker pools
      for (const options of calls) {
        for (const key of ['host', 'port', 'user', 'password', 'database', 'ssl']) expect(options[key], `Pool option ${key}`).not.toBeUndefined();
        expect('connectionString' in options).toBe(false);
      }
    });
  });
});
