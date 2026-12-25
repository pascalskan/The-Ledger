/**
 * G1-32(b)(c) and G1-36(b): the staleness bound on the real clock, and isolation (spec 9.7, 5.6).
 * G1-36(a) is in g1-36a-single-flight; (c) and (d), and G1-32(a) are the platform's alone and are in g1-32-36-78-config-and-cache.
 */
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { companyTokens, ensureGatePlans } from '../../support/companies.ts';
import { pollUntil } from '../../support/latch.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { CONTEXT_PROBE, databaseNow, expectClosed, get, tenantApp } from '../../support/phase1/tenant-app.ts';
import { lifecycle } from '../../support/phase1/tenant-script.ts';

let h: Harness;
let atZero: Express;
let atThreeHundred: Express;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
  atZero = await tenantApp(h, 0);
  atThreeHundred = await tenantApp(h, 300);
});

afterAll(async () => {
  await h?.close();
});

const runs = () => h.kit.runs('context');
const LIFETIME = 300;
const SLACK = 150;

/**
 * Calls run without a break from before the command until 1.5 s after the change, so the cache is warm when it commits.
 * The change time is the company's `status_changed_at` (the start of the transaction, so a little before the commit:
 * strict, and covered by the slack). Every time is the database's.
 */
async function observe(app: Express, companyId: string, command: 'suspend' | 'reactivate'): Promise<void> {
  const token = companyTokens(companyId).ceo();
  const was = command === 'suspend' ? 200 : 403;
  const now = command === 'suspend' ? 403 : 200;
  const records: Array<{ began: number; status: number; ran: number }> = [];
  let stopAt = Number.POSITIVE_INFINITY;
  const calling = (async () => {
    for (;;) {
      const began = await databaseNow(h);
      if (began > stopAt) return;
      const before = runs();
      const res = await get(app, CONTEXT_PROBE, token);
      records.push({ began, status: res.status, ran: runs() - before });
    }
  })();
  calling.catch(() => undefined);
  let started: number;
  let changedAt: number;
  try {
    await pollUntil(async () => records.length >= 3, { label: 'the warm-up calls' });
    started = await databaseNow(h);
    await lifecycle(command, companyId);
    const row = await h.ownerQuery<{ ms: string }>(
      'SELECT (extract(epoch FROM status_changed_at) * 1000)::text AS ms FROM tenant.companies WHERE company_id = $1',
      [companyId],
    );
    changedAt = Number(row.rows[0]!.ms);
    stopAt = changedAt + 1_500;
  } catch (error) {
    stopAt = 0;
    throw error;
  }
  await calling;
  // The old answer was still being served after the command began, so the cache was in use.
  expect(records.some((r) => r.began > started && r.status === was)).toBe(true);
  const after = records.filter((r) => r.began > changedAt + LIFETIME + SLACK);
  expect(after.length).toBeGreaterThan(0);
  expect(after.filter((r) => r.status !== now || r.ran !== (now === 200 ? 1 : 0))).toEqual([]);
}

describe('G1-32 the staleness bound, real clock', () => {
  it('G1-32(b): at 0 the first call after the commit is refused', async () => {
    const companyId = await freshCompany(h);
    const token = companyTokens(companyId).ceo();
    expect((await get(atZero, CONTEXT_PROBE, token)).status).toBe(200);
    await lifecycle('suspend', companyId);
    expectClosed(await get(atZero, CONTEXT_PROBE, token), 'TENANT_SUSPENDED');
  });

  it('G1-32(b): at 300, no call later than the change + 450 ms passes', async () => {
    await observe(atThreeHundred, await freshCompany(h), 'suspend');
  });

  it('G1-32(c): reactivation at 0 is seen by the next call', async () => {
    const companyId = await freshCompany(h, { status: 'suspended' });
    const token = companyTokens(companyId).ceo();
    expectClosed(await get(atZero, CONTEXT_PROBE, token), 'TENANT_SUSPENDED');
    await lifecycle('reactivate', companyId);
    expect((await get(atZero, CONTEXT_PROBE, token)).status).toBe(200);
  });

  it('G1-32(c): at 300, no call later than the reactivation + 450 ms is refused', async () => {
    await observe(atThreeHundred, await freshCompany(h, { status: 'suspended' }), 'reactivate');
  });
});

describe('G1-36(b) isolation', () => {
  it('G1-36(b): suspending one company does not touch another, both cached', async () => {
    const app = await tenantApp(h, 5_000);
    const a = await freshCompany(h);
    const b = companyTokens(await freshCompany(h)).ceo();
    expect((await get(app, CONTEXT_PROBE, companyTokens(a).ceo())).status).toBe(200);
    expect((await get(app, CONTEXT_PROBE, b)).status).toBe(200);
    await lifecycle('suspend', a);
    expect((await get(app, CONTEXT_PROBE, b)).status).toBe(200);
    expectClosed(await get(await tenantApp(h, 0), CONTEXT_PROBE, companyTokens(a).ceo()), 'TENANT_SUSPENDED');
  });
});
