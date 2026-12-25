/**
 * G1-26 and G1-27: concurrent lifecycle commands (spec 9.6; INV-2). The spec says "company A"; 9.1 forbids a
 * lifecycle change on a shared company, so every run uses a fresh one. Locks are held and latches order the units.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { bounded, Latch } from '../../support/latch.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { LifecycleProjection } from '../../support/phase1/probe-modules.ts';
import { holdRowLock, seededRuns, waitForLockWaiters } from '../../support/phase1/race.ts';
import { companyState, errorName, openAdmin, operator } from '../../support/phase1/tenant-db.ts';

let h: Harness;
let session: Awaited<ReturnType<typeof openAdmin>>;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  session = await openAdmin();
});

afterAll(async () => {
  await session?.close();
  await h?.close();
});

type Command = 'suspend' | 'reactivate' | 'terminate';
const LOCK = 'SELECT 1 FROM tenant.companies WHERE company_id = $1 FOR NO KEY UPDATE';
const DONE: Record<Command, string> = { suspend: 'suspended', reactivate: 'active', terminate: 'terminated' };

const use = (command: Command, companyId: string, uow: Parameters<Parameters<typeof session.runtime.runInTransactionAs>[2]>[0]): Promise<unknown> => {
  const input = { reason: 'gate race', operator: operator(command) };
  if (command === 'suspend') return session.admin.suspendTenant(uow, input);
  if (command === 'reactivate') return session.admin.reactivateTenant(uow, input);
  return session.admin.terminateTenant(uow, { ...input, confirmCompanyId: companyId });
};

const start = (command: Command, companyId: string): Promise<'ok' | string> =>
  session.runtime
    .runInTransactionAs('tenant', session.runtime.createContext(companyId, 'tenant-cli'), (uow) => use(command, companyId, uow))
    .then(() => 'ok', errorName);

describe('G1-26 concurrent lifecycle commands', () => {
  const pairs: Array<[string, Command, Command, 'active' | 'suspended']> = [
    ['(a)', 'suspend', 'suspend', 'active'],
    ['(b)', 'suspend', 'terminate', 'active'],
    ['(c)', 'reactivate', 'terminate', 'suspended'],
    ['(d)', 'terminate', 'terminate', 'active'],
  ];

  it.each(pairs)('G1-26%s: %s x %s, twenty seeded runs', async (label, first, second, from) => {
    await seededRuns(`G1-26${label}`, 20, async (prng) => {
      const id = await freshCompany(h, { status: from });
      const base: number = (await companyState(h, id)).company!.lifecycle_version;
      const order: Command[] = prng.int(0, 1) === 0 ? [first, second] : [second, first];
      const queueOneFirst = prng.int(0, 1) === 0;
      const lock = await holdRowLock(h, LOCK, [id]);
      const running: Array<Promise<string>> = [];
      try {
        running.push(start(order[0]!, id));
        if (queueOneFirst) await waitForLockWaiters(h, 1);
        running.push(start(order[1]!, id));
        await waitForLockWaiters(h, 2);
      } finally {
        await lock.release();
      }
      const results = await bounded(Promise.all(running), 20_000, 'the two commands');
      const successes = order.filter((_c, i) => results[i] === 'ok');
      expect(results.filter((r) => r !== 'ok').every((r) => r === 'InvalidTenantTransitionError')).toBe(true);

      const state = await companyState(h, id);
      if (label === '(a)' || label === '(d)') {
        expect(successes.length).toBe(1);
        expect(state.company!.status).toBe(DONE[first]);
      } else {
        // (b) both, or terminate alone; (c) either order ends terminated.
        expect(successes).toContain('terminate');
        expect(state.company!.status).toBe('terminated');
      }
      const versions = Array.from({ length: successes.length }, (_v, i) => base + i + 1);
      expect(state.company!.lifecycle_version).toBe(base + successes.length);
      expect(state.audit.length).toBe(successes.length);
      expect(state.outbox.map((e) => e.payload.lifecycleVersion)).toEqual(versions);
      expect(state.audit.map((a) => a.new_value.lifecycleVersion)).toEqual(versions);
    });
  }, 180_000);
});

describe('G1-27 the version, not the timestamp, orders events', () => {
  it('G1-27: a command that began first and committed second carries the higher version', async () => {
    const id = await freshCompany(h, { status: 'suspended' });
    const latch = new Latch({ label: 'L' });
    const left = session.runtime.runInTransactionAs('tenant', session.runtime.createContext(id, 'tenant-cli'), async (uow) => {
      await latch.wait();
      return use('suspend', id, uow);
    });
    left.catch(() => undefined);
    await bounded(latch.reached, undefined, 'L opening its unit');
    let changedByR: string;
    try {
      expect(await start('reactivate', id)).toBe('ok'); // R commits while L's unit is open
      changedByR = (await companyState(h, id)).company!.status_changed_at;
    } finally {
      latch.release();
    }
    await left;

    const state = await companyState(h, id);
    const [r, l] = state.outbox;
    expect([r!.event_type, l!.event_type]).toEqual(['TenantReactivated', 'TenantSuspended']);
    expect([r!.payload.lifecycleVersion, l!.payload.lifecycleVersion]).toEqual([3, 4]);
    expect(state.audit.map((a) => a.entry_type)).toEqual(['tenant_reactivated', 'tenant_suspended']);
    expect(Number(state.audit[0]!.sequence_no)).toBeLessThan(Number(state.audit[1]!.sequence_no));
    expect(l!.occurred_at < r!.occurred_at).toBe(true); // L's transaction began first (same format, microseconds kept)
    expect(Date.parse(l!.payload.statusChangedAt)).toBeGreaterThanOrEqual(Date.parse(r!.payload.statusChangedAt));
    expect(state.company!.status_changed_at > changedByR).toBe(true); // the column, microseconds kept

    const projection = new LifecycleProjection();
    for (const event of [l!, r!]) projection.apply({ eventId: event.event_id, eventType: event.event_type, companyId: id, payload: event.payload });
    expect(projection.state(id)).toEqual({ status: 'suspended', version: 4 });
  });
});
