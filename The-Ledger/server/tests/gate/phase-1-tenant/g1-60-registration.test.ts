/** G1-60: the module registers exactly the six audit types and six events, and no other module can write them. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createScriptLogger, openScriptRuntime, type ScriptRuntime } from '../../../platform/system/index.ts';
import type { UnitOfWork } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { createLogCapture } from '../../support/log-capture.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { CASES } from '../../support/phase1/tenant-records.ts';
import { testUrls } from '../../support/test-env.ts';

let h: Harness;
let runtime: ScriptRuntime;
const capture = createLogCapture();

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  runtime = await openScriptRuntime(
    [tenantModule, { name: 'gate_foreign' }],
    { NODE_ENV: 'test', LEDGER_APP_DATABASE_URL: testUrls().app },
    { installRunner: () => undefined, logger: createScriptLogger('debug', capture.destination) },
  );
});
afterAll(async () => {
  await runtime?.close();
  await h?.close();
});

const sorted = (list: ReadonlyArray<{ type: string; jobRequired?: boolean }> | undefined) =>
  [...(list ?? [])].map((t) => ({ type: t.type, jobRequired: t.jobRequired })).sort((a, b) => a.type.localeCompare(b.type));
const expected = (types: readonly string[]) => sorted(types.map((type) => ({ type, jobRequired: false })));

describe('G1-60 the registration', () => {
  it('G1-60: owner tenant, exactly six audit types and six event types, none needing a job', () => {
    expect(tenantModule.name).toBe('tenant');
    expect(sorted(tenantModule.auditEntryTypes)).toEqual(expected(Object.values(CASES).map((c) => c.audit)));
    expect(sorted(tenantModule.producesEvents)).toEqual(expected(Object.keys(CASES)));
  });

  const writes: Array<[string, (uow: UnitOfWork, id: string) => Promise<unknown>, string]> = [
    ['append tenant_suspended', (uow, id) => uow.audit.append({ entryType: 'tenant_suspended', sourceObjectType: 'Company', sourceObjectId: id }), 'AuditEntryTypeError'],
    ['record TenantSuspended', (uow, id) => uow.events.record({ eventType: 'TenantSuspended', sourceObjectType: 'Company', sourceObjectId: id, payload: { n: 1 } }), 'EventTypeError'],
  ];

  it.each(writes)('G1-60: another module cannot %s, and its unit cannot commit', async (_what, write, error) => {
    const company = await freshCompany(h);
    const id = randomUUID();
    const count = async () =>
      (await h.ownerQuery(
        `SELECT source_object_id FROM audit.audit_entries WHERE source_object_id = $1
          UNION ALL SELECT source_object_id FROM intelligence.event_outbox WHERE source_object_id = $1`,
        [id],
      )).rows.length;
    const run = (module: string, work: (uow: UnitOfWork) => Promise<unknown>) =>
      runtime.runInTransactionAs(module, runtime.createContext(company, 'tenant-cli'), work);
    let caught = '';
    await expect(run('gate_foreign', (uow) => write(uow, id).catch((e: Error) => void (caught = e.name)))).rejects.toBeDefined();
    expect(caught).toBe(error);
    expect(await count()).toBe(0);
    await run('tenant', (uow) => write(uow, id)); // the control: the owner can
    expect(await count()).toBe(1);
  });
});
