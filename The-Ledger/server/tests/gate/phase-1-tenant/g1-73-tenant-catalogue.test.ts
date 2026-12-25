/** G1-73 (a) and (e): the script runtime opened with the real tenant module, as `server/scripts/tenant.ts` does. */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createScriptLogger, openScriptRuntime, type ScriptRuntime } from '../../../platform/system/index.ts';
import { resetDefaultRunnerForTests } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { createLogCapture } from '../../support/log-capture.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { testUrls } from '../../support/test-env.ts';

let h: Harness;
let runtime: ScriptRuntime | undefined;
const capture = createLogCapture();

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterEach(async () => {
  await runtime?.close();
  runtime = undefined;
  resetDefaultRunnerForTests();
});
afterAll(async () => {
  await h?.close();
});

/** With the default `installRunner`, so this is the start-up the real script does. */
const open = () =>
  openScriptRuntime([tenantModule], { NODE_ENV: 'test', LEDGER_APP_DATABASE_URL: testUrls().app }, { logger: createScriptLogger('debug', capture.destination) });

const rows = async (id: string) =>
  (await h.ownerQuery<{ entry_type: string }>('SELECT entry_type FROM audit.audit_entries WHERE source_object_id = $1 ORDER BY sequence_no', [id])).rows.map((r) => r.entry_type);

describe('G1-73 the script runtime with the tenant module', () => {
  it('G1-73(e): it opens, although nothing in this process requires the port the module provides', async () => {
    runtime = await open();
    expect(runtime.dbRole).toBe('ledger_app');
  });

  it('G1-73(a): a registered tenant type is accepted; gate_test_probe is refused and poisons the unit', async () => {
    runtime = await open();
    const company = await freshCompany(h);
    const append = (entryType: string, sourceObjectId: string, swallow = false) =>
      runtime!.runInTransactionAs('tenant', runtime!.createContext(company, 'tenant-cli'), async (uow) => {
        await uow.audit.append({ entryType: 'tenant_suspended', sourceObjectType: 'Company', sourceObjectId });
        const second = uow.audit.append({ entryType, sourceObjectType: 'Company', sourceObjectId });
        await (swallow ? second.catch(() => undefined) : second);
      });
    const good = randomUUID();
    await append('tenant_reactivated', good);
    expect(await rows(good)).toEqual(['tenant_suspended', 'tenant_reactivated']);
    for (const swallow of [false, true]) {
      const id = randomUUID();
      const outcome = await append('gate_test_probe', id, swallow).then(() => 'committed', (e: Error) => e.name);
      if (!swallow) expect(outcome).toBe('AuditEntryTypeError');
      else expect(outcome).not.toBe('committed');
      expect(await rows(id)).toEqual([]);
    }
  });
});
