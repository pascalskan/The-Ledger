/** G1-13 … G1-18: provisioning (spec 9.5; INV-3, INV-4, INV-5, INV-6, INV-12). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getTenantContext } from '../../../modules/tenant/index.ts';
import type { UnitOfWorkRunner } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { marker } from '../../support/phase1/markers.ts';
import { withRevoked } from '../../support/phase1/revoke.ts';
import { rollbackProblems, spyOnStatements } from '../../support/phase1/statement-spy.ts';
import { ensureGatePlans } from '../../support/companies.ts';
import { companyState, errorName, openAdmin, operator, OPERATOR, written, writtenByTenant } from '../../support/phase1/tenant-db.ts';
import { assertRefused, outcomeLines, provision, provisionArgs, refusal, resultOf, runTenant, SHOW_KEYS, STARTED } from '../../support/phase1/tenant-script.ts';
import { UUID } from '../../support/phase1/tenant-records.ts';
import { tenantBuilt } from '../../support/phase1/tenant-app.ts';

let h: Harness;
let runner: UnitOfWorkRunner;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
  ({ runner } = await tenantBuilt(h));
});

afterAll(async () => {
  await h?.close();
});

/** The tenant module's own entry and event of a script `provision`, which from Phase 2's T3 writes Identity's too. */
const tenantPair = (state: Awaited<ReturnType<typeof companyState>>) => ({
  audit: state.audit.find((a) => a.entry_type === 'tenant_provisioned')!,
  event: state.outbox.find((e) => e.event_type === 'TenantProvisioned')!,
});

const tenantInfo = (companyId: string) => runner.run<{ isDemo: boolean }>('tenant', h.userContext({ companyId, role: 'ceo' }), (uow) => getTenantContext(uow));

describe('G1-13 provision, the happy path and the script identity', () => {
  it('G1-13: one company, configuration, subscription, audit entry and event, all from one transaction', async () => {
    const name = marker('company');
    const before = await writtenByTenant(h);
    const r = await runTenant(provisionArgs({ name }));
    expect(r.code).toBe(0);
    const result = resultOf(r);
    // `ceoUserId` arrives with Phase 2's T3 (§9.17): a UUID when it is there.
    const { ceoUserId, ...rest } = result;
    expect(rest).toEqual({ outcome: 'ok', companyId: expect.any(String), status: 'active', scriptRunId: expect.any(String) });
    if (ceoUserId !== undefined) expect(ceoUserId).toMatch(UUID);
    const id = String(result.companyId);
    expect(id).toMatch(UUID);
    expect(String(result.scriptRunId)).toMatch(UUID);
    expect(outcomeLines(r)).toEqual([{ outcome: 'started', command: 'provision', companyId: id, currency: 'GBP', scriptRunId: result.scriptRunId }]);
    expect(await writtenByTenant(h)).toEqual({
      companies: before.companies! + 1, configurations: before.configurations! + 1, subscriptions: before.subscriptions! + 1,
      audit: before.audit! + 1, outbox: before.outbox! + 1,
    });

    const state = await companyState(h, id);
    expect(state.company).toMatchObject({ name, status: 'active', lifecycle_version: 1, is_demo: false, terminated_at: null });
    expect(state.configuration).toMatchObject({ legal_name: name, default_currency: 'GBP', address: null, contact_email: null, contact_phone: null, website: null, updated_by: null });
    expect(state.subscription?.plan_code).toBe('standard');

    const { audit, event } = tenantPair(state);
    expect(audit).toMatchObject({
      entry_type: 'tenant_provisioned', source_object_type: 'Company', source_object_id: id, actor_role: 'system', actor_id: null,
      causation_event_id: null, causation_actor_id: null, previous_value: null, destination_object_type: null, destination_object_id: null,
      job_id: null, site_id: null, client_id: null, external_reference: null,
    });
    expect(audit.new_value).toEqual({ name, status: 'active', lifecycleVersion: 1, isDemo: false, planCode: 'standard', defaultCurrency: 'GBP' });
    expect(Object.keys(audit.metadata)).toEqual(['platformAdmin']);
    const admin = audit.metadata.platformAdmin;
    expect(Object.keys(admin).filter((k) => k !== 'reason').sort()).toEqual(['command', 'hostAccount', 'operator', 'scriptRunId']);
    expect(admin).toMatchObject({ operator: OPERATOR, command: 'provision', scriptRunId: result.scriptRunId });
    expect(admin.reason ?? null).toBeNull();
    expect(String(admin.hostAccount).length).toBeGreaterThan(0);

    expect(event).toMatchObject({ event_type: 'TenantProvisioned', source_module: 'tenant', source_object_type: 'Company', source_object_id: id, actor_id: null, job_id: null, causation_event_id: null });
    expect(event.payload).toEqual({ companyId: id, isDemo: false, planCode: 'standard', lifecycleVersion: 1 });
    expect(audit.occurred_at).toBe(event.created_at);
  });
});

