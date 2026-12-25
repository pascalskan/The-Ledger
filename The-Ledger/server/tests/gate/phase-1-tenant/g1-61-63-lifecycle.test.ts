/** G1-61 and G1-63 for the script's other use cases: one audit entry and one event per success, none otherwise. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { ensureGatePlans } from '../../support/companies.ts';
import { drainOutbox, runUntilIdle, withWorker } from '../../support/outbox-helpers.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { marker } from '../../support/phase1/markers.ts';
import { createTenantWatch } from '../../support/phase1/probe-modules.ts';
import { companyState, errorName, openAdmin, written, type ScriptCommand } from '../../support/phase1/tenant-db.ts';
import { expectLogged, expectPair, type TenantEvent } from '../../support/phase1/tenant-records.ts';
import { callCommand } from '../../support/phase1/tenant-commands.ts';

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

type Command = Exclude<ScriptCommand, 'provision'>;

const run = (command: Command, id: string, reason: string, planCode?: string) =>
  session.runtime.runInTransactionAs('tenant', session.runtime.createContext(id, 'tenant-cli'), (uow) =>
    callCommand(session, command, uow, id, { reason, ...(planCode === undefined ? {} : { planCode }) }),
  );

const SUCCESSES: Array<[Command, TenantEvent, 'active' | 'suspended']> = [
  ['suspend', 'TenantSuspended', 'active'],
  ['reactivate', 'TenantReactivated', 'suspended'],
  ['terminate', 'TenantTerminated', 'active'],
  ['terminate', 'TenantTerminated', 'suspended'],
  ['change-plan', 'TenantPlanChanged', 'active'],
];

describe('G1-61, G1-63 the lifecycle and plan commands', () => {
  it.each(SUCCESSES)('G1-61, G1-63: %s writes one entry and one %s together (from %s)', async (command, event, status) => {
    await drainOutbox(h);
    const id = await freshCompany(h, { status });
    const reason = marker('reason');
    const before = await companyState(h, id);
    await run(command, id, reason);
    const { eventId, audit } = expectPair(before, await companyState(h, id), event, id, null, [reason]);
    // the control for "no marker": the reason was stored, in the one place it may be
    expect((audit.metadata as { platformAdmin: { reason: string } }).platformAdmin.reason).toBe(reason);
    await withWorker(h, { modules: [tenantModule, createTenantWatch().module] }, (w) => runUntilIdle([w], h, [eventId]));
    await expectLogged(h, eventId, event, id, null, [reason]);
  });

  const REFUSED: Array<[string, Command, 'active' | 'suspended' | 'terminated', string, string?]> = [
    ['a suspend of a suspended company', 'suspend', 'suspended', 'InvalidTenantTransitionError'],
    ['a reactivate of an active company', 'reactivate', 'active', 'InvalidTenantTransitionError'],
    ['a terminate of a terminated company', 'terminate', 'terminated', 'InvalidTenantTransitionError'],
    ['a change to the plan it has', 'change-plan', 'active', 'SamePlanError', 'standard'],
    ['a change on a terminated company', 'change-plan', 'terminated', 'TenantNotActiveError'],
    ['a change to an inactive plan', 'change-plan', 'active', 'PlanNotAssignableError', 'gate_plan_inactive'],
    ['show', 'show', 'active', 'accepted'],
  ];

  it.each(REFUSED)('G1-63: %s writes neither', async (_what, command, status, expected, planCode) => {
    const id = await freshCompany(h, { status });
    const counts = await written(h);
    const outcome = await run(command, id, 'gate reason', planCode).then(() => 'accepted', errorName);
    expect(outcome).toBe(expected); // by name: a missing function must not count as a refusal
    expect(await written(h)).toEqual(counts);
  });
});
