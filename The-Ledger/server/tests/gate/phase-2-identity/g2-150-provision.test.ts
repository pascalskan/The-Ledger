/**
 * G2-152 to G2-154: one company to an instance, through `provision`, on a database rebuilt from nothing. Spec: 5.8,
 * Phase 1 UC-01 (v0.8). G2-155 is the tenant module's own test.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { createLogCapture } from '../../support/log-capture.ts';
import { PROCESS_TEST_TIMEOUT_MS, pollUntil } from '../../support/latch.ts';
import { spawnCli } from '../../support/phase1/spawn-cli.ts';
import { lifecycle, provisionArgs, SCRIPT } from '../../support/phase1/tenant-script.ts';
import { written } from '../../support/phase1/tenant-db.ts';
import { ceoLines, outcomeLines, person, resultOf, scriptEnv, tenant, type ScriptRun } from '../../support/phase2/identity-script.ts';
import { rebuild } from '../../support/phase2/migrations.ts';

/** As an installation is: without the setting that lets a test database hold a second company. */
const real = (): Record<string, string> => {
  const { LEDGER_TEST_SECOND_COMPANY: _off, ...env } = scriptEnv();
  return env;
};

describe('one company to an instance', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(async () => {
    await h?.close();
  });

  const companies = async (): Promise<number> => (await h.ownerQuery<{ n: number }>('SELECT count(*)::int AS n FROM tenant.companies')).rows[0]!.n;
  const provision = (env = real()) => tenant(provisionArgs(), ceoLines(person()), env);
  const alreadyThere = (r: ScriptRun): void => {
    expect([r.code, r.stdout]).toEqual([3, '']);
    expect(outcomeLines(r).at(-1)).toEqual({ outcome: 'refused', code: 'COMPANY_EXISTS', message: expect.stringMatching(/^This system already holds a company\. /) });
  };

  it('G2-152: with a company active, suspended and terminated in turn, provision is COMPANY_EXISTS and writes nothing', async () => {
    await rebuild(h);
    expect(await companies()).toBe(0);
    const first = await provision();
    expect(first.code).toBe(0);
    const { companyId } = resultOf(first) as { companyId: string };
    for (const next of [null, 'suspend', 'terminate'] as const) {
      if (next !== null) await lifecycle(next, companyId);
      const before = await written(h);
      alreadyThere(await provision());
      expect(await written(h)).toEqual(before);
    }
  });

  // On the database the row above leaves, with its one company: no rebuild of its own.
  it('G2-154: with the second-company setting a second company is made; without it, COMPANY_EXISTS', async () => {
    if ((await companies()) === 0) expect((await provision()).code).toBe(0); // run by itself
    alreadyThere(await provision());
    expect((await provision(scriptEnv())).code).toBe(0);
    expect(await companies()).toBe(2);
  });

  // ---- 153 -------------------------------------------------------------------------------------------------------

  /** Holds any company's insert just before COMMIT, after every lock of the unit is taken, until the gate is opened. */
  const holdCommit = async (): Promise<void> => {
    // Any of these left in the database's public schema by an earlier run would make its CREATE fail.
    await h.ownerQuery('DROP TRIGGER IF EXISTS gate_slow_commit ON tenant.companies');
    await h.ownerQuery('DROP FUNCTION IF EXISTS public.gate_slow_commit()');
    await h.ownerQuery('DROP TABLE IF EXISTS public.gate_release');
    await h.ownerQuery('CREATE TABLE public.gate_release (open boolean)');
    await h.ownerQuery('GRANT SELECT ON public.gate_release TO ledger_app');
    await h.ownerQuery(
      `CREATE FUNCTION public.gate_slow_commit() RETURNS trigger LANGUAGE plpgsql AS $$
         BEGIN WHILE NOT EXISTS (SELECT 1 FROM public.gate_release) LOOP PERFORM pg_sleep(0.05); END LOOP; RETURN NULL; END $$`,
    );
    await h.ownerQuery(
      `CREATE CONSTRAINT TRIGGER gate_slow_commit AFTER INSERT ON tenant.companies DEFERRABLE INITIALLY DEFERRED
         FOR EACH ROW EXECUTE FUNCTION public.gate_slow_commit()`,
    );
  };
  const count = async (sql: string): Promise<number> => (await h.ownerQuery<{ n: number }>(sql)).rows[0]!.n;
  const sleeping = `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'PgSleep'`;
  const advisoryWaiters = `SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
      AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
  const spawned = () =>
    spawnCli({ script: SCRIPT, args: provisionArgs(), env: real(), capture: createLogCapture(), input: `${ceoLines(person()).join('\n')}\n` });

  const open = () => h.ownerQuery('INSERT INTO public.gate_release VALUES (true)');

  /** `first` held before COMMIT and `second` seen waiting; the gate is opened at once, or after the second has ended. */
  async function two(release: 'once it waits' | 'after it ends') {
    await rebuild(h);
    await holdCommit();
    try {
      const first = spawned();
      await pollUntil(async () => (await count(sleeping)) === 1, { timeoutMs: 40_000, intervalMs: 50, label: 'the first held before COMMIT' });
      const second = spawned();
      await pollUntil(async () => (await count(advisoryWaiters)) === 1, { timeoutMs: 40_000, intervalMs: 50, label: 'the second waiting on the advisory lock' });
      if (release === 'after it ends') await second;
      await open();
      const [a, b] = await Promise.all([first, second]);
      return { a, b };
    } finally {
      await open(); // whatever failed, the first is not left looping
      await h.ownerQuery('DROP FUNCTION IF EXISTS public.gate_slow_commit() CASCADE');
      await h.ownerQuery('DROP TABLE IF EXISTS public.gate_release');
    }
  }

  it('G2-153: the second of two runs waits on the advisory lock, then counts the first company', async () => {
    const { a, b } = await two('once it waits');
    expect(a.code).toBe(0);
    expect([b.code, b.stdout]).toEqual([3, '']);
    expect(b.stderr).toContain('"code":"COMPANY_EXISTS"');
    expect(await companies()).toBe(1);
  }, PROCESS_TEST_TIMEOUT_MS);

  it('G2-153: held past five seconds, the second exits 5', async () => {
    const { a, b } = await two('after it ends');
    expect(a.code).toBe(0);
    expect([b.code, b.stdout]).toEqual([5, '']);
    expect(b.stderr).toContain('"code":"SERVICE_BUSY"');
    expect(await companies()).toBe(1);
  }, PROCESS_TEST_TIMEOUT_MS);
});
