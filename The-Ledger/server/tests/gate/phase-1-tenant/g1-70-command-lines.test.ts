/**
 * G1-70, the administrator commands: the only log lines that name one are the WARN lines for refused commands, with
 * the component, the command and the company id (spec 5.2, 9.14). A successful command logs nothing that names it.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { UnitOfWork } from '../../../platform/testing/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Registries } from '../../../platform/testing/index.ts';
import { ensureGatePlans } from '../../support/companies.ts';
import { freshCompany } from '../../support/phase1/companies.ts';
import { callCommand, COMMANDS } from '../../support/phase1/tenant-commands.ts';
import { errorName, openAdmin, type ScriptCommand } from '../../support/phase1/tenant-db.ts';

let h: Harness;
let registries: Registries;
let session: Awaited<ReturnType<typeof openAdmin>>;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  await ensureGatePlans(h);
  session = await openAdmin();
  registries = (await h.buildApp()).registries!;
});
afterAll(async () => {
  await session?.close();
  await h?.close();
});

const NAMES_A_COMMAND = /\b(provision|provisionTenant|suspend|suspendTenant|reactivate|reactivateTenant|terminate|terminateTenant|change-plan|changeTenantPlan|show|showTenant)\b/;
const naming = () => session.logs.lines().filter((line) => 'command' in line || NAMES_A_COMMAND.test(String(line.message)));

const call = (command: ScriptCommand, uow: UnitOfWork, companyId: string) => callCommand(session, command, uow, companyId);

const run = (command: ScriptCommand, id: string) =>
  session.runtime.runInTransactionAs('tenant', session.runtime.createContext(id, 'tenant-cli'), (uow) => call(command, uow, id));

describe('G1-70 lines that name an administrator command', () => {
  it('G1-70: a successful command logs no line that names it', async () => {
    const id = randomUUID();
    session.logs.clear();
    // every command once, in an order in which each succeeds
    for (const command of ['provision', 'change-plan', 'suspend', 'reactivate', 'show', 'terminate'] as const) await run(command, id);
    expect(naming()).toEqual([]);
    // refused for the state, not the caller: the script reports it; the module logs nothing naming the command
    expect(await run('reactivate', id).then(() => 'accepted', errorName)).toBe('InvalidTenantTransitionError');
    expect(naming()).toEqual([]);
  });

  it.each(COMMANDS)('G1-70: a refused caller of %s gets one WARN line naming component, command and company', async (command) => {
    const id = command === 'provision' ? randomUUID() : await freshCompany(h);
    session.logs.clear();
    const outcome = await registries.runner
      .run('tenant', h.userContext({ companyId: id, role: 'ceo' }), (uow) => call(command, uow, id))
      .then(() => 'accepted', errorName);
    expect(outcome).toBe('NotAuthorisedError');
    const lines = naming();
    expect(lines.map((l) => l.level)).toEqual(['WARN']);
    expect(lines[0]).toMatchObject({ command, companyId: id });
    expect(typeof lines[0]!.component).toBe('string');
  });
});
