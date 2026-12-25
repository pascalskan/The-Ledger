/** G1-38 and G1-39: the non-HTTP readers of tenant status (spec 9.7, UC-09 to UC-11). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertTenantActive, getPlan, getTenantContext } from '../../../modules/tenant/index.ts';
import type { UnitOfWork } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { ensureGatePlans, seedCompany } from '../../support/companies.ts';
import { PROBE_MODULES } from '../../support/probe-modules.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { writeIfActive } from '../../support/phase1/probe-modules.ts';
import { errorName } from '../../support/phase1/tenant-db.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
});

afterAll(async () => {
  await h?.close();
});

const inUnit = <T>(companyId: string, work: (uow: UnitOfWork) => Promise<T>): Promise<T> =>
  h.run(PROBE_MODULES.alpha, h.userContext({ companyId }), work);

describe('G1-38 assertTenantActive', () => {
  const written = async (id: string) => (await h.ownerQuery('SELECT 1 FROM gate_test.probe_state WHERE id = $1', [id])).rowCount;

  it('G1-38: passes for an active company', async () => {
    const id = randomUUID();
    const companyId = await freshCompany(h);
    await inUnit(companyId, (uow) => writeIfActive(uow, id, assertTenantActive));
    expect(await written(id)).toBe(1);
  });

  // The error carries the status as `status`; spec 4.1 says that it carries it, and does not name the property.
  it.each(['suspended', 'terminated'] as const)('G1-38: throws for a %s company, and nothing is written', async (status) => {
    const id = randomUUID();
    const companyId = await freshCompany(h, { status });
    const error = await inUnit(companyId, (uow) => writeIfActive(uow, id, assertTenantActive)).then(() => undefined, (e: unknown) => e);
    expect([errorName(error), (error as { status?: unknown }).status]).toEqual(['TenantNotActiveError', status]);
    expect(await written(id)).toBe(0);
  });

  it('G1-38: throws TenantNotFoundError for a company with no row', async () => {
    const id = randomUUID();
    const outcome = await inUnit(randomUUID(), (uow) => writeIfActive(uow, id, assertTenantActive)).then(() => 'passed', errorName);
    expect(outcome).toBe('TenantNotFoundError');
    expect(await written(id)).toBe(0);
  });
});

describe('G1-39 getTenantContext cannot read another tenant', () => {
  it('G1-39: always the unit company, whatever is passed, and nothing more than the listed fields', async () => {
    const a = await seedCompany(h, { name: 'Gate Alpha Holdings' });
    const b = await seedCompany(h, { name: 'Gate Bravo Holdings', plan: 'gate_plan_alt' });
    const loose = getTenantContext as unknown as (...args: unknown[]) => ReturnType<typeof getTenantContext>;
    const [context, plan, forced] = await inUnit(a, async (uow) => [await getTenantContext(uow), await getPlan(uow), await loose(uow, b)] as const);
    expect(forced).toEqual(context);
    expect(Object.keys(context).sort()).toEqual(['companyId', 'configuration', 'isDemo', 'lifecycleVersion', 'plan', 'status']);
    expect(Object.keys(context.configuration).sort()).toEqual(['defaultCurrency', 'legalName']);
    expect(context).toMatchObject({ companyId: a, status: 'active', lifecycleVersion: 1, isDemo: false, configuration: { legalName: 'Gate Alpha Holdings', defaultCurrency: 'GBP' } });
    expect(plan.code).toBe('standard');
    expect(context.plan).toMatchObject({ code: 'standard' });
    expect(JSON.stringify([context, plan, forced]).includes(b)).toBe(false);
    expect(JSON.stringify([context, plan])).not.toMatch(/Bravo|gate_plan_alt/);
    const other = await inUnit<{ code: string }>(b, (uow) => getPlan(uow));
    expect(other.code).toBe('gate_plan_alt'); // control: B really differs
  });
});
