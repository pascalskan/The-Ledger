/**
 * G1-59: each exit code 0 to 5 from the real CLI, the fixed line for each case of the table of spec 5.4, a repeat
 * that writes nothing, and a `show` that writes nothing.
 */
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { ensureGatePlans } from '../../support/companies.ts';
import { PROCESS_START_BOUND_MS, PROCESS_TEST_TIMEOUT_MS } from '../../support/latch.ts';
import { createLogCapture } from '../../support/log-capture.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { holdRowLock, waitForLockWaiters } from '../../support/phase1/race.ts';
import { withRevoked } from '../../support/phase1/revoke.ts';
import { startCli } from '../../support/phase1/spawn-cli.ts';
import { companyState, scriptEnv, written } from '../../support/phase1/tenant-db.ts';
import {
  assertRefused,
  lifecycleArgs,
  outcomeLines,
  provisionArgs,
  resultOf,
  runTenant,
  SCRIPT,
  SHOW_KEYS,
  spawnTenant,
  STARTED,
  type LineCode,
  type ScriptRun,
} from '../../support/phase1/tenant-script.ts';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
});
afterAll(async () => {
  await h?.close();
});

/** Runs, and checks that nothing was written anywhere and the company (if any) is as it was. */
async function unchanged(run: () => Promise<ScriptRun>, company?: string): Promise<ScriptRun> {
  const counts = await written(h);
  const before = company === undefined ? undefined : await companyState(h, company);
  const r = await run();
  expect(await written(h)).toEqual(counts);
  if (company !== undefined) expect(await companyState(h, company)).toEqual(before);
  return r;
}

