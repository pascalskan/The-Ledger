/** G1-34 and G1-35: the status check fails closed, and a token for no company is 401 (spec 9.7, 5.6). */
import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { companyTokens, seedCompany } from '../../support/companies.ts';
import { bounded, pollUntil } from '../../support/latch.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { createFaultyPort, type FaultyPort } from '../../support/phase1/faulty-port.ts';
import { holdRowLock } from '../../support/phase1/race.ts';
import { withRevoked } from '../../support/phase1/revoke.ts';
import { CONFIGURATION, CONTEXT_PROBE, get, tenantApp } from '../../support/phase1/tenant-app.ts';

let h: Harness;
let app: Express;
let port: FaultyPort;
let poolDown = false;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  port = createFaultyPort();
  const real = h.pools.app;
  app = await tenantApp(h, 5_000, {
    modules: port.wrap([...h.kit.modules, tenantModule]),
    db: {
      role: real.role,
      end: () => real.end(),
      withClient: (fn) => (poolDown ? Promise.reject(new Error('gate: the pool is unavailable')) : real.withClient(fn)),
    },
  });
});

afterAll(async () => {
  await h?.close();
});

const PATHS = [CONTEXT_PROBE, CONFIGURATION];

async function expectClosedByFailure(token: string, path: string): Promise<void> {
  const res = await bounded(Promise.resolve(get(app, path, token)), 8_000, 'the failing request');
  expect([res.status, res.body.error?.code, res.body.error?.message]).toEqual([500, 'INTERNAL_ERROR', 'An unexpected error occurred.']);
  expect(JSON.stringify(res.body)).not.toMatch(/gate:|tenant\.companies|permission|timeout/i);
}

/** Runs `broken` with a fresh, uncached company, then requires the very first call after the repair to succeed. */
async function failsClosed(broken: (check: () => Promise<void>) => Promise<void>): Promise<void> {
  for (const path of PATHS) {
    const token = companyTokens(await freshCompany(h)).ceo();
    const runs = h.kit.runs('context');
    await broken(() => expectClosedByFailure(token, path));
    expect(h.kit.runs('context')).toBe(runs);
    expect((await get(app, path, token)).status).toBe(200);
  }
}

describe('G1-34 fail closed', () => {
  it('G1-34(a): the port throws', async () => {
    await failsClosed(async (check) => {
      port.failWith();
      try {
        await check();
      } finally {
        port.pass();
      }
    });
  });

  it('G1-34(b): SELECT on tenant.companies is revoked', async () => {
    await failsClosed((check) => withRevoked(h, 'tenant.companies', 'SELECT', check));
  });

  it('G1-34(c): the pool is unavailable', async () => {
    await failsClosed(async (check) => {
      poolDown = true;
      try {
        await check();
      } finally {
        poolDown = false;
      }
    });
  });

  it('G1-34(d): a blocked lookup is cut off by the 2 s statement timeout', async () => {
    await failsClosed(async (check) => {
      const lock = await holdRowLock(h, 'LOCK TABLE tenant.companies IN ACCESS EXCLUSIVE MODE');
      try {
        const began = performance.now();
        await check();
        const elapsed = performance.now() - began;
        expect(elapsed).toBeGreaterThanOrEqual(1_500);
        expect(elapsed).toBeLessThanOrEqual(4_000);
      } finally {
        await lock.release();
      }
    });
  }, 30_000);
});

describe('G1-35 a validly signed token for no company', () => {
  it('G1-35: 401 and no handler; the same token works once the company exists and the lifetime has passed', async () => {
    const short = await tenantApp(h, 200);
    const id = randomUUID();
    const token = companyTokens(id).ceo();
    const runs = h.kit.runs('context');
    const res = await get(short, CONTEXT_PROBE, token);
    expect([res.status, res.body.error?.code]).toEqual([401, 'UNAUTHENTICATED']);
    expect(h.kit.runs('context')).toBe(runs);
    await seedCompany(h, { id, name: 'Gate Late Ltd' });
    await pollUntil(async () => (await get(short, CONTEXT_PROBE, token)).status === 200, { timeoutMs: 2_000, label: 'the cached "no company" to expire' });
  });
});
