/** G1-61 and G1-63 for `TenantConfigurationUpdated` (UC-06): the CEO is the actor, and no value is in the event. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { drainOutbox, runUntilIdle, withWorker } from '../../support/outbox-helpers.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { marker } from '../../support/phase1/markers.ts';
import { createTenantWatch } from '../../support/phase1/probe-modules.ts';
import { patchBody, tenantBuilt } from '../../support/phase1/tenant-app.ts';
import { companyState, written } from '../../support/phase1/tenant-db.ts';
import { expectLogged, expectPair } from '../../support/phase1/tenant-records.ts';
import { syntheticEmail } from '../../support/ids.ts';
import { platformToken } from '../../support/keys.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

describe('G1-61, G1-63 the configuration', () => {
  it('G1-61, G1-63: one entry and one event for a change; none for no change or a refused one', async () => {
    await drainOutbox(h);
    const { app } = await tenantBuilt(h);
    const id = await freshCompany(h);
    const ceo = randomUUID();
    const token = platformToken({ userId: ceo, companyId: id, role: 'ceo', email: syntheticEmail('ceo') });
    const markers = [marker('legal'), marker('address')];
    const body = { legalName: markers[0]!, address: markers[1]! };
    const before = await companyState(h, id);
    expect((await patchBody(app, token, body)).status).toBe(200);
    const after = await companyState(h, id);
    const { eventId } = expectPair(before, after, 'TenantConfigurationUpdated', id, ceo, markers);
    expect([...(after.outbox.at(-1)!.payload as { changedFields: string[] }).changedFields].sort()).toEqual(['address', 'legalName']);

    const counts = await written(h);
    expect((await patchBody(app, token, body)).status).toBe(200);
    expect((await patchBody(app, token, { legalName: '' })).status).toBe(400);
    expect(await written(h)).toEqual(counts);

    await withWorker(h, { modules: [tenantModule, createTenantWatch().module] }, (w) => runUntilIdle([w], h, [eventId]));
    await expectLogged(h, eventId, 'TenantConfigurationUpdated', id, ceo, markers);
  });
});
