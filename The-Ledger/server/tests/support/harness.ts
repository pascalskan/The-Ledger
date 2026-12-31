/**
 * The test app and worker builders (spec 9.1: "Test app and worker builders").
 *
 * One `Harness` per gate file: real pools on the test database (owner, `ledger_app`, `ledger_worker`, through
 * `createTestPools()`), the in-memory log capture, the probe kit, this process's key material, and builders for
 * - the full-mode API app (`buildApp`), with the probe modules registered, on a pool of your choice;
 * - an outbox worker (`createTestWorker`), on its OWN `ledger_worker` pool (max 3, as in production), with
 *   test-sized backoff and the test-only hooks. A worker is never reused after `stop()`.
 *
 * Everything the harness opens is closed by `close()`; call it in `afterAll`, so a gate file leaves no open
 * handle behind.
 *
 * Nothing here changes platform code or reads the environment directly: configuration comes from `apiEnv()`
 * (test-env.ts) through the platform's own `loadApiConfig`.
 */
import type { Express } from 'express';
import type { Logger } from 'pino';
import type pg from 'pg';
import type { ApiConfig, FullApiConfig, OutboxSettings } from '../../platform/config/index.ts';
import {
  buildRegistries,
  createExecutionContext,
  createLogger,
  createOutboxWorker,
  createRuntimePool,
  createApiApp,
  createTestPools,
  importAuthKeys,
  loadApiConfig,
  testDatabase,
  toCompanyId,
  type AuthKeys,
  type DbPool,
  type EmailTransport,
  noProviderEmailTransport,
  type PasswordEngine,
  type ExecutionContext,
  type ModuleRegistration,
  type OutboxWorker,
  type OutboxWorkerHooks,
  type Registries,
  type TestPools,
  type UnitOfWork,
} from '../../platform/testing/index.ts';
import { seedSharedCompanies } from './companies.ts';
import { gateIds, type GateIds } from './ids.ts';
import { gateKeys, TEST_APP_ORIGIN, type GateKeys, type PlatformRole } from './keys.ts';
import { countSecretLines, createLogCapture, createdCaptures, outputCapture, takeForbiddenLines, type LogCapture } from './log-capture.ts';
import './phase1/sweep.ts';
import { createProbeKit, withPlatformStubs, type ProbeKit } from './probe-modules.ts';
import { ensureGateFixtures } from './gate-fixtures.ts';
import { sweepStaleTempDirs } from './temp-app.ts';
import { apiEnv, testUrls, urlParts } from './test-env.ts';
import { assertGrantsIntact } from './unit-helpers.ts';

/** Test-sized outbox settings (spec 4.5: "All are configurable, so tests run in milliseconds"). */
export const TEST_OUTBOX: OutboxSettings = Object.freeze({
  maxAttempts: 5,
  baseBackoffMs: 20,
  pollIntervalMs: 10,
  batchSize: 10,
  staleLockMs: 300_000,
});

/** The base64 body lines of a PEM (key material), at least 20 characters each. */
const pemSecretLines = (pem: string): string[] => pem.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length >= 20 && !l.startsWith('-----'));

/** One fixture step; each receives the harness. Run in order by `Harness.fixtures()`. */
export type FixtureStep = (h: Harness) => Promise<void>;

const fixtureSteps: FixtureStep[] = [
  (h) => assertGrantsIntact(h),
  (h) => h.pools.owner.withClient((client) => ensureGateFixtures(client)),
];

/** Appends a step (for example a later phase's own rows) to every gate file's fixtures. */
export function registerFixtureStep(step: FixtureStep): void {
  fixtureSteps.push(step);
}

// Phase 1: A, B and D exist in tenant.companies for every gate file (spec 9.1, job D1).
registerFixtureStep(seedSharedCompanies);

export interface BuiltApp {
  readonly app: Express;
  readonly config: ApiConfig;
  /** Undefined in frontend-only mode. */
  readonly registries: Registries | undefined;
  readonly logger: Logger;
}

