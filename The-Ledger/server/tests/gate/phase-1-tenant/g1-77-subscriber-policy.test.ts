/**
 * G1-77(c)-(g): the tenant status policy for subscribers (spec 5.8, 9.7; PA-06). The status comes from a test-side
 * binding that reads `tenant.companies` (support/phase1/status-binding.ts). (a) and (b), a suspended and a terminated
 * company, need the tenant module.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Subscriber } from '../../../platform/index.ts';
import { buildRegistries, createLogger, startWorker, type ModuleRegistration } from '../../../platform/testing/index.ts';
import { createHarness, type Harness, type TestWorker } from '../../support/harness.ts';
import { pollUntil } from '../../support/latch.ts';
import { createLogCapture } from '../../support/log-capture.ts';
import { drainOutbox, outboxRow } from '../../support/outbox-helpers.ts';
import { PROBE_EVENT_TYPES, PROBE_MODULES, PROBE_SUBSCRIBERS, userAuthorityStub } from '../../support/probe-modules.ts';
import { workerEnv } from '../../support/test-env.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { createPolicyWatch, POLICY_SUBSCRIBERS, type PolicyWatch } from '../../support/phase1/probe-modules.ts';
import { holdRowLock } from '../../support/phase1/race.ts';
import { withRevoked } from '../../support/phase1/revoke.ts';
import { statusBinding } from '../../support/phase1/status-binding.ts';

let h: Harness;
let policy: PolicyWatch;
let worker: TestWorker | undefined;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});

beforeEach(async () => {
  await worker?.stop();
  worker = undefined;
  h.kit.reset();
  policy = createPolicyWatch();
  await drainOutbox(h);
});

afterAll(async () => {
  await h?.close();
});

const modules = (): ModuleRegistration[] => [...h.kit.modules, statusBinding, userAuthorityStub, policy.module];
const ANY_SUBSCRIBERS = [PROBE_SUBSCRIBERS.one, PROBE_SUBSCRIBERS.two, POLICY_SUBSCRIBERS.any].sort();
const EVERY_SUBSCRIBER = [...ANY_SUBSCRIBERS, POLICY_SUBSCRIBERS.activeOnly].sort();

/** One pending probe event for a new active company. */
async function commit(): Promise<string> {
  const companyId = await freshCompany(h);
  return h.run(PROBE_MODULES.alpha, h.userContext({ companyId }), (uow) =>
    uow.events.record({ eventType: PROBE_EVENT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: randomUUID(), payload: { n: 1 } }),
  );
}

const row = async (eventId: string) => (await outboxRow(h, eventId))!;
const delivered = async (eventId: string) => [...(await row(eventId)).delivered_subscribers].sort();
const calls = (subscriber: string, eventId: string) => policy.calls.filter((c) => c.subscriber === subscriber && c.eventId === eventId).length;
const makeDue = (eventId: string) => h.ownerQuery(`UPDATE intelligence.event_outbox SET next_attempt_at = now() WHERE event_id = $1`, [eventId]);
const boundWarnings = () => h.logs.atLevel('WARN').filter((l) => String(l.message).startsWith('Infrastructure failures no longer free'));

