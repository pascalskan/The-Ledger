/**
 * The parts of G1-32, G1-36 and G1-78 that are the platform's alone (spec 9.7, 5.6, 5.7): the status cache with an
 * injected clock, the two configuration variables, the 55P03 mapping, and the API's own lock timeout. The rest of
 * those rows needs the tenant module.
 *
 * The spec names no signature for the cache; `createTenantStatusCache` is read from the platform.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { Router } from 'express';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadScriptConfig } from '../../../platform/system/index.ts';
import {
  loadApiConfig,
  loadWorkerConfig,
  startApi,
  type ModuleDeps,
  type ModuleRegistration,
  type RunningApi,
} from '../../../platform/testing/index.ts';
import { createTenantStatusCache } from '../../../platform/tenant-status/tenant-status-cache.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { syntheticEmail } from '../../support/ids.ts';
import { platformToken } from '../../support/keys.ts';
import { bounded } from '../../support/latch.ts';
import { apiEnv, testUrls, workerEnv } from '../../support/test-env.ts';
import { withPlatformStubs } from '../../support/probe-modules.ts';
import { codeOf } from '../../support/phase1/db-outcome.ts';
import { holdRowLock } from '../../support/phase1/race.ts';
import { spyOnStatements } from '../../support/phase1/statement-spy.ts';

let h: Harness;
let api: RunningApi;
let deps: ModuleDeps;

/** Keeps the `deps` the platform hands a module, and offers a route that fails as a lock timeout does. */
const lockProbe: ModuleRegistration = {
  name: 'gate_lockprobe',
  apiRouters: {
    '/__lockprobe': (moduleDeps) => {
      deps = moduleDeps;
      const router = Router();
      router.get('/:kind', (req) => {
        const locked = Object.assign(new pg.DatabaseError('canceling statement due to lock timeout', 1, 'error'), { code: '55P03', severity: 'ERROR' });
        throw req.params.kind === 'wrapped' ? new Error('a write failed', { cause: locked }) : locked;
      });
      return router;
    },
  },
};

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  // The real start-up sequence, so the API's lock timeout is the platform's own wiring and not the harness's.
  api = (await startApi({
    modules: withPlatformStubs([...h.kit.modules, lockProbe]),
    env: apiEnv(),
    loadOptions: { loadDotEnv: false },
    logger: h.logger,
    exit: (code) => {
      throw new Error(`gate: startApi exited ${code}`);
    },
    installRunner: () => undefined,
    registerCrashHandlers: () => undefined,
    listen: false,
  }))!;
});

afterAll(async () => {
  await api?.close();
  await h?.close();
});

type Status = 'active' | 'suspended' | 'terminated' | null;

function cacheWith(lifetimeMs: number, maxEntries?: number) {
  let now = 1_000;
  const statuses = new Map<string, Status>();
  const lookups: string[] = [];
  let duringLookup: (() => void) | undefined;
  const cache = createTenantStatusCache({
    lifetimeMs,
    clock: () => now,
    ...(maxEntries === undefined ? {} : { maxEntries }),
    lookup: async (id) => {
      lookups.push(id);
      const answer = statuses.get(id) ?? 'active';
      duringLookup?.();
      return answer;
    },
  });
  return {
    cache,
    statuses,
    lookups,
    at: (time: number) => {
      now = time;
    },
    whileLookingUp: (fn: (() => void) | undefined) => {
      duringLookup = fn;
    },
  };
}

