/**
 * G1-19 … G1-22 and G1-25: the lifecycle through the script and the CEO's lack of it (spec 9.6; INV-2, INV-3, INV-5,
 * INV-9, INV-13). Every company here is fresh: a terminated one stays terminated.
 */
import request from 'supertest';
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { syntheticEmail } from '../../support/ids.ts';
import { platformToken } from '../../support/keys.ts';
import { apiEnv } from '../../support/test-env.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { asOwner, asRole } from '../../support/phase1/db-outcome.ts';
import { marker } from '../../support/phase1/markers.ts';
import { withRevoked } from '../../support/phase1/revoke.ts';
import { rollbackProblems, spyOnStatements } from '../../support/phase1/statement-spy.ts';
import { ensureGatePlans } from '../../support/companies.ts';
import { companyState, OPERATOR, written } from '../../support/phase1/tenant-db.ts';
import { assertRefused, lifecycleArgs, outcomeLines, refusal, resultOf, runTenant, SHOW_KEYS } from '../../support/phase1/tenant-script.ts';

let h: Harness;
let app: Express;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
  app = (await h.buildApp({ env: apiEnv({ TENANT_STATUS_CACHE_MS: '0' }), modules: [...h.kit.modules, tenantModule] })).app;
});

afterAll(async () => {
  await h?.close();
});

const bearer = (companyId: string): string =>
  `Bearer ${platformToken({ userId: h.ids.userU1, companyId, role: 'ceo', email: syntheticEmail('g1-lifecycle') })}`;

type Status = 'active' | 'suspended' | 'terminated';
type Command = 'suspend' | 'reactivate' | 'terminate';
const LEGAL: Partial<Record<`${Status}:${Command}`, { to: Status; event: string; entry: string }>> = {
  'active:suspend': { to: 'suspended', event: 'TenantSuspended', entry: 'tenant_suspended' },
  'suspended:reactivate': { to: 'active', event: 'TenantReactivated', entry: 'tenant_reactivated' },
  'active:terminate': { to: 'terminated', event: 'TenantTerminated', entry: 'tenant_terminated' },
  'suspended:terminate': { to: 'terminated', event: 'TenantTerminated', entry: 'tenant_terminated' },
};

describe('G1-19 only four transitions', () => {
  const pairs = (['active', 'suspended', 'terminated'] as const).flatMap((from) => (['suspend', 'reactivate', 'terminate'] as const).map((command) => [from, command] as const));

  it.each(pairs)('G1-19: from %s, %s', async (from, command) => {
    const id = await freshCompany(h, { status: from });
    const before = await companyState(h, id);
    const counts = await written(h);
    const r = await runTenant(lifecycleArgs(command, id));
    const legal = LEGAL[`${from}:${command}`];
    const after = await companyState(h, id);
    if (!legal) {
      assertRefused(r, 'INVALID_TENANT_TRANSITION');
      expect(after).toEqual(before);
      expect(await written(h)).toEqual(counts);
      return;
    }
    expect(r.code).toBe(0);
    expect(resultOf(r)).toEqual({ outcome: 'ok', companyId: id, status: legal.to, scriptRunId: expect.any(String) });
    expect(after.company).toMatchObject({ status: legal.to, lifecycle_version: before.company!.lifecycle_version + 1 });
    expect(after.company!.terminated_at === null).toBe(legal.to !== 'terminated');
    expect(after.audit.map((a) => a.entry_type)).toEqual([legal.entry]);
    expect(after.outbox.map((e) => e.event_type)).toEqual([legal.event]);
    expect(await written(h)).toEqual({ ...counts, audit: counts.audit! + 1, outbox: counts.outbox! + 1 });
  });
});

describe('G1-20 termination is final and deletes nothing', () => {
  it('G1-20: every later command and edit is refused, rows stay, show works, direct updates are 42501', async () => {
    const id = await freshCompany(h);
    const control = await freshCompany(h);
    const alive = await companyState(h, id);
    expect((await runTenant(lifecycleArgs('terminate', id))).code).toBe(0);
    const terminated = await companyState(h, id);
    // termination itself deletes and rewrites nothing outside the company row
    expect([terminated.configuration, terminated.subscription]).toEqual([alive.configuration, alive.subscription]);
    const counts = await written(h);
    for (const command of ['suspend', 'reactivate', 'terminate', 'change-plan'] as const) {
      assertRefused(await runTenant(lifecycleArgs(command, id)), command === 'change-plan' ? 'TENANT_TERMINATED' : 'INVALID_TENANT_TRANSITION');
    }
    const patch = await request(app).patch('/api/v1/tenant/configuration').set('Authorization', bearer(id)).send({ legalName: 'Changed Ltd' });
    expect([patch.status, patch.body?.error?.code]).toEqual([403, 'TENANT_TERMINATED']);
    expect(await companyState(h, id)).toEqual(terminated);
    expect(await written(h)).toEqual(counts);
    const show = await runTenant(['show', '--company', id]);
    expect(show.code).toBe(0);
    expect(Object.keys(resultOf(show)).sort()).toEqual(SHOW_KEYS);
    expect(resultOf(show)).toMatchObject({ companyId: id, status: 'terminated' });

    for (const sql of [
      `UPDATE tenant.configurations SET legal_name = 'x', updated_at = clock_timestamp() WHERE company_id = $1`,
      `UPDATE tenant.subscriptions SET updated_at = clock_timestamp() WHERE company_id = $1`,
    ]) {
      // Both columns are granted to ledger_app, so on an active company the same statement succeeds.
      expect((await asRole(h, 'ledger_app', sql, [control])).ok).toBe(true);
      expect((await asOwner(h, sql, [control])).ok).toBe(true);
      expect((await asOwner(h, sql, [id])).code).toBe('42501');
      expect((await asRole(h, 'ledger_app', sql, [id])).code).toBe('42501');
    }
  });
});