export interface BuildAppOptions {
  /** The environment object the loader reads. Default: `apiEnv()` (full mode, this run's keys, the test database). */
  readonly env?: Record<string, string | undefined>;
  /** The pool the API uses. Default: the harness's `ledger_app` pool. */
  readonly db?: DbPool;
  /** The modules to register. Default: the probe kit's three modules. */
  readonly modules?: readonly ModuleRegistration[];
  /** Default: a `debug` logger writing to the harness log capture. */
  readonly logger?: Logger;
  /** For a module that declares `email`. Default: no provider. */
  readonly emailTransport?: EmailTransport;
  /** In place of the password threads (Phase 2 §9.1). */
  readonly passwordEngine?: PasswordEngine;
  /** A test adapter of Phase 4 §6.5 in place of the default one. */
  readonly fileStorage?: object;
  /** The clock of the portal request limit, in milliseconds (PA6a-09). Each built app counts on its own. */
  readonly portalRequestClock?: () => number;
}

export interface TestWorker {
  readonly worker: OutboxWorker;
  readonly registries: Registries;
  readonly pool: DbPool;
  readonly instanceId: string;
  /** Stops the loop and closes this worker's pool. The worker must not be used afterwards. */
  stop(): Promise<void>;
}

export interface CreateTestWorkerOptions {
  readonly modules?: readonly ModuleRegistration[];
  readonly settings?: Partial<OutboxSettings>;
  readonly hooks?: OutboxWorkerHooks;
  readonly instanceId?: string;
  /** Default: a new `ledger_worker` pool of this worker's own. */
  readonly pool?: DbPool;
  /** For a module that declares `email`. Default: no provider. */
  readonly emailTransport?: EmailTransport;
}

export interface Harness {
  readonly ids: GateIds;
  readonly keys: GateKeys;
  readonly logs: LogCapture;
  readonly kit: ProbeKit;
  readonly pools: TestPools;
  readonly auth: AuthKeys;
  /** The API logger: service `api`, level `debug`, into `logs`. */
  readonly logger: Logger;
  /** Builds the full-mode API app. Called once at creation with the defaults; call again for variations. */
  buildApp(options?: BuildAppOptions): Promise<BuiltApp>;
  /** The default app (`buildApp()` with no options). */
  readonly api: BuiltApp;
  createTestWorker(options?: CreateTestWorkerOptions): Promise<TestWorker>;
  /** Asserts the 3.5 grants are intact, then `ensureGateFixtures` through the owner pool. Call in each gate file's `beforeAll`. */
  fixtures(): Promise<void>;
  /** A genuine user context (default: company A, user U1, role `pm`). */
  userContext(options?: { role?: PlatformRole; companyId?: string; userId?: string }): ExecutionContext;
  /** Runs `work` in a unit bound to `module`, on the default app's runner (ledger_app). */
  run<T>(module: string, context: ExecutionContext, work: (uow: UnitOfWork) => Promise<T>): Promise<T>;
  /** Runs SQL as the owner (setup, assertions, simulated failures). */
  ownerQuery<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values?: unknown[]): Promise<pg.QueryResult<R>>;
  /**
   * Runs `fn` on ONE owner connection inside BEGIN ... ROLLBACK. Everything `fn` does is undone, so a statement that is
   * wrongly allowed (a DELETE, a TRUNCATE) can never commit. BEGIN, the statements and ROLLBACK share one connection:
   * the owner pool has several, and separate ownerQuery calls would each autocommit on whichever one they get.
   */
  ownerTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T>;
  /** Closes every worker, the pools and anything else the harness opened. */
  close(): Promise<void>;
}

