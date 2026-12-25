/** G1-23 (and the last sentence of G1-24): only the platform administrator (spec 9.6; INV-3, INV-11). */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { isScriptRuntimeContext } from '../../../platform/index.ts';
import { createExecutionContext, createSystemContext, toCompanyId, type ExecutionContext, type Registries, type UnitOfWork } from '../../../platform/testing/index.ts';
import { createHarness, recordStatements, type Harness, type StatementRecorder } from '../../support/harness.ts';
import { drainOutbox } from '../../support/outbox-helpers.ts';
import { PROBE_EVENT_TYPES, PROBE_MODULES } from '../../support/probe-modules.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { createPolicyWatch, POLICY_SUBSCRIBERS } from '../../support/phase1/probe-modules.ts';
import { ensureGatePlans } from '../../support/companies.ts';
import { companyState, errorName, openAdmin, operator, written } from '../../support/phase1/tenant-db.ts';

let h: Harness;
let registries: Registries;
let recorder: StatementRecorder;
let session: Awaited<ReturnType<typeof openAdmin>>;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
  recorder = recordStatements(h.pools.app);
  registries = (await h.buildApp({ db: recorder.pool, modules: [...h.kit.modules, tenantModule] })).registries!;
  session = await openAdmin();
});

afterAll(async () => {
  await session?.close();
  await h?.close();
});

type Command = 'provision' | 'suspend' | 'reactivate' | 'terminate' | 'change-plan' | 'show';
const COMMANDS: readonly Command[] = ['provision', 'suspend', 'reactivate', 'terminate', 'change-plan', 'show'];

/** UC-01 … UC-05 and UC-12 with an input that would be accepted, so only the context can be what refuses it. */
function call(command: Command, uow: UnitOfWork, companyId: string): Promise<unknown> {
  const { admin } = session;
  const base = { reason: 'gate reason', operator: operator(command) };
  switch (command) {
    case 'provision':
      return admin.provisionTenant(uow, { name: 'Gate Refused Ltd', planCode: 'standard', defaultCurrency: 'GBP', isDemo: false, operator: base.operator });
    case 'suspend':
      return admin.suspendTenant(uow, base);
    case 'reactivate':
      return admin.reactivateTenant(uow, base);
    case 'terminate':
      return admin.terminateTenant(uow, { ...base, confirmCompanyId: companyId });
    case 'change-plan':
      return admin.changeTenantPlan(uow, { ...base, planCode: 'gate_plan_alt' });
    case 'show':
      return admin.showTenant(uow);
  }
}

/** A company in the state from which `command` is legal; provision gets an id that has no company. */
const target = (command: Command): Promise<string> =>
  command === 'provision' ? Promise.resolve(randomUUID()) : freshCompany(h, { status: command === 'reactivate' ? 'suspended' : 'active' });

const user = (role: 'ceo' | 'pm' | 'worker') => (id: string) => h.userContext({ companyId: id, role });
const system = (component: string) => (id: string) => createSystemContext(id, component);
const CONTEXTS: Array<[string, (companyId: string) => ExecutionContext, string]> = [
  ['a CEO', user('ceo'), 'NotAuthorisedError'],
  ['a PM', user('pm'), 'NotAuthorisedError'],
  ['a worker', user('worker'), 'NotAuthorisedError'],
  ['a portal user', (id) => createExecutionContext({ companyId: toCompanyId(id), actor: { kind: 'portal_user', portalAccountId: randomUUID(), clientId: randomUUID(), role: 'client' } }), 'NotAuthorisedError'],
  ['identity.createInitialCeo', system('identity.createInitialCeo'), 'NotAuthorisedError'],
  ['platform.tenantStatus', system('platform.tenantStatus'), 'NotAuthorisedError'],
  ['tenant-cli without the brand', system('tenant-cli'), 'NotAuthorisedError'],
  ['a spread copy of a script context', (id) => ({ ...session.runtime.createContext(id, 'tenant-cli') }), 'ForgedContextError'],
];

/** Statements that read or write anything; the unit's own opening and closing statements name no table. */
const TOUCHES_DATA = /\b(tenant|audit|intelligence)"?\./i;