const COMMANDS = ['suspend', 'reactivate', 'terminate', 'change-plan'] as const;
const start = (command: (typeof COMMANDS)[number]): Promise<string> => freshCompany(h, { status: command === 'reactivate' ? 'suspended' : 'active' });

describe('G1-21 audit and event are inseparable from the change', () => {
  const cases = COMMANDS.flatMap((command) => (['audit', 'outbox'] as const).map((what) => [command, what] as const));

  it.each(cases)('G1-21: %s with the %s insert refused', async (command, what) => {
    const [table, failing] =
      what === 'audit'
        ? (['audit.audit_entries', /insert\s+into\s+"?audit"?\."?audit_entries/i] as const)
        : (['intelligence.event_outbox', /insert\s+into\s+"?intelligence"?\."?event_outbox/i] as const);
    const firstWrite = command === 'change-plan' ? /update\s+"?tenant"?\."?subscriptions/i : /update\s+"?tenant"?\."?companies/i;
    const id = await start(command);
    const before = await companyState(h, id);
    const counts = await written(h);
    const spy = spyOnStatements();
    let code: number;
    try {
      code = await withRevoked(h, table, 'INSERT', async () => {
        const r = await runTenant(lifecycleArgs(command, id));
        expect(outcomeLines(r)).toEqual([refusal('INTERNAL_ERROR').line]);
        return r.code;
      });
    } finally {
      spy.restore();
    }
    expect(code).toBe(4);
    expect(rollbackProblems(spy.statements, firstWrite, failing)).toEqual([]);
    expect(await companyState(h, id)).toEqual(before);
    expect(await written(h)).toEqual(counts);
    expect((await runTenant(lifecycleArgs(command, id))).code).toBe(0); // control: privilege restored
    expect(await written(h)).toEqual({ ...counts, audit: counts.audit! + 1, outbox: counts.outbox! + 1 });
  });
});

describe('G1-22 the content of the audit entry and the event', () => {
  const EXPECTED = {
    suspend: { entry: 'tenant_suspended', event: 'TenantSuspended', from: 'active', to: 'suspended' },
    reactivate: { entry: 'tenant_reactivated', event: 'TenantReactivated', from: 'suspended', to: 'active' },
    terminate: { entry: 'tenant_terminated', event: 'TenantTerminated', from: 'active', to: 'terminated' },
    'change-plan': { entry: 'tenant_plan_changed', event: 'TenantPlanChanged', from: 'active', to: 'active' },
  } as const;

  it.each(COMMANDS)('G1-22: %s, with a marker in the reason', async (command) => {
    const reason = marker('reason');
    const id = await start(command);
    const before = await companyState(h, id);
    const r = await runTenant(lifecycleArgs(command, id, reason));
    expect(r.code).toBe(0);
    const state = await companyState(h, id);
    const audit = state.audit[0]!;
    const event = state.outbox[0]!;
    const expected = EXPECTED[command];
    const plan = command === 'change-plan';
    const version: number = before.company!.lifecycle_version; // 2 for a company that starts suspended
    const sourceType = plan ? 'Subscription' : 'Company';
    const sourceId = plan ? before.subscription!.subscription_id : id;

    expect(audit).toMatchObject({
      entry_type: expected.entry, source_object_type: sourceType, source_object_id: sourceId, actor_role: 'system', actor_id: null,
      causation_event_id: null, causation_actor_id: null, destination_object_type: null, job_id: null, site_id: null, client_id: null, external_reference: null,
    });
    expect(audit.previous_value).toEqual(plan ? { planCode: 'standard' } : { status: expected.from, lifecycleVersion: version });
    expect(audit.new_value).toEqual(plan ? { planCode: 'gate_plan_alt' } : { status: expected.to, lifecycleVersion: version + 1 });
    expect(Object.keys(audit.metadata)).toEqual(['platformAdmin']);
    expect(Object.keys(audit.metadata.platformAdmin).sort()).toEqual(['command', 'hostAccount', 'operator', 'reason', 'scriptRunId']);
    expect(audit.metadata.platformAdmin).toMatchObject({ operator: OPERATOR, command, reason, scriptRunId: resultOf(r).scriptRunId });

    expect(event).toMatchObject({ event_type: expected.event, source_module: 'tenant', source_object_type: sourceType, source_object_id: sourceId, actor_id: null, causation_event_id: null });
    if (plan) {
      expect(event.payload).toEqual({ companyId: id, previousPlanCode: 'standard', newPlanCode: 'gate_plan_alt' });
    } else {
      expect(Object.keys(event.payload).sort()).toEqual(['companyId', 'lifecycleVersion', 'previousStatus', 'statusChangedAt']);
      expect(event.payload).toMatchObject({ companyId: id, previousStatus: expected.from, lifecycleVersion: version + 1 });
      expect(Math.abs(Date.parse(event.payload.statusChangedAt) - Date.parse(state.company!.status_changed_at))).toBeLessThanOrEqual(1);
    }

    const { platformAdmin: _hidden, ...otherMetadata } = audit.metadata;
    const elsewhere = JSON.stringify([state.company, state.configuration, state.subscription, state.outbox, { ...audit, metadata: otherMetadata }]);
    expect(elsewhere.includes(reason)).toBe(false);
    expect(r.stdout.includes(reason)).toBe(false);
    expect(r.stderr.includes(reason)).toBe(false);
  });
});