describe('G1-77(c), (e), (f): the policy is required, and so is the port', () => {
  it.each([
    ['without a policy', {}],
    ["with 'active'", { tenantStatusPolicy: 'active' }],
  ])('G1-77(c): a registration %s is refused at start-up, naming the subscriber', (_what, extra) => {
    const bad: ModuleRegistration = {
      name: 'gate_bad_policy',
      subscribers: () => [{ name: 'gate_bad_policy.sub', eventTypes: [PROBE_EVENT_TYPES.plain], handle: async () => undefined, ...extra } as unknown as Subscriber],
    };
    const build = (module: ModuleRegistration) => () =>
      buildRegistries({
        modules: [...modules(), module],
        process: 'worker',
        pool: h.pools.worker,
        logger: createLogger({ service: 'worker', level: 'debug', destination: createLogCapture().destination }),
        nodeEnv: 'test',
      });
    // control: the same registration with a policy builds
    const good: ModuleRegistration = {
      name: 'gate_bad_policy',
      subscribers: () => [{ name: 'gate_bad_policy.sub', eventTypes: [PROBE_EVENT_TYPES.plain], handle: async () => undefined, tenantStatusPolicy: 'any' }],
    };
    expect(build(good)).not.toThrow();
    expect(build(bad)).toThrow(/gate_bad_policy\.sub/);
  });

  it('G1-77(e): a registration without the field does not type-check', () => {
    const fields = { name: 'gate_typed.sub', eventTypes: [PROBE_EVENT_TYPES.plain], handle: async () => undefined };
    const complete: Subscriber = { ...fields, tenantStatusPolicy: 'any' };
    // @ts-expect-error G1-77(e): tenantStatusPolicy is required, so `npm run check` fails if this ever compiles.
    const missing: Subscriber = { ...fields };
    expect([complete.name, missing.name]).toEqual(['gate_typed.sub', 'gate_typed.sub']);
  });

  it('G1-77(f): the worker refuses to start without the port binding, with one FATAL line naming it', async () => {
    const start = async (list: ModuleRegistration[]) => {
      const capture = createLogCapture();
      const exits: number[] = [];
      const running = await startWorker({
        modules: list,
        env: workerEnv(),
        loadOptions: { loadDotEnv: false },
        logger: createLogger({ service: 'worker', level: 'debug', destination: capture.destination }),
        exit: (code) => void exits.push(code),
        installRunner: () => undefined,
        registerCrashHandlers: () => undefined,
        handleSignals: false,
        startLoop: false,
      });
      return { running, exits, fatal: capture.atLevel('FATAL') };
    };
    const without = await start([...h.kit.modules]); // no withPlatformStubs: it would add the binding back
    expect(without.running).toBeUndefined();
    expect(without.exits).toEqual([1]);
    expect(without.fatal.length).toBe(1);
    expect(JSON.stringify(without.fatal[0])).toContain('platform.tenantStatus');

    const bound = await start([...h.kit.modules, statusBinding, userAuthorityStub]); // control
    expect(bound.exits).toEqual([]);
    await bound.running!.stop();
  });
});