describe('G1-14 a partial tenant never exists', () => {
  it.each([
    ['audit insert', 'audit.audit_entries', /insert\s+into\s+"?audit"?\."?audit_entries/i],
    ['outbox insert', 'intelligence.event_outbox', /insert\s+into\s+"?intelligence"?\."?event_outbox/i],
    ['subscription insert', 'tenant.subscriptions', /insert\s+into\s+"?tenant"?\."?subscriptions/i],
    ['configuration insert', 'tenant.configurations', /insert\s+into\s+"?tenant"?\."?configurations/i],
  ] as const)('G1-14: the %s is refused', async (_what, table, failing) => {
    const before = await written(h);
    const spy = spyOnStatements();
    let refused: Awaited<ReturnType<typeof runTenant>> | undefined;
    let code: number;
    try {
      code = await withRevoked(h, table, 'INSERT', async () => (refused = await runTenant(provisionArgs())).code);
    } finally {
      spy.restore();
    }
    expect(code).toBe(4);
    expect(outcomeLines(refused!)).toEqual([STARTED, refusal('INTERNAL_ERROR').line]);
    expect(refused!.stdout).toBe('');
    expect(rollbackProblems(spy.statements, /insert\s+into\s+"?tenant"?\."?companies/i, failing)).toEqual([]);
    expect(await written(h)).toEqual(before);
    const tenantBefore = await writtenByTenant(h);
    expect((await runTenant(provisionArgs())).code).toBe(0); // control: privilege restored
    expect(await writtenByTenant(h)).toEqual({
      companies: before.companies! + 1, configurations: before.configurations! + 1, subscriptions: before.subscriptions! + 1,
      audit: tenantBefore.audit! + 1, outbox: tenantBefore.outbox! + 1,
    });
  });
});

describe('G1-15 only a real, active plan', () => {
  it.each([
    ['an unknown code', 'gate_plan_nowhere', 'PLAN_NOT_FOUND'],
    ['an inactive plan', 'gate_plan_inactive', 'PLAN_NOT_ASSIGNABLE'],
    ['the wrong case', 'Standard', 'VALIDATION_ERROR'],
    ['an empty string', '', 'VALIDATION_ERROR'],
  ] as const)('G1-15: %s is refused and writes nothing', async (_what, plan, code) => {
    const before = await written(h);
    const r = await runTenant(provisionArgs({ plan }));
    // A malformed value stops before the `started` line; a plan that is unknown or inactive is found after it.
    if (code === 'VALIDATION_ERROR') assertRefused(r, code, '--plan');
    else assertRefused(r, code, undefined, [STARTED]);
    expect(await written(h)).toEqual(before);
  });
});

describe('G1-16 the demo flag is explicit', () => {
  it.each([[false], [true]])('G1-16: demo=%s reads the same everywhere', async (demo) => {
    const id = await provision({ demo });
    const state = await companyState(h, id);
    expect(state.company?.is_demo).toBe(demo);
    expect(tenantPair(state).event.payload.isDemo).toBe(demo);
    expect(tenantPair(state).audit.new_value.isDemo).toBe(demo);
    const show = await runTenant(['show', '--company', id]);
    expect(show.code).toBe(0);
    expect(Object.keys(resultOf(show)).sort()).toEqual(SHOW_KEYS);
    expect(resultOf(show).isDemo).toBe(demo);
    expect((await tenantInfo(id)).isDemo).toBe(demo);
  });

  it('G1-16: no other option sets the flag', async () => {
    const before = await written(h);
    for (const extra of [['--is-demo'], ['--demo=false'], ['--isDemo', 'true']]) {
      assertRefused(await runTenant([...provisionArgs(), ...extra]), 'USAGE_ERROR');
    }
    expect(await written(h)).toEqual(before);
  });
});

describe('G1-17 input handling', () => {
  it('G1-17: an injection string is stored literally and the schema is intact', async () => {
    const name = "Robert'); DROP TABLE tenant.companies;--";
    const id = await provision({ name });
    expect((await companyState(h, id)).company?.name).toBe(name);
    expect((await h.ownerQuery(`SELECT to_regclass('tenant.companies')::text AS t`)).rows[0]).toEqual({ t: 'tenant.companies' });
  });

  it('G1-17: 200 astral characters are accepted and surrounding spaces are trimmed', async () => {
    const astral = '𝒜'.repeat(200);
    expect((await companyState(h, await provision({ name: astral }))).company?.name).toBe(astral);
    const state = await companyState(h, await provision({ name: '  Acme ' }));
    expect(state.company?.name).toBe('Acme');
    expect(state.configuration?.legal_name).toBe('Acme');
  });

  it.each([
    ['a name with a newline', '--name', { name: 'Two\nLines' }],
    ['201 astral characters', '--name', { name: '𝒜'.repeat(201) }],
    ['an empty name', '--name', { name: '' }],
    ['currency ZZZ', '--currency', { currency: 'ZZZ' }],
    ['the X code XAU', '--currency', { currency: 'XAU' }],
    ['the funds code CLF', '--currency', { currency: 'CLF' }],
    ['currency gbp', '--currency', { currency: 'gbp' }],
    ['currency GBPP', '--currency', { currency: 'GBPP' }],
  ])('G1-17: %s is exit 1 and writes nothing', async (_what, option, options) => {
    const before = await written(h);
    const r = await runTenant(provisionArgs(options));
    assertRefused(r, 'VALIDATION_ERROR', option); // and no `started` line
    const value = Object.values(options)[0]!;
    // As it is, and as a JSON line would escape it.
    if (value.length > 3) for (const form of [value, JSON.stringify(value).slice(1, -1)]) expect(r.stderr).not.toContain(form);
    expect(await written(h)).toEqual(before);
  });

  // §4.1 (v0.7.2): real currencies only; XCD is one of the X codes that are currencies.
  it.each(['GBP', 'XCD'])('G1-17: %s is accepted, echoed in the started line and stored', async (currency) => {
    const r = await runTenant(provisionArgs({ currency }));
    expect(r.code).toBe(0);
    expect(outcomeLines(r)[0]).toMatchObject({ outcome: 'started', currency });
    expect((await companyState(h, String(resultOf(r).companyId))).configuration?.default_currency).toBe(currency);
  });
});

// No §9 row: spec UC-01 (v0.7.3). The flag can never be corrected later, so nothing but a boolean is read as one.
describe('UC-01 isDemo', () => {
  let session: Awaited<ReturnType<typeof openAdmin>>;
  beforeAll(async () => {
    session = await openAdmin();
  });
  afterAll(async () => {
    await session?.close();
  });

  const provisionDirect = (companyId: string, isDemo: unknown) =>
    session.runtime.runInTransactionAs('tenant', session.runtime.createContext(companyId, 'tenant-cli'), (uow) =>
      session.admin.provisionTenant(uow, {
        name: 'Gate Trading Ltd',
        planCode: 'standard',
        defaultCurrency: 'GBP',
        operator: operator('provision'),
        ...(isDemo === undefined ? {} : { isDemo: isDemo as boolean }),
      }),
    );

  it.each([['the string "true"', 'true'], ['the string "false"', 'false'], ['1', 1], ['0', 0], ['null', null], ['an object', {}]])(
    'UC-01: isDemo as %s is InvalidValueError("isDemo", "type") and writes nothing',
    async (_what, isDemo) => {
      const before = await written(h);
      const error = await provisionDirect(randomUUID(), isDemo).then(() => undefined, (e: unknown) => e);
      expect(error).toMatchObject({ name: 'InvalidValueError', field: 'isDemo', rule: 'type' });
      expect(await written(h)).toEqual(before);
    },
  );

  it.each([['absent', undefined, false], ['false', false, false], ['true', true, true]])('UC-01 (control): isDemo %s is stored as %s', async (_what, isDemo, stored) => {
    const id = randomUUID();
    expect(await provisionDirect(id, isDemo).then(() => 'accepted', errorName)).toBe('accepted');
    expect((await companyState(h, id)).company?.is_demo).toBe(stored);
  });
});
