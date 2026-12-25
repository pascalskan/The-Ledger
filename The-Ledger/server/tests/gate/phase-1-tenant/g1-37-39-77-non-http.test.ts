/**
 * G1-37 and G1-77(a)(b): the worker and inactive tenants (spec 9.7, 5.8). G1-77(c) to (g) are in
 * g1-77-subscriber-policy.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createHarness, type Harness, type TestWorker } from '../../support/harness.ts';
import { ensureGatePlans } from '../../support/companies.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import { PROBE_EVENT_TYPES, PROBE_MODULES } from '../../support/probe-modules.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { createPolicyWatch, createTenantWatch, POLICY_SUBSCRIBERS, type PolicyWatch } from '../../support/phase1/probe-modules.ts';
import { lifecycle } from '../../support/phase1/tenant-script.ts';

let h: Harness;
let worker: TestWorker | undefined;
let policy: PolicyWatch;
let watch: ReturnType<typeof createTenantWatch>;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
});

beforeEach(async () => {
  await worker?.stop();
  worker = undefined;
  h.kit.reset();
  await drainOutbox(h);
  policy = createPolicyWatch();
  watch = createTenantWatch();
});

afterAll(async () => {
  await h?.close();
});

const testWorker = async () => (worker = await h.createTestWorker({ modules: [...h.kit.modules, tenantModule, policy.module, watch.module] }));

const probeEvent = (companyId: string) =>
  h.run(PROBE_MODULES.alpha, h.userContext({ companyId }), (uow) =>
    uow.events.record({ eventType: PROBE_EVENT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: randomUUID(), payload: { n: 1 } }),
  );

const rows = async (companyId: string) =>
  (await h.ownerQuery<{ event_type: string; status: string; retry_count: number; delivered_subscribers: string[] }>(
    'SELECT event_type, status, retry_count, delivered_subscribers FROM intelligence.event_outbox WHERE company_id = $1',
    [companyId],
  )).rows;

const activeOnlyCalls = () => policy.calls.filter((c) => c.subscriber === POLICY_SUBSCRIBERS.activeOnly);
const anyCalls = () => policy.calls.filter((c) => c.subscriber === POLICY_SUBSCRIBERS.any);

describe('G1-37 the worker never blocks delivery for an inactive tenant', () => {
  it('G1-37: the suspension and a later event both reach an `any` subscriber and are delivered', async () => {
    const companyId = await freshCompany(h);
    await lifecycle('suspend', companyId);
    const eventId = await probeEvent(companyId);
    await (await testWorker()).worker.runOnce();
    expect(watch.any.seen.map((e) => [e.eventType, e.lifecycleVersion])).toEqual([['TenantSuspended', 2]]);
    expect(anyCalls().map((c) => c.eventId)).toEqual([eventId]);
    expect((await rows(companyId)).map((r) => r.status)).toEqual(['delivered', 'delivered']);
  });
});

describe('G1-77(a)(b) an active_only subscriber is skipped for an inactive tenant', () => {
  it.each(['suspend', 'terminate'] as const)('G1-77: after %s', async (command) => {
    const companyId = await freshCompany(h);
    await lifecycle(command, companyId);
    await probeEvent(companyId);
    h.logs.clear();
    const running = await testWorker();
    await running.worker.runOnce();
    expect(activeOnlyCalls()).toEqual([]);
    expect(anyCalls().length).toBe(1);
    const probe = (await rows(companyId)).find((r) => r.event_type === PROBE_EVENT_TYPES.plain)!;
    expect(probe).toMatchObject({ status: 'delivered', retry_count: 0 });
    expect(probe.delivered_subscribers).toContain(POLICY_SUBSCRIBERS.activeOnly);
    expect(probe.delivered_subscribers).toContain(POLICY_SUBSCRIBERS.any);
    const skipped = h.logs.atLevel('INFO').filter((l) => l.subscriber === POLICY_SUBSCRIBERS.activeOnly && l.eventType === PROBE_EVENT_TYPES.plain);
    expect(skipped.length).toBe(1);
    expect(skipped[0]).toMatchObject({ companyId, status: command === 'suspend' ? 'suspended' : 'terminated' });

    if (command === 'suspend') {
      await lifecycle('reactivate', companyId);
      await running.worker.runOnce();
      expect(activeOnlyCalls()).toEqual([]); // no replay
      await probeEvent(companyId);
      await running.worker.runOnce();
      expect(activeOnlyCalls().length).toBe(1);
      expect(anyCalls().length).toBe(2);
    }
  });
});
