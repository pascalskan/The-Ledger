/** G1-52 and the command half of G1-53, through the script (spec 9.8, 5.3 UC-05; INV-3, INV-12). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { ensureGatePlans } from '../../support/companies.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { marker } from '../../support/phase1/markers.ts';
import { withRevoked } from '../../support/phase1/revoke.ts';
import { rollbackProblems, spyOnStatements } from '../../support/phase1/statement-spy.ts';
import { distinctCompany, snapshot } from '../../support/phase1/tenant-app.ts';
import { companyState } from '../../support/phase1/tenant-db.ts';
import { assertRefused, lifecycleArgs, refusal, resultOf, runTenant, outcomeLines, type LineCode } from '../../support/phase1/tenant-script.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
});

afterAll(async () => {
  await h?.close();
});

/** `change-plan` to `plan` (the helper's default is gate_plan_alt, its last argument). */
const changePlan = (id: string, plan: string, reason?: string) => [...lifecycleArgs('change-plan', id, reason).slice(0, -1), plan];

describe('G1-52 change-plan', () => {
  it.each(['active', 'suspended'] as const)('G1-52: on a %s company it succeeds, with one audit entry and one event', async (status) => {
    const id = await freshCompany(h, { status });
    const before = await companyState(h, id);
    const counts = (await snapshot(h)).counts;
    const reason = marker('plan-reason');
    const r = await runTenant(changePlan(id, 'gate_plan_alt', reason));
    expect(r.code).toBe(0);
    expect(resultOf(r)).toEqual({ outcome: 'ok', companyId: id, status, scriptRunId: expect.any(String) });
    const after = await companyState(h, id);
    expect(after.subscription!.plan_code).toBe('gate_plan_alt');
    expect(Date.parse(after.subscription!.updated_at)).toBeGreaterThan(Date.parse(before.subscription!.updated_at));
    expect(after.company).toEqual(before.company);
    expect((await snapshot(h)).counts).toEqual({ ...counts, audit: counts.audit! + 1, outbox: counts.outbox! + 1 });
    expect(after.audit.map((e) => [e.entry_type, e.previous_value, e.new_value, e.metadata.platformAdmin.reason])).toEqual([
      ['tenant_plan_changed', { planCode: 'standard' }, { planCode: 'gate_plan_alt' }, reason],
    ]);
    expect(after.outbox.map((e) => [e.event_type, e.payload])).toEqual([
      ['TenantPlanChanged', { companyId: id, previousPlanCode: 'standard', newPlanCode: 'gate_plan_alt' }],
    ]);
  });

  it.each([
    ['the current plan', 'standard', 'active', 'SAME_PLAN'],
    ['an unknown plan', 'gate_plan_nowhere', 'active', 'PLAN_NOT_FOUND'],
    ['an inactive plan', 'gate_plan_inactive', 'active', 'PLAN_NOT_ASSIGNABLE'],
    ['a terminated company', 'gate_plan_alt', 'terminated', 'TENANT_TERMINATED'],
  ] as const)('G1-52: %s is refused with nothing written', async (_what, plan, status, code) => {
    const id = await freshCompany(h, { status });
    const before = await snapshot(h, id);
    assertRefused(await runTenant(changePlan(id, plan)), code satisfies LineCode);
    expect(await snapshot(h, id)).toEqual(before);
  });

  it('G1-52: with the audit insert refused it exits 4 and nothing changes', async () => {
    const id = await freshCompany(h);
    const before = await snapshot(h, id);
    const spy = spyOnStatements();
    let r: Awaited<ReturnType<typeof runTenant>>;
    try {
      r = await withRevoked(h, 'audit.audit_entries', 'INSERT', async () => await runTenant(changePlan(id, 'gate_plan_alt')));
    } finally {
      spy.restore();
    }
    expect(r.code).toBe(4);
    expect(outcomeLines(r)).toEqual([refusal('INTERNAL_ERROR').line]);
    expect(rollbackProblems(spy.statements, /update\s+"?tenant"?\."?subscriptions/i, /insert\s+into\s+"?audit"?\."?audit_entries/i)).toEqual([]);
    expect(await snapshot(h, id)).toEqual(before);
    expect((await runTenant(changePlan(id, 'gate_plan_alt'))).code).toBe(0); // control: privilege restored
  });
});

describe('G1-53 no command takes a demo flag', () => {
  it.each([false, true])('G1-53: is_demo = %s survives every command, with or without a flag', async (isDemo) => {
    const { id } = await distinctCompany(h, 'flag', { isDemo });
    for (const command of ['change-plan', 'suspend', 'reactivate', 'terminate'] as const) {
      const before = await snapshot(h, id);
      assertRefused(await runTenant([...lifecycleArgs(command, id), '--demo']), 'USAGE_ERROR');
      expect(await snapshot(h, id)).toEqual(before);
      expect((await runTenant(lifecycleArgs(command, id))).code).toBe(0);
      expect((await companyState(h, id)).company!.is_demo).toBe(isDemo);
    }
  });
});
