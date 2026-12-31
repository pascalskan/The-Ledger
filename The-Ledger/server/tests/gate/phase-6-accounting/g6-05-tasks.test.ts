/** G6-05 to G6-08: the platform's periodic tasks (PHASE-6-accounting-integration.md 4.1), on the real worker. */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { bounded, CYCLE_BOUND_MS, Latch, pollUntil } from '../../support/latch.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { spyOnPgConstructors } from '../../support/pg-spy.ts';
import { startTasks, taskModule, unit, type Job, type Task } from '../../support/phase6/tasks.ts';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

const releases: Latch[] = [];
const workers: Array<{ stop(): Promise<void> }> = [];
afterEach(async () => {
  for (const latch of releases.splice(0)) latch.release();
  for (const worker of workers.splice(0)) await bounded(worker.stop(), CYCLE_BOUND_MS, 'worker stop').catch(() => undefined);
});
const latch = () => {
  const made = new Latch({ boundMs: CYCLE_BOUND_MS });
  releases.push(made);
  return made;
};
async function started(tasks: Task[], more = {}, options: { startLoop?: boolean } = {}) {
  const made = await startTasks([taskModule('gate_tasks', tasks, more)], options);
  expect(made.exits).toEqual([]);
  let stopped: Promise<void> | undefined;
  const stop = () => (stopped ??= made.running!.stop());
  workers.push({ stop });
  return { ...made, stop };
}
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rows = async <T>(job: Job, query: ReturnType<typeof sql>): Promise<T[]> =>
  unit(job, async (uow) => (await uow.tx.execute(query)).rows as T[]);

describe('G6-05 a task’s units, context and companies', () => {
  it('G6-05: every active company and no suspended one, a system context of the task, short units, none around `run`', async () => {
    const active = await freshCompany(h);
    const suspended = await freshCompany(h, { status: 'suspended' });
    const seen: string[] = [];
    const contexts: unknown[] = [];
    const inUnit: unknown[] = [];
    const hold = latch();
    const failures: unknown[] = [];
    const { running } = await started([{
      name: 'gate_tasks.look',
      everyMs: 60_000,
      run: async (job) => {
        seen.push(job.companyId);
        if (job.companyId !== active || contexts.length > 0) return;
        const { companyId, actor, causation } = job.context;
        contexts.push({ companyId, actor, causation });
        try {
          inUnit.push(...await rows(job, sql`SELECT current_setting('app.company_id') AS company, current_setting('lock_timeout') AS lock`));
        } catch (error) {
          failures.push(error);
        }
        await hold.wait();
      },
    }], {}, { startLoop: false });
    const first = running!.tasks.runOnce('gate_tasks.look');
    await bounded(hold.reached, CYCLE_BOUND_MS, 'the task reached the company');
    // With `run` held and no unit of its own open, no worker transaction stays open. One that wraps `run` would.
    const open = async () => (await h.ownerQuery<{ key: string }>(
      `SELECT pid || ' ' || xact_start AS key FROM pg_stat_activity
        WHERE datname = current_database() AND usename = 'ledger_worker' AND state LIKE 'idle in transaction%'`)).rows.map((r) => r.key);
    let stayed = await open();
    for (let i = 0; i < 10; i += 1) {
      await settle(30);
      const now = await open();
      stayed = stayed.filter((key) => now.includes(key));
    }
    expect(stayed).toEqual([]);
    hold.release();
    const passes = [await bounded(first, CYCLE_BOUND_MS, 'first pass'), await bounded(running!.tasks.runOnce('gate_tasks.look'), CYCLE_BOUND_MS, 'second pass')];
    expect(failures).toEqual([]);
    for (const pass of passes) {
      expect([pass.ran.includes(active as never), pass.ran.includes(suspended as never), pass.failed]).toEqual([true, false, []]);
      expect(new Set(pass.ran).size).toBe(pass.ran.length);
    }
    expect(seen).toEqual(passes.flatMap((pass) => pass.ran));
    expect(contexts).toEqual([{ companyId: active, actor: { kind: 'system', component: 'gate_tasks.look' }, causation: null }]);
    expect(inUnit).toEqual([{ company: active, lock: '5s' }]);
  });
});

