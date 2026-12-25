/**
 * G1-62: the six events are delivered once each, a redelivery changes nothing, and a version-ordered consumer ends
 * in the latest state whatever the order. The events are recorded as the tenant module, through a script runtime, so
 * that the test needs the registration only; what the use cases put in them is G1-61's.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createScriptLogger, openScriptRuntime, type ScriptRuntime } from '../../../platform/system/index.ts';
import { createHarness, type Harness, type TestWorker } from '../../support/harness.ts';
import { createLogCapture } from '../../support/log-capture.ts';
import { drainOutbox, eventLogRows, makeDue, outboxRow, runUntilIdle } from '../../support/outbox-helpers.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { createTenantWatch, TENANT_EVENT_TYPES } from '../../support/phase1/probe-modules.ts';
import { testUrls } from '../../support/test-env.ts';

let h: Harness;
let runtime: ScriptRuntime;
let watch: ReturnType<typeof createTenantWatch>;
let worker: TestWorker | undefined;
const capture = createLogCapture();

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  runtime = await openScriptRuntime(
    [tenantModule],
    { NODE_ENV: 'test', LEDGER_APP_DATABASE_URL: testUrls().app },
    { installRunner: () => undefined, logger: createScriptLogger('debug', capture.destination) },
  );
});
beforeEach(async () => {
  await worker?.stop();
  await drainOutbox(h);
  watch = createTenantWatch();
  worker = await h.createTestWorker({ modules: [tenantModule, watch.module] });
});
afterAll(async () => {
  await runtime?.close();
  await h?.close();
});

function record(company: string, eventType: string, payload: Record<string, unknown> = {}): Promise<string> {
  return runtime.runInTransactionAs('tenant', runtime.createContext(company, 'tenant-cli'), (uow) =>
    uow.events.record({ eventType, sourceObjectType: 'Company', sourceObjectId: company, payload: { companyId: company, ...payload } as never }),
  );
}

const seen = (projection: ReturnType<typeof createTenantWatch>['any']) => projection.seen.map((e) => e.eventId).sort();

describe('G1-62 delivery and replay', () => {
  it('G1-62: each of the six events is handled once, and a redelivery by stale-lock recovery changes nothing', async () => {
    const company = await freshCompany(h);
    const ids: string[] = [];
    for (const [i, type] of TENANT_EVENT_TYPES.entries()) ids.push(await record(company, type, { lifecycleVersion: i + 1 }));
    await runUntilIdle([worker!], h, ids);
    expect(seen(watch.any)).toEqual([...ids].sort());
    expect(seen(watch.activeOnly)).toEqual([...ids].sort());
    const state = watch.any.state(company);

    const again = ids[1]!;
    // As if the worker had died between handling the event and marking it delivered.
    await h.ownerQuery(
      `UPDATE intelligence.event_outbox SET status = 'processing', locked_by = 'gate-dead-worker', locked_at = now() - interval '1 hour',
              delivered_at = NULL, delivered_subscribers = '{}' WHERE event_id = $1`,
      [again],
    );
    await runUntilIdle([worker!], h, [again]);
    const row = (await outboxRow(h, again))!;
    expect(row.status).toBe('delivered');
    // both were handed it again: the projections alone, which drop a known eventId, would look the same either way
    expect([...row.delivered_subscribers].sort()).toEqual(['gate_tenant_watch.active', 'gate_tenant_watch.any']);
    expect(seen(watch.any)).toEqual([...ids].sort());
    expect(watch.any.state(company)).toEqual(state);
    expect((await eventLogRows(h, again)).length).toBe(1);
  });

  it('G1-62: a lifecycle pair delivered in reverse order ends in the latest state', async () => {
    const company = await freshCompany(h);
    const older = await record(company, 'TenantSuspended', { lifecycleVersion: 2 });
    const newer = await record(company, 'TenantReactivated', { lifecycleVersion: 3 });
    await h.ownerQuery(`UPDATE intelligence.event_outbox SET next_attempt_at = now() + interval '1 hour' WHERE event_id = $1`, [older]);
    await runUntilIdle([worker!], h, [newer]);
    await makeDue(h, older);
    await runUntilIdle([worker!], h, [older]);
    expect(watch.any.seen.map((e) => e.eventId)).toEqual([newer, older]);
    expect(watch.any.state(company)).toEqual({ status: 'active', version: 3 });
  });
});