describe('G1-77(d), (g): a failed status read is never a skip', () => {
  /** One poll in which the status read is blocked on the table lock and its backend is then killed. */
  async function killedRead(testWorker: TestWorker): Promise<void> {
    const lock = await holdRowLock(h, 'LOCK TABLE tenant.companies IN ACCESS EXCLUSIVE MODE');
    const run = testWorker.worker.runOnce().then(() => 'completed', () => 'threw');
    try {
      await pollUntil(
        async () =>
          (await h.ownerQuery(
            `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
              WHERE datname = current_database() AND usename = 'ledger_worker' AND wait_event_type = 'Lock' AND query ILIKE '%tenant.companies%'`,
          )).rowCount! > 0,
        { timeoutMs: 1_800, label: 'the status read blocked on the lock' },
      );
    } finally {
      await lock.release();
    }
    expect(await run).toBe('threw');
  }

  it('G1-77(d1): a killed connection releases the row uncounted up to the bound, then counts; success resets it', async () => {
    const eventId = await commit();
    worker = await h.createTestWorker({ modules: modules(), settings: { maxInfraReleases: 2 } });
    h.logs.clear();
    for (let i = 0; i < 2; i += 1) {
      await killedRead(worker);
      expect(await row(eventId)).toMatchObject({ status: 'pending', retry_count: 0, locked_by: null, delivered_subscribers: [] });
    }
    expect(policy.calls).toEqual([]);
    expect(boundWarnings()).toEqual([]);

    await killedRead(worker).catch(() => undefined); // the third is counted, so runOnce need not throw
    expect(await row(eventId)).toMatchObject({ status: 'failed', retry_count: 1 });
    expect(await delivered(eventId)).toEqual(ANY_SUBSCRIBERS);
    expect(calls(POLICY_SUBSCRIBERS.activeOnly, eventId)).toBe(0);
    expect(boundWarnings().length).toBe(1);

    await makeDue(eventId);
    await worker.worker.runOnce();
    expect(await row(eventId)).toMatchObject({ status: 'delivered', retry_count: 1 });
    expect(await delivered(eventId)).toEqual(EVERY_SUBSCRIBER);
    expect(calls(POLICY_SUBSCRIBERS.activeOnly, eventId)).toBe(1);

    // The delivery reset the count: the same event, put back by the owner, is released free again.
    await h.ownerQuery(
      `UPDATE intelligence.event_outbox SET status = 'pending', delivered_at = NULL, delivered_subscribers = '{}', next_attempt_at = now() WHERE event_id = $1`,
      [eventId],
    );
    await killedRead(worker);
    expect(await row(eventId)).toMatchObject({ status: 'failed', retry_count: 1, locked_by: null }); // a counted one would read 2
  });

  it('G1-77(d2): a refused read is a counted attempt; restoring the grant delivers', async () => {
    const eventId = await commit();
    worker = await h.createTestWorker({ modules: modules(), settings: { baseBackoffMs: 60_000 } }); // long: the retry cannot fall due by itself
    await withRevoked(h, 'tenant.companies', 'SELECT', () => worker!.worker.runOnce());
    const failed = await row(eventId);
    expect(failed).toMatchObject({ status: 'failed', retry_count: 1 });
    expect(failed.last_error).toContain('42501');
    // "with backoff": it is not due again at once
    expect((await h.ownerQuery<{ later: boolean }>('SELECT next_attempt_at > now() AS later FROM intelligence.event_outbox WHERE event_id = $1', [eventId])).rows[0]!.later).toBe(true);
    expect(await delivered(eventId)).toEqual(ANY_SUBSCRIBERS);
    expect(calls(POLICY_SUBSCRIBERS.activeOnly, eventId)).toBe(0);

    await makeDue(eventId);
    await worker.worker.runOnce();
    expect(await row(eventId)).toMatchObject({ status: 'delivered', retry_count: 1 });
    expect(await delivered(eventId)).toEqual(EVERY_SUBSCRIBER);
    for (const name of [POLICY_SUBSCRIBERS.activeOnly, POLICY_SUBSCRIBERS.any]) expect(calls(name, eventId)).toBe(1);
  });

  it('G1-77(d2): a read that stays refused is dead-lettered after the maximum attempts', async () => {
    const eventId = await commit();
    worker = await h.createTestWorker({ modules: modules(), settings: { maxAttempts: 2, baseBackoffMs: 60_000 } });
    await withRevoked(h, 'tenant.companies', 'SELECT', async () => {
      await worker!.worker.runOnce();
      await makeDue(eventId);
      await worker!.worker.runOnce();
    });
    expect(await row(eventId)).toMatchObject({ status: 'dead_lettered', retry_count: 2 });
    expect(calls(POLICY_SUBSCRIBERS.activeOnly, eventId)).toBe(0);
  });

  it("G1-77(g): a subscriber's own 57P01, after a successful read, is a counted failure", async () => {
    const eventId = await commit();
    worker = await h.createTestWorker({ modules: modules(), settings: { baseBackoffMs: 60_000 } });
    policy.on(POLICY_SUBSCRIBERS.any, async () => {
      throw Object.assign(new Error('gate: the subscriber failed'), { code: '57P01' });
    });
    await worker.worker.runOnce();
    expect(await row(eventId)).toMatchObject({ status: 'failed', retry_count: 1 });
    expect(await delivered(eventId)).toEqual(EVERY_SUBSCRIBER.filter((n) => n !== POLICY_SUBSCRIBERS.any));
    expect(calls(POLICY_SUBSCRIBERS.activeOnly, eventId)).toBe(1);
  });
});