export async function createHarness(options: { modules?: readonly ModuleRegistration[]; kit?: ProbeKit } = {}): Promise<Harness> {
  sweepStaleTempDirs();
  const firstCapture = createdCaptures.length; // this harness sweeps only the captures made since here
  const ids = gateIds();
  const keys = gateKeys();
  const logs = createLogCapture();
  const kit = options.kit ?? createProbeKit();
  const logger = createLogger({ service: 'api', level: 'debug', destination: logs.destination });
  const pools = createTestPools({ logger });
  const workers: TestWorker[] = [];
  try {

  const loadFull = (env: Record<string, string | undefined>): FullApiConfig => {
    const config = loadApiConfig(env, { loadDotEnv: false });
    if (config.mode !== 'full') throw new Error('the harness env did not produce a full-mode configuration');
    return config;
  };
  const auth = await importAuthKeys(loadFull(apiEnv()));

  async function buildApp(appOptions: BuildAppOptions = {}): Promise<BuiltApp> {
    const env = appOptions.env ?? apiEnv();
    const config = loadApiConfig(env, { loadDotEnv: false });
    const appLogger = appOptions.logger ?? logger;
    if (config.mode !== 'full') {
      return { app: createApiApp({ config, logger: appLogger }), config, registries: undefined, logger: appLogger };
    }
    const db = appOptions.db ?? pools.app;
    const appAuth = await importAuthKeys(config);
    const registries = buildRegistries({
      modules: withPlatformStubs(appOptions.modules ?? options.modules ?? kit.modules),
      process: 'api',
      pool: db,
      logger: appLogger,
      nodeEnv: config.nodeEnv,
      defaultLockTimeoutMs: config.apiLockTimeoutMs,
      // what a module with `auth` or `email` needs, as `createApiApp` would pass it
      tokenKeys: appAuth.platform,
      portalTokenKey: appAuth.portal,
      twoFactorKeys: config.twoFactorKeys,
      appOrigin: config.appOrigin,
      emailTransport: appOptions.emailTransport ?? noProviderEmailTransport,
      ...(appOptions.passwordEngine === undefined ? {} : { passwordEngine: appOptions.passwordEngine }),
      // typed late: the option arrives with Phase 4's platform job
      ...((appOptions.fileStorage === undefined ? {} : { fileStorage: appOptions.fileStorage }) as object),
    });
    const app = createApiApp({
      config,
      logger: appLogger,
      db,
      auth: appAuth,
      registries,
      ...(appOptions.portalRequestClock === undefined ? {} : { portalRequestClock: appOptions.portalRequestClock }),
    });
    return { app, config, registries, logger: appLogger };
  }

  const api = await buildApp();

  async function createTestWorker(workerOptions: CreateTestWorkerOptions = {}): Promise<TestWorker> {
    const workerLogger = createLogger({ service: 'worker', level: 'debug', destination: logs.destination });
    const pool =
      workerOptions.pool ??
      createRuntimePool({
        settings: testDatabase().worker,
        logger: workerLogger,
        expectedRole: 'ledger_worker',
        max: 3,
      });
    const registries = buildRegistries({
      modules: withPlatformStubs(workerOptions.modules ?? options.modules ?? kit.modules),
      process: 'worker',
      pool,
      logger: workerLogger,
      nodeEnv: 'test',
      appOrigin: TEST_APP_ORIGIN,
      emailTransport: workerOptions.emailTransport ?? noProviderEmailTransport,
    });
    const worker = createOutboxWorker(
      {
        pool,
        runner: registries.runner,
        subscribers: registries.subscribers,
        settings: { ...TEST_OUTBOX, ...(workerOptions.settings ?? {}) },
        logger: workerLogger,
        ...(workerOptions.instanceId === undefined ? {} : { instanceId: workerOptions.instanceId }),
      },
      workerOptions.hooks,
    );
    const handle: TestWorker = {
      worker,
      registries,
      pool,
      instanceId: worker.instanceId,
      async stop() {
        await worker.stop();
        if (workerOptions.pool === undefined) await pool.end();
      },
    };
    workers.push(handle);
    return handle;
  }

  const harness: Harness = {
    ids,
    keys,
    logs,
    kit,
    pools,
    auth,
    logger,
    buildApp,
    api,
    createTestWorker,
    async fixtures() {
      // Ordered steps (see fixtureSteps): the grant check first, so a test that died between a REVOKE and its restore is loud.
      for (const step of fixtureSteps) await step(harness);
    },
    userContext(contextOptions = {}) {
      return createExecutionContext({
        companyId: toCompanyId(contextOptions.companyId ?? ids.companyA),
        actor: { kind: 'user', userId: contextOptions.userId ?? ids.userU1, role: contextOptions.role ?? 'pm' },
      });
    },
    run(module, context, work) {
      if (api.registries === undefined) throw new Error('the default app has no registries');
      return api.registries.runner.run(module, context, work);
    },
    ownerQuery<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values?: unknown[]) {
      return pools.owner.withClient((client) => client.query<R>(text, values));
    },
    ownerTransaction(fn) {
      return pools.owner.withClient(async (client) => {
        await client.query('BEGIN');
        try {
          return await fn(client);
        } finally {
          await client.query('ROLLBACK').catch(() => undefined);
        }
      });
    },
    async close() {
      for (const w of workers.splice(0)) await w.stop().catch(() => undefined);
      await pools.end();
      // Suite-wide secret sweep: no log line any test captured may hold a real secret of this run. Counts only.
      const captures = createdCaptures.splice(firstCapture);
      const urls = Object.values(testUrls());
      const secrets = [...urls, ...urls.map((u) => urlParts(u).password), ...pemSecretLines(keys.privateKeyPem), keys.portalSecret];
      const found = countSecretLines([...captures, outputCapture], secrets, ['-----BEGIN']);
      if (found > 0) throw new Error(`gate: ${found} captured log line(s) hold a real secret of this run (URL, password, key material or portal secret); values withheld`);
      // G1-70: lines written since the last per-test sweep (see log-capture.ts).
      const leaked = takeForbiddenLines(captures);
      if (leaked > 0) throw new Error(`gate: ${leaked} captured log line(s) hold a forbidden string (marker, name, contact detail or token); values withheld`);
    },
  };
  return harness;
  } catch (error) {
    // A construction failure must show its real error, not a hung pool.
    await pools.end().catch(() => undefined);
    throw error;
  }
}

