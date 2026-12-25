/** G1-61 and G1-63 for `TenantProvisioned`, and nothing written for a refused provision (spec 7.1, 8.1). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { ensureGatePlans } from '../../support/companies.ts';
import { drainOutbox, runUntilIdle, withWorker } from '../../support/outbox-helpers.ts';
import { marker } from '../../support/phase1/markers.ts';
import { createTenantWatch } from '../../support/phase1/probe-modules.ts';
import { companyState, errorName, openAdmin, operator, written } from '../../support/phase1/tenant-db.ts';
import { expectLogged, expectPair } from '../../support/phase1/tenant-records.ts';

let h: Harness;
let session: Awaited<ReturnType<typeof openAdmin>>;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
  session = await openAdmin();
});
afterAll(async () => {
  await session?.close();
  await h?.close();
});

const provision = (id: string, planCode: string, name: string, operatorName: string, isDemo: boolean) =>
  session.runtime.runInTransactionAs('tenant', session.runtime.createContext(id, 'tenant-cli'), (uow) =>
    session.admin.provisionTenant(uow, { name, planCode, defaultCurrency: 'GBP', isDemo, operator: { ...operator('provision'), name: operatorName } }),
  );

describe('G1-61, G1-63 provision', () => {
  it.each([false, true])('G1-61, G1-63: one entry and one event written together (isDemo %s); no marker in either payload', async (isDemo) => {
    await drainOutbox(h);
    const id = randomUUID();
    const markers = [marker('name'), marker('operator')];
    const before = await companyState(h, id);
    await provision(id, 'standard', markers[0]!, markers[1]!, isDemo);
    const after = await companyState(h, id);
    const { eventId } = expectPair(before, after, 'TenantProvisioned', id, null, markers);
    expect(after.outbox[0]!.payload).toEqual({ companyId: id, isDemo, planCode: 'standard', lifecycleVersion: 1 });
    await withWorker(h, { modules: [tenantModule, createTenantWatch().module] }, (w) => runUntilIdle([w], h, [eventId]));
    await expectLogged(h, eventId, 'TenantProvisioned', id, null, markers);
  });

  it.each([
    ['gate_no_plan', 'PlanNotFoundError'],
    ['gate_plan_inactive', 'PlanNotAssignableError'],
  ])('G1-63: a provision refused for the plan %s writes neither', async (planCode, error) => {
    const counts = await written(h);
    const outcome = await provision(randomUUID(), planCode, 'Gate Refused Ltd', 'Gate Operator', false).then(() => 'accepted', errorName);
    expect(outcome).toBe(error);
    expect(await written(h)).toEqual(counts);
  });
});