describe('G1-32(a) the staleness bound, with an injected clock', () => {
  it.each([
    ['suspend', 'active', 'suspended'],
    ['reactivate', 'suspended', 'active'],
  ] as const)('G1-32(a): %s is seen no later than one lifetime after the lookup', async (_what, from, to) => {
    const c = cacheWith(300);
    c.statuses.set('x', from);
    expect(await c.cache.get('x')).toBe(from); // looked up at t = 1000
    c.statuses.set('x', to);
    c.at(1_299); // t + lifetime - 1: the cached value may be used
    expect(await c.cache.get('x')).toBe(from);
    c.at(1_300); // t + lifetime: "at or after expiry" looks again
    expect(await c.cache.get('x')).toBe(to);
    c.statuses.set('x', from);
    c.at(1_601); // and one past the next expiry
    expect(await c.cache.get('x')).toBe(from);
  });

  it('G1-32(a): at 0 the very next call looks again', async () => {
    const c = cacheWith(0);
    expect(await c.cache.get('x')).toBe('active');
    c.statuses.set('x', 'suspended');
    expect(await c.cache.get('x')).toBe('suspended'); // the clock has not moved
    expect(c.lookups).toEqual(['x', 'x']);
  });

  it('G1-32(a): the lifetime runs from the start of the lookup, so a slow one cannot extend it', async () => {
    const c = cacheWith(300);
    c.whileLookingUp(() => c.at(1_250)); // the lookup that started at 1000 takes 250
    await c.cache.get('x');
    c.whileLookingUp(undefined);
    c.statuses.set('x', 'suspended');
    c.at(1_301);
    expect(await c.cache.get('x')).toBe('suspended');
  });
});

describe('G1-36(c) the cache is bounded and evicts the least recently used', () => {
  it('G1-36(c): never more than 10 000 entries; a recently read one survives an older untouched one', async () => {
    const c = cacheWith(60_000);
    for (let i = 0; i < 10_000; i += 1) await c.cache.get(`c${i}`);
    expect(c.cache.size).toBe(10_000);
    await c.cache.get('c0'); // read again: now the newest, so c1 is the oldest
    await c.cache.get('one-more');
    expect(c.cache.size).toBe(10_000);
    c.lookups.length = 0;
    await c.cache.get('c0');
    expect(c.lookups).toEqual([]);
    await c.cache.get('c1');
    expect(c.lookups).toEqual(['c1']);
    expect(c.cache.size).toBe(10_000);
  });
});

/** The ConfigError a loader throws, or 'loaded'. */
function refusal(load: () => unknown): { name: string; message: string } | 'loaded' {
  try {
    load();
    return 'loaded';
  } catch (error) {
    return error as Error;
  }
}

const scriptEnv = (overrides: Record<string, string>) => ({ NODE_ENV: 'test', LEDGER_APP_DATABASE_URL: testUrls().app, ...overrides });
const noDotEnv = { loadDotEnv: false };

describe('G1-36(d) TENANT_STATUS_CACHE_MS', () => {
  const load = (value: string | undefined) => loadApiConfig(apiEnv({ TENANT_STATUS_CACHE_MS: value }), noDotEnv) as { tenantStatusCacheMs?: number };

  it.each([[undefined, 5_000], ['', 5_000], ['0', 0], ['60000', 60_000]])('G1-36(d): %j means %d', (value, expected) => {
    expect(load(value).tenantStatusCacheMs).toBe(expected);
  });

  it.each(['abc', '-1', '60001', '1.5'])('G1-36(d): %j is a ConfigError naming the variable, never the value', (value) => {
    const error = refusal(() => load(value));
    expect(error).not.toBe('loaded');
    const { name, message } = error as { name: string; message: string };
    expect(name).toBe('ConfigError');
    expect(message).toContain('TENANT_STATUS_CACHE_MS');
    expect(message).not.toContain(value);
  });

  it('G1-36(d): the worker and script loaders ignore it', () => {
    expect(refusal(() => loadWorkerConfig(workerEnv({}, { TENANT_STATUS_CACHE_MS: 'abc' }), noDotEnv))).toBe('loaded');
    expect(refusal(() => loadScriptConfig(scriptEnv({ TENANT_STATUS_CACHE_MS: 'abc' }), noDotEnv))).toBe('loaded');
  });
});