describe('G6-06 a failing and a slow task, and stop', () => {
  it('G6-06: a task runs when its interval has passed, not sooner', async () => {
    const company = await freshCompany(h);
    let often = 0;
    let seldom = 0;
    await started([
      { name: 'gate_tasks.often', everyMs: 10, run: async (job) => { if (job.companyId === company) often += 1; } },
      { name: 'gate_tasks.seldom', everyMs: 600_000, run: async (job) => { if (job.companyId === company) seldom += 1; } },
    ]);
    await pollUntil(async () => often >= 5 && seldom >= 1, { timeoutMs: CYCLE_BOUND_MS, label: 'five rounds of the short interval' });
    expect(seldom).toBe(1);
  });

  it('G6-06: a task that throws is logged and runs again, and the others go on', async () => {
    const company = await freshCompany(h);
    let thrown = 0;
    let other = 0;
    const { capture } = await started([
      { name: 'gate_tasks.throws', everyMs: 20, run: async (job) => { if (job.companyId === company) { thrown += 1; throw new Error('gate: thrown by the task'); } } },
      { name: 'gate_tasks.other', everyMs: 20, run: async (job) => { if (job.companyId === company) other += 1; } },
    ]);
    await pollUntil(async () => thrown >= 3 && other >= 3, { timeoutMs: CYCLE_BOUND_MS, label: 'both kept running' });
    expect(JSON.stringify(capture.atLevel('ERROR'))).toContain('gate_tasks.throws');
  });

  it('G6-06: nothing runs beside or over a held run, and stop waits for it and starts nothing new', async () => {
    const company = await freshCompany(h);
    const hold = latch();
    let running = 0;
    let most = 0;
    let starts = 0;
    let signal: AbortSignal | undefined;
    const finished: string[] = [];
    const counted = (name: string): Task => ({
      name,
      everyMs: 10,
      run: async (job) => {
        starts += 1;
        running += 1;
        most = Math.max(most, running);
        try {
          if (name === 'gate_tasks.slow' && job.companyId === company && signal === undefined) {
            signal = job.stopSignal;
            await hold.wait();
            // the step in hand can still use the database after stop() was asked
            finished.push(...(await rows<{ ok: string }>(job, sql`SELECT 'yes' AS ok`)).map((r) => r.ok));
          }
        } finally {
          running -= 1;
        }
      },
    });
    const { stop } = await started([counted('gate_tasks.slow'), counted('gate_tasks.fast')]);
    await bounded(hold.reached, CYCLE_BOUND_MS, 'the slow run');
    const before = starts;
    await settle(200);
    expect(starts).toBe(before);
    expect(signal!.aborted).toBe(false);
    let done = false;
    const stopping = stop().then(() => { done = true; });
    await settle(200);
    expect([done, signal!.aborted]).toEqual([false, true]);
    hold.release();
    await bounded(stopping, CYCLE_BOUND_MS, 'stop');
    expect(finished).toEqual(['yes']);
    expect([starts, most]).toEqual([before, 1]);
    await settle(100);
    expect(starts).toBe(before);
  });
});

describe('G6-07 the outbox and a task both holding connections', () => {
  it('G6-07: the worker makes one pool, of 3', async () => {
    const spy = spyOnPgConstructors();
    try {
      await started([{ name: 'gate_tasks.idle', everyMs: 1000, run: async () => undefined }]);
      // only `max` is read: the options also hold the connection string
      expect(spy.poolCalls.map((options) => (options as { max?: number }).max)).toEqual([3]);
    } finally {
      spy.restore();
    }
  });

  it('G6-07: a subscriber and a task each hold a unit at once, nothing waits for ever, and the worker takes at most 3', async () => {
    const company = await freshCompany(h);
    const inTask = latch();
    const inSubscriber = latch();
    const delivered: string[] = [];
    const connections = async () => (await h.ownerQuery<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND usename = 'ledger_worker'`)).rows[0]!.n;
    const before = await connections();
    let done = false;
    let most = 0;
    await started([{
      name: 'gate_tasks.holds',
      everyMs: 20,
      run: async (job) => {
        if (job.companyId !== company || done) return;
        done = true;
        await unit(job, async (uow) => {
          await uow.events.record({ eventType: 'GateTaskTold', sourceObjectType: 'probe', sourceObjectId: randomUUID(), payload: {} });
        });
        await unit(job, async (uow) => {
          await uow.tx.execute(sql`SELECT 1`);
          await inTask.wait();
        });
      },
    }], {
      producesEvents: [{ type: 'GateTaskTold', jobRequired: false }],
      subscribers: () => [{
        name: 'gate_tasks.told', eventTypes: ['GateTaskTold'], tenantStatusPolicy: 'any',
        handle: async (event: { eventId: string }) => {
          await inSubscriber.wait();
          delivered.push(event.eventId);
        },
      }],
    });
    await bounded(Promise.all([inTask.reached, inSubscriber.reached]), CYCLE_BOUND_MS, 'both hold a unit');
    most = await connections() - before;
    expect(most).toBeGreaterThanOrEqual(2);
    expect(most).toBeLessThanOrEqual(3);
    inSubscriber.release();
    // the delivery finishes while the task still holds its connection
    await pollUntil(async () => delivered.length === 1, { timeoutMs: CYCLE_BOUND_MS, label: 'delivered beside the held task' });
    await pollUntil(
      async () => (await h.ownerQuery(`SELECT 1 FROM intelligence.event_outbox WHERE company_id = $1 AND event_type = 'GateTaskTold' AND status = 'delivered'`, [company])).rows.length === 1,
      { timeoutMs: CYCLE_BOUND_MS, label: 'the delivery recorded' },
    );
    inTask.release();
  });
});

describe('G6-08 a registration that must be refused', () => {
  const run = async () => undefined;
  const good: Task = { name: 'gate_tasks.good', everyMs: 1000, run };

  it('G6-08 (control): a good registration starts', async () => {
    const made = await started([good]);
    expect(made.exits).toEqual([]);
  });

  it.each([
    ['two tasks of one name in one module', [taskModule('gate_tasks', [good, good])]],
    ['two tasks of one name in two modules', [taskModule('gate_tasks', [good]), taskModule('gate_more', [good])]],
    ['no interval', [taskModule('gate_tasks', [{ name: 'gate_tasks.bad', run }])]],
    ['an interval of 0', [taskModule('gate_tasks', [{ ...good, everyMs: 0 }])]],
    ['a negative interval', [taskModule('gate_tasks', [{ ...good, everyMs: -5 }])]],
    ['an interval that is no number', [taskModule('gate_tasks', [{ ...good, everyMs: Number.NaN }])]],
  ])('G6-08: %s stops the start-up with one FATAL line', async (_label, modules) => {
    const made = await startTasks(modules);
    if (made.running) workers.push(made.running);
    expect([made.running === undefined, made.exits]).toEqual([true, [1]]);
    expect(made.capture.atLevel('FATAL')).toHaveLength(1);
  });
});