/**
 * A pool wrapper that records every statement text sent on its clients (spec G0-07(c), G0-08: "checked with a
 * statement log on the client", "a statement counter"). The wrapped pool still runs the role check; the
 * recording starts when the caller's function gets the client, so the check itself is not in the log.
 */
export interface StatementRecorder {
  readonly pool: DbPool;
  /** The SQL text of every statement sent on a client of the wrapped pool. */
  readonly statements: string[];
  /** How many times a client was asked for (withClient), whether or not the role check then refused it. */
  acquisitions(): number;
  clear(): void;
}

export function recordStatements(pool: DbPool): StatementRecorder {
  const statements: string[] = [];
  let acquired = 0;
  const recording: DbPool = {
    role: pool.role,
    end: () => pool.end(),
    withClient: (fn) => {
      acquired += 1;
      return pool.withClient((client) => {
        const proxy = new Proxy(client, {
          get(target, property, receiver) {
            if (property === 'query') {
              return (...args: unknown[]) => {
                const first = args[0];
                statements.push(typeof first === 'string' ? first : String((first as { text?: unknown })?.text ?? ''));
                return (target.query as (...a: unknown[]) => unknown)(...args);
              };
            }
            const value = Reflect.get(target, property, receiver) as unknown;
            return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
          },
        });
        return fn(proxy);
      });
    },
  };
  return {
    pool: recording,
    statements,
    acquisitions: () => acquired,
    clear: () => {
      statements.length = 0;
      acquired = 0;
    },
  };
}