describe('G1-78(b) 55P03 is 503 SERVICE_BUSY', () => {
  it.each(['direct', 'wrapped'])('G1-78(b): a lock timeout (%s) through the error handler', async (kind) => {
    const auth = `Bearer ${platformToken({ userId: h.ids.userU1, companyId: h.ids.companyA, role: 'ceo', email: syntheticEmail('g1-78') })}`;
    const res = await request(api.app).get(`/api/v1/__lockprobe/${kind}`).set('Authorization', auth);
    expect([res.status, res.body.error.code, res.body.error.message]).toEqual([503, 'SERVICE_BUSY', 'The service is busy. Please try again.']);
  });
});

describe('G1-78(c) API_LOCK_TIMEOUT_MS and the unit a module opens', () => {
  const load = (value: string | undefined) => loadApiConfig(apiEnv({ API_LOCK_TIMEOUT_MS: value }), noDotEnv) as { apiLockTimeoutMs?: number };

  it.each([[undefined, 5_000], ['', 5_000], ['1', 1], ['60000', 60_000]])('G1-78(c): %j means %d', (value, expected) => {
    expect(load(value).apiLockTimeoutMs).toBe(expected);
  });

  it.each(['abc', '0', '-1', '60001', '1.5', '1e3', '0x10', '+5', '05000', ' 5000', '5000abc'])(
    'G1-78(c): %j is a ConfigError naming the variable, never the value',
    (value) => {
      const error = refusal(() => load(value));
      expect(error).not.toBe('loaded');
      const { name, message } = error as { name: string; message: string };
      expect(name).toBe('ConfigError');
      expect(message).toContain('API_LOCK_TIMEOUT_MS');
      if (value.length > 2) expect(message).not.toContain(value); // a short one can occur in the range text
    },
  );

  it('G1-78(c): the worker and script loaders ignore it', () => {
    expect(refusal(() => loadWorkerConfig(workerEnv({}, { API_LOCK_TIMEOUT_MS: 'abc' }), noDotEnv))).toBe('loaded');
    expect(refusal(() => loadScriptConfig(scriptEnv({ API_LOCK_TIMEOUT_MS: 'abc' }), noDotEnv))).toBe('loaded');
  });

  it.each([
    ['SET', sql`SET lock_timeout = 0`],
    ['set_config', sql`SELECT set_config('lock_timeout', '0', true)`],
  ])('G1-78(c): a module unit cannot switch it off with %s', async (_what, statement) => {
    const spy = spyOnStatements();
    try {
      await expect(deps.runInTransaction(h.userContext(), (uow) => uow.tx.execute(statement))).rejects.toMatchObject({ name: 'UnitOfWorkIntegrityError' });
    } finally {
      spy.restore();
    }
    expect(spy.statements.filter((s) => /set\s+lock_timeout|set_config\('lock_timeout', '0'/i.test(s.text))).toEqual([]);
  });

  it('G1-78(c): an options argument forced onto runInTransaction is not forwarded: the 5 s default ends the wait', async () => {
    const id = randomUUID();
    await h.ownerQuery(`INSERT INTO gate_test.probe_state (id, company_id, value) VALUES ($1, $2, 'held')`, [id, h.ids.companyA]);
    const lock = await holdRowLock(h, 'SELECT 1 FROM gate_test.probe_state WHERE id = $1 FOR UPDATE', [id]);
    let code: string | undefined;
    let elapsed: number;
    try {
      const forced = deps.runInTransaction as unknown as (...args: unknown[]) => Promise<unknown>;
      const began = performance.now();
      code = await bounded(
        forced(h.userContext(), (uow: Parameters<Parameters<ModuleDeps['runInTransaction']>[1]>[0]) =>
          uow.tx.execute(sql`UPDATE gate_test.probe_state SET value = 'changed' WHERE id = ${id}`), { lockTimeoutMs: 60_000 })
          .then(() => 'committed', codeOf),
        8_000,
        'the blocked unit',
      );
      elapsed = performance.now() - began;
    } finally {
      await lock.release();
    }
    expect(code).toBe('55P03');
    expect(elapsed).toBeGreaterThanOrEqual(4_500);
    expect(elapsed).toBeLessThanOrEqual(6_500);
  });
});