// the last alternative is the platform's identity check, sent ahead of a unit's first statement
const OPENS_OR_CLOSES = /^\s*(begin|commit|rollback)\b|set_config\(|current_setting\('app\.company_id'/i;

/** No input or operator value in a refusal line. */
function expectNoValue(line: string): void {
  const values = ['gate reason', 'Gate Refused', 'Gate Operator', 'gate-host', 'gate_plan_alt', 'GBP', 'hostAccount', 'scriptRunId'];
  expect(values.filter((v) => line.includes(v))).toEqual([]);
}

describe('G1-23 only the platform administrator', () => {
  const cases = CONTEXTS.flatMap(([who, context, error]) => COMMANDS.map((command) => [who, command, context, error] as const));

  it.each(cases)('G1-23: %s calling %s is refused before any SQL', async (_who, command, context, error) => {
    const id = await target(command);
    const counts = await written(h);
    const before = await companyState(h, id);
    session.logs.clear();
    recorder.clear();
    const outcome = await registries.runner
      .run('tenant', context(id), (uow) => call(command, uow, id))
      .then(() => 'accepted', errorName);
    expect(outcome).toBe(error);
    expect(recorder.statements.filter((s) => TOUCHES_DATA.test(s))).toEqual([]);
    if (error === 'NotAuthorisedError') {
      // the unit was opened and closed, and nothing else was sent
      expect(recorder.statements.length).toBeGreaterThan(0);
      expect(recorder.statements.filter((s) => !OPENS_OR_CLOSES.test(s))).toEqual([]);
      expect(recorder.statements.at(-1)).toMatch(/^\s*rollback/i);
    } else {
      expect(recorder.statements).toEqual([]); // the platform refused the copy before opening anything
    }
    expect(await written(h)).toEqual(counts);
    expect(await companyState(h, id)).toEqual(before);
    if (error === 'NotAuthorisedError') {
      const warnings = session.logs.atLevel('WARN');
      expect(warnings.length).toBe(1);
      const actor = context(id).actor; // for a user or portal actor, `component` holds the actor kind
      expect(warnings[0]).toMatchObject({ companyId: id, command, component: actor.kind === 'system' ? actor.component : actor.kind });
      const line = JSON.stringify(warnings[0]);
      expect(line).not.toContain('gate reason');
      expectNoValue(line);
    } else {
      expect(session.logs.lines()).toEqual([]); // a forged context: the module logs nothing
    }
  });

  it('G1-23 (control): the recorder sees tenant SQL sent through the same runner', async () => {
    const id = await freshCompany(h);
    recorder.clear();
    await registries.runner.run('tenant', h.userContext({ companyId: id, role: 'ceo' }), (uow) => uow.tx.execute(sql`SELECT status FROM tenant.companies`));
    expect(recorder.statements.filter((s) => TOUCHES_DATA.test(s)).length).toBe(1);
    expect(recorder.statements.filter((s) => !TOUCHES_DATA.test(s) && !OPENS_OR_CLOSES.test(s))).toEqual([]);
  });

  it.each(COMMANDS)('G1-23 (control): a runtime context is accepted for %s', async (command) => {
    const id = await target(command);
    await session.runtime.runInTransactionAs('tenant', session.runtime.createContext(id, 'tenant-cli'), (uow) => call(command, uow, id));
    expect((await companyState(h, id)).audit.length).toBe(command === 'show' ? 0 : 1); // a read audits nothing
  });

  // The brand cannot be put on a fake, so this cannot show that causation ALONE refuses it (that is the module's
  // unit test of assertPlatformAdministrator).
  it.each(COMMANDS)('G1-23: a fake tenant-cli context with causation is refused by %s before any SQL', async (command) => {
    const companyId = randomUUID();
    let touched = 0;
    const untouchable = new Proxy({}, { get: () => { touched += 1; throw new Error('gate: the refused use case touched the unit'); } });
    const fake = {
      context: { companyId, actor: { kind: 'system', component: 'tenant-cli' }, causation: { eventId: randomUUID(), actorId: null } },
      tx: untouchable,
      audit: untouchable,
      events: untouchable,
    } as unknown as UnitOfWork;
    const outcome = await Promise.resolve().then(() => call(command, fake, companyId)).then(() => 'accepted', errorName);
    expect(outcome).toBe('NotAuthorisedError');
    expect(touched).toBe(0);
  });

  it('G1-23 / G1-24: a subscriber built by the worker has its own name and causation, no brand, and is refused', async () => {
    const companyId = await freshCompany(h);
    const policy = createPolicyWatch();
    const seen: Array<{ command: Command; component: string | undefined; caused: boolean; branded: boolean; outcome: string }> = [];
    policy.on(POLICY_SUBSCRIBERS.any, async (_event, uow) => {
      const actor = uow.context.actor;
      for (const command of COMMANDS) {
        const outcome = await call(command, uow, companyId).then(() => 'accepted', errorName);
        seen.push({ command, component: actor.kind === 'system' ? actor.component : undefined, caused: uow.context.causation !== null, branded: isScriptRuntimeContext(uow.context), outcome });
      }
    });
    await drainOutbox(h);
    const worker = await h.createTestWorker({ modules: [...h.kit.modules, tenantModule, policy.module] });
    await h.run(PROBE_MODULES.alpha, h.userContext({ companyId }), (uow) =>
      uow.events.record({ eventType: PROBE_EVENT_TYPES.plain, sourceObjectType: 'probe', sourceObjectId: randomUUID(), payload: { n: 1 } }),
    );
    const before = await companyState(h, companyId);
    session.logs.clear();
    await worker.worker.runOnce();
    await worker.stop();
    expect(seen).toEqual(COMMANDS.map((command) => ({ command, component: POLICY_SUBSCRIBERS.any, caused: true, branded: false, outcome: 'NotAuthorisedError' })));
    const warnings = session.logs.atLevel('WARN');
    expect(warnings.map((w) => [w.command, w.component, w.companyId])).toEqual(COMMANDS.map((command) => [command, POLICY_SUBSCRIBERS.any, companyId]));
    for (const line of warnings) expectNoValue(JSON.stringify(line));
    const after = await companyState(h, companyId);
    expect({ ...after, outbox: [] }).toEqual({ ...before, outbox: [] }); // the probe event's own delivery columns move
    expect(after.outbox.map((e) => e.event_type)).toEqual([PROBE_EVENT_TYPES.plain]);
  });
});