/** A port on which nothing listens. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  await new Promise((done) => server.close(done));
  return port;
}

const set = (args: string[], option: string, value: string) => args.map((a, i) => (args[i - 1] === option ? value : a));

describe('G1-59 exit codes of the real CLI', () => {
  it('G1-59: 0, success; show writes nothing and prints exactly the UC-12 fields', async () => {
    const company = await freshCompany(h);
    const r = await unchanged(() => spawnTenant(['show', '--company', company]), company);
    expect({ exit: r.code, secretHits: r.secretHits }).toEqual({ exit: 0, secretHits: 0 });
    expect(Object.keys(resultOf(r)).sort()).toEqual([...SHOW_KEYS].sort());
    expect(outcomeLines(r)).toEqual([]);
    const row = (await companyState(h, company)).company!;
    const shown = resultOf(r) as Record<string, string | null>;
    expect(shown).toMatchObject({ companyId: company, status: row.status, isDemo: row.is_demo, lifecycleVersion: row.lifecycle_version, planCode: 'standard', terminatedAt: null });
    expect(Math.abs(Date.parse(shown.statusChangedAt!) - Date.parse(row.status_changed_at))).toBeLessThanOrEqual(1);
  }, PROCESS_TEST_TIMEOUT_MS);

  it('G1-59: 1, an unknown option', async () => {
    const company = await freshCompany(h);
    const r = await unchanged(() => spawnTenant([...lifecycleArgs('suspend', company), '--force', 'yes']), company);
    assertRefused(r, 'USAGE_ERROR');
  }, PROCESS_TEST_TIMEOUT_MS);

  it('G1-59: 2, a database nobody can reach', async () => {
    const env = { ...scriptEnv(), LEDGER_APP_DATABASE_URL: `postgresql://ledger_app:gate-fake-password@127.0.0.1:${await closedPort()}/gate` };
    assertRefused(await unchanged(() => spawnTenant(provisionArgs(), env)), 'STARTUP_FAILED');
  }, PROCESS_TEST_TIMEOUT_MS);

  it('G1-59: 3, an invalid transition; repeating a successful suspend exits 3 and writes nothing', async () => {
    const company = await freshCompany(h);
    expect((await spawnTenant(lifecycleArgs('suspend', company))).code).toBe(0);
    assertRefused(await unchanged(() => spawnTenant(lifecycleArgs('suspend', company)), company), 'INVALID_TENANT_TRANSITION');
  }, PROCESS_TEST_TIMEOUT_MS);

  it('G1-59: 4, a forced unexpected error', async () => {
    const company = await freshCompany(h);
    const r = await withRevoked(h, 'audit.audit_entries', 'INSERT', () => unchanged(() => spawnTenant(lifecycleArgs('suspend', company)), company));
    assertRefused(r, 'INTERNAL_ERROR');
    expect((await spawnTenant(lifecycleArgs('suspend', company))).code).toBe(0); // control: privilege restored
  }, PROCESS_TEST_TIMEOUT_MS);

  it('G1-59: 4, an unhandled rejection: one FATAL log line, no outcome line', async () => {
    const company = await freshCompany(h);
    const lock = await holdRowLock(h, 'SELECT company_id FROM tenant.companies WHERE company_id = $1 FOR UPDATE', [company]);
    try {
      const r = await unchanged(async () => {
        const result = await startCli({ script: SCRIPT, args: lifecycleArgs('suspend', company), env: scriptEnv(), capture: createLogCapture(), forceRejection: true }).done;
        return { ...result, code: result.code ?? -1 };
      }, company);
      expect({ exit: r.code, stdout: r.stdout, secretHits: r.secretHits }).toEqual({ exit: 4, stdout: '', secretHits: 0 });
      expect(outcomeLines(r)).toEqual([]);
      expect(r.stderr.split('\n').filter((line) => line.includes('"FATAL"')).length).toBe(1);
    } finally {
      await lock.release();
    }
  }, PROCESS_TEST_TIMEOUT_MS);

  it('G1-59: 5, a company row held for more than 5 s: busy after 4.5 to 6.5 s, nothing written', async () => {
    const company = await freshCompany(h);
    const lock = await holdRowLock(h, 'SELECT company_id FROM tenant.companies WHERE company_id = $1 FOR UPDATE', [company]);
    try {
      let waited = 0;
      const r = await unchanged(async () => {
        const running = startCli({ script: SCRIPT, args: lifecycleArgs('suspend', company), env: scriptEnv(), capture: createLogCapture() });
        await waitForLockWaiters(h, 1, { timeoutMs: PROCESS_START_BOUND_MS });
        const from = performance.now(); // from the wait, not from the spawn: tsx takes its own time to start
        const result = await running.done;
        waited = performance.now() - from;
        return { ...result, code: result.code ?? -1 };
      }, company);
      assertRefused(r, 'SERVICE_BUSY');
      expect(waited).toBeGreaterThan(4500);
      expect(waited).toBeLessThan(6500);
    } finally {
      await lock.release();
    }
  }, PROCESS_TEST_TIMEOUT_MS);
});

type Case = [string, LineCode, string | undefined, 'active' | 'suspended' | 'terminated', (company: string) => string[]];
const CASES: Case[] = [
  ['an unknown command', 'USAGE_ERROR', undefined, 'active', () => ['delete']],
  ['a missing option', 'USAGE_ERROR', '--operator', 'active', (c) => ['suspend', '--company', c, '--reason', 'x']],
  ['a company that is not a UUID', 'USAGE_ERROR', '--company', 'active', () => lifecycleArgs('suspend', 'nope')],
  ['an empty name', 'VALIDATION_ERROR', '--name', 'active', () => provisionArgs({ name: '' })],
  ['a malformed plan code', 'VALIDATION_ERROR', '--plan', 'active', () => provisionArgs({ plan: 'No Such Plan!' })],
  ['a currency that is none', 'VALIDATION_ERROR', '--currency', 'active', () => provisionArgs({ currency: 'gbp1' })],
  ['an empty reason', 'VALIDATION_ERROR', '--reason', 'active', (c) => lifecycleArgs('suspend', c, '')],
  ['an empty operator', 'VALIDATION_ERROR', '--operator', 'active', (c) => set(lifecycleArgs('suspend', c), '--operator', '')],
  ['an unknown company', 'NOT_FOUND', undefined, 'active', () => lifecycleArgs('suspend', randomUUID())],
  ['show of an unknown company', 'NOT_FOUND', undefined, 'active', () => ['show', '--company', randomUUID()]],
  ['a reactivate of an active company', 'INVALID_TENANT_TRANSITION', undefined, 'active', (c) => lifecycleArgs('reactivate', c)],
  ['a suspend of a terminated company', 'INVALID_TENANT_TRANSITION', undefined, 'terminated', (c) => lifecycleArgs('suspend', c)],
  ['a plan change on a terminated company', 'TENANT_TERMINATED', undefined, 'terminated', (c) => lifecycleArgs('change-plan', c)],
  ['an unknown plan', 'PLAN_NOT_FOUND', undefined, 'active', (c) => set(lifecycleArgs('change-plan', c), '--plan', 'gate_no_plan')],
  ['an inactive plan', 'PLAN_NOT_ASSIGNABLE', undefined, 'active', (c) => set(lifecycleArgs('change-plan', c), '--plan', 'gate_plan_inactive')],
  ['the plan it already has', 'SAME_PLAN', undefined, 'active', (c) => set(lifecycleArgs('change-plan', c), '--plan', 'standard')],
  ['a wrong confirmation', 'CONFIRMATION_MISMATCH', undefined, 'active', (c) => set(lifecycleArgs('terminate', c), '--confirm', randomUUID())],
];
// FORBIDDEN cannot be provoked from the command line: the script's own context is the administrator's (G1-23).

describe('G1-59 the fixed line, code and option of each case', () => {
  it.each(CASES)('G1-59: %s is %s', async (_what, code, option, status, args) => {
    const company = await freshCompany(h, { status });
    assertRefused(await unchanged(() => runTenant(args(company)), company), code, option);
  });

  it.each([
    ['an unknown plan', 'PLAN_NOT_FOUND', 'gate_no_plan'],
    ['an inactive plan', 'PLAN_NOT_ASSIGNABLE', 'gate_plan_inactive'],
  ] as const)('G1-59: provision with %s prints the started line, then %s', async (_what, code, plan) => {
    assertRefused(await unchanged(() => runTenant(provisionArgs({ plan }))), code, undefined, [STARTED]);
  });
});
