/**
 * G1-73 (b), (c), (d), (f), (g) at PLATFORM level, with test-owned modules: a script runtime writes only what its
 * own modules register (spec 5.7). (a) and (e), which open it with the tenant module, are in their own file.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { tenantStatusPort } from '../../../platform/index.ts';
import { createScriptLogger, openScriptRuntime, type ScriptRuntime } from '../../../platform/system/index.ts';
import {
  bind,
  buildRegistries,
  definePort,
  resetDefaultRunnerForTests,
  type ModuleRegistration,
} from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { createLogCapture } from '../../support/log-capture.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { spawnCli } from '../../support/phase1/spawn-cli.ts';
import { testUrls } from '../../support/test-env.ts';
import { PROCESS_TEST_TIMEOUT_MS } from '../../support/latch.ts';

let h: Harness;
const capture = createLogCapture();
const logger = createScriptLogger('debug', capture.destination);
const env = () => ({ NODE_ENV: 'test', LEDGER_APP_DATABASE_URL: testUrls().app });
const opened: ScriptRuntime[] = [];

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterEach(async () => {
  await Promise.all(opened.splice(0).map((r) => r.close()));
  resetDefaultRunnerForTests();
});
afterAll(async () => {
  await h?.close();
});

async function open(modules: ModuleRegistration[]): Promise<ScriptRuntime> {
  const runtime = await openScriptRuntime(modules, env(), { logger });
  opened.push(runtime);
  return runtime;
}

const entryType = (type: string) => ({ type, jobRequired: false });
const scriptModule: ModuleRegistration = { name: 'gate_script', auditEntryTypes: [entryType('gate_script_type')] };

/** Appends one entry of `type` in a unit bound to `module`; returns what happened and how many rows are there. */
async function append(runtime: ScriptRuntime, module: string, type: string): Promise<{ outcome: string; rows: number }> {
  const id = randomUUID();
  // a real company: an entry for an absent one is refused by the database, for the wrong reason
  const company = await freshCompany(h);
  const outcome = await runtime
    .runInTransactionAs(module, runtime.createContext(company, 'tenant-cli'), (uow) =>
      uow.audit.append({ entryType: type, sourceObjectType: 'probe', sourceObjectId: id }),
    )
    .then(() => 'committed', (error: Error) => error.name);
  const found = await h.ownerQuery('SELECT 1 FROM audit.audit_entries WHERE source_object_id = $1', [id]);
  return { outcome, rows: found.rows.length };
}

describe('G1-73 (platform level) the script has its own catalogue', () => {
  it('G1-73(a)(b): a type its modules register is written, any other is refused, and nothing is left behind', async () => {
    const runtime = await open([scriptModule]);
    expect(await append(runtime, 'gate_script', 'gate_script_type')).toEqual({ outcome: 'committed', rows: 1 });
    expect(await append(runtime, 'gate_script', 'gate_test_probe')).toEqual({ outcome: 'AuditEntryTypeError', rows: 0 });
    // a refused append poisons the unit, even when the work swallows the error
    const good = randomUUID();
    let caught = '';
    await expect(
      runtime.runInTransactionAs('gate_script', runtime.createContext(await freshCompany(h), 'tenant-cli'), async (uow) => {
        await uow.audit.append({ entryType: 'gate_script_type', sourceObjectType: 'probe', sourceObjectId: good });
        await uow.audit
          .append({ entryType: 'gate_test_probe', sourceObjectType: 'probe', sourceObjectId: good })
          .catch((error: Error) => void (caught = error.name));
      }),
    ).rejects.toBeDefined();
    expect(caught).toBe('AuditEntryTypeError');
    expect((await h.ownerQuery('SELECT 1 FROM audit.audit_entries WHERE source_object_id = $1', [good])).rows).toEqual([]);
  });

  it('G1-73(b): opened with no modules, the tenant type is refused', async () => {
    const runtime = await open([]);
    expect(await append(runtime, 'tenant', 'tenant_provisioned')).toEqual({ outcome: 'AuditEntryTypeError', rows: 0 });
  });

  it('G1-73(c): two registrations claiming one type are a start-up error naming the type', async () => {
    const other: ModuleRegistration = { name: 'gate_other', auditEntryTypes: [entryType('gate_script_type')] };
    await expect(open([scriptModule, other])).rejects.toThrow(/gate_script_type/);
  });

  it('G1-73(d): a second runtime needs a reset, which only a test process may do', async () => {
    await open([scriptModule]);
    await expect(open([scriptModule])).rejects.toThrow(/already installed/);
    resetDefaultRunnerForTests();
    await expect(open([scriptModule])).resolves.toBeDefined();

    const child = await spawnCli({ script: 'server/tests/support/phase1/reset-outside-vitest.cli.ts', env: {}, capture });
    expect({ code: child.code, stdout: child.stdout }).toEqual({ code: 0, stdout: 'refused\n' });
  }, PROCESS_TEST_TIMEOUT_MS);

  it('G1-73(f): no router, public-route, subscriber or port factory of its modules is called', async () => {
    const calls: string[] = [];
    const boom = (factory: string) => () => {
      calls.push(factory);
      throw new Error(`gate: the ${factory} factory was called`);
    };
    const port = definePort<{ read(): void }>('gate_script.probe');
    await open([
      {
        name: 'gate_script',
        providesPorts: [bind(port, boom('port'))],
        requiresPorts: [definePort<object>('gate_nobody.provides')],
        apiRouters: { '/__gatescript': boom('apiRouter') },
        portalRouters: { '/__gatescript': boom('portalRouter') },
        publicRoutes: [{ surface: 'api', method: 'GET', path: '/__gatescript/ping', handler: boom('publicRoute') }],
        subscribers: boom('subscribers'),
      },
    ]);
    expect(calls).toEqual([]);
  });

  // A script runtime hands out no `ports` accessor to anyone, so the platform's own is the one there is to ask.
  it('G1-73(g): a script build wires no port implementation, even with a provider', () => {
    const provider: ModuleRegistration = { name: 'gate_script', providesPorts: [bind(tenantStatusPort, () => ({ getStatus: async () => null, getStatusAndVersion: async () => null }))] };
    for (const modules of [[], [provider]]) {
      const registries = buildRegistries({ modules, process: 'script', pool: h.pools.app, logger, nodeEnv: 'test' });
      expect(() => registries.platformPorts.tenantStatus()).toThrow(expect.objectContaining({ name: 'RegistryError' }));
    }
  });
});
