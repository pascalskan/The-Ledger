/**
 * The G1-24 fixture table (SC-1 ... SC-18, then Phase 2's SC-19 on). Each fixture is one file that breaks exactly one rule; `clean` rows are
 * controls that must not be flagged. Sources are strings, so neither `tsc` nor the real-tree scan sees them.
 */
export interface ScannerFixture {
  readonly id: string;
  readonly path: string;
  readonly text: string;
  /** The one rule that must be reported; undefined for a control. */
  readonly rule?: string;
}

const f = (id: string, path: string, rule: string | undefined, ...lines: string[]): ScannerFixture => ({
  id,
  path,
  text: lines.join('\n'),
  ...(rule === undefined ? {} : { rule }),
});

const ALPHA = 'server/modules/alpha/application/service.ts';
const TENANT = 'server/modules/tenant';
const SCRIPT = 'server/scripts/other.ts';
const system = "from '../platform/system/index.ts';";
const IDENTITY_SCRIPT = 'server/scripts/identity.ts';
const identityAdmin = "import { createIdentityAdmin } from '../modules/identity/admin.ts';";
const loader = `import { loadCliEnvironment, openScriptRuntime } ${system}`;
const WORKER = 'server/platform/auth/password-worker.cjs';

export const SCANNER_FIXTURES: readonly ScannerFixture[] = [
  f('SC-1', ALPHA, 'P1-cli-literal', "export const component = 'tenant-cli';"),
  f('SC-2', SCRIPT, 'P1-cli-literal', 'export const component = `tenant-cli`;'),
  f('SC-3', SCRIPT, 'P1-script-context', `import { createSystemContext } ${system}`, "export const c = createSystemContext('id', 'x');"),
  f('SC-3-alias', SCRIPT, 'P1-script-context', `import { createSystemContext as make } ${system}`, "export const c = make('id', 'x');"),
  f('SC-4', ALPHA, '2', `import { createTenantAdmin } from '../../tenant/admin.ts';`, 'export const a = createTenantAdmin;'),
  f('SC-5', SCRIPT, 'P1-admin-import', `import { createTenantAdmin } from '../modules/tenant/admin.ts';`, 'export const a = createTenantAdmin;'),
  f('SC-6', SCRIPT, '13', 'export const url = process.env.LEDGER_APP_DATABASE_URL;'),
  f('SC-7a', SCRIPT, '10', "import pg from 'pg';", 'export const p = pg;'),
  f('SC-7b', SCRIPT, '10', "import { eq } from 'drizzle-orm';", 'export const p = eq;'),
  f('SC-7c', SCRIPT, '8', "import { modules } from '../modules/registry.ts';", 'export const p = modules;'),
  f('SC-8', SCRIPT, 'P1-script-sql', "export const q = 'SELECT status FROM tenant.companies';"),
  f('SC-8-lower', SCRIPT, 'P1-script-sql', "export const q = (uow: any) => uow.tx.execute('select status from tenant.companies');"),
  f('SC-8-columns', SCRIPT, 'P1-script-sql', "export const q = 'Select company_id, status as s From companies where 1 = 1';"),
  f('SC-8-template', SCRIPT, 'P1-script-sql', 'export const q = (c: string) => `select ${c} from companies`;'),
  f('SC-8-insert', SCRIPT, 'P1-script-sql', "export const q = 'insert into tenant.plans (code) values ($1)';"),
  f('SC-8-update', SCRIPT, 'P1-script-sql', "export const q = 'update tenant.companies set status = $1';"),
  f('SC-8-delete', SCRIPT, 'P1-script-sql', "export const q = 'delete from tenant.plans where code = $1';"),
  f('SC-8-truncate', SCRIPT, 'P1-script-sql', "export const q = 'truncate tenant.plans cascade';"),
  f(
    'control-english',
    SCRIPT,
    undefined,
    "export const help = 'Please select a plan from the list. To update the settings, set the values. You cannot delete from the list here.';",
    "export const more = 'Insert into the form the name; long names truncate on screen. Select one and update it.';",
  ),
  f('SC-9', ALPHA, '2', `import { repo } from '../../tenant/infrastructure/repo.ts';`, 'export const r = repo;'),
  f('SC-10a', `${TENANT}/infrastructure/repo.ts`, '10', "import pg from 'pg';", 'export const p = pg;'),
  f('SC-10b', `${TENANT}/infrastructure/repo.ts`, '10', "export const t = 'intelligence.event_outbox';"),
  f('SC-10c', `${TENANT}/infrastructure/repo.ts`, '10', 'export const e = process.env.X;'),
  f('SC-11a', `${TENANT}/index.ts`, '12', "export { status } from './application/ports/tenant-status.impl.ts';"),
  f('SC-11b', `${TENANT}/index.ts`, '12', "export { createTenantAdmin } from './admin.ts';"),
  f('SC-12', `${TENANT}/domain/company.ts`, '3', "import { AppError } from '../../../platform/index.ts';", 'export const e = AppError;'),
  f('SC-13', 'server/tests/gate/x.test.ts', '2', "import { repo } from '../../modules/tenant/infrastructure/repo.ts';", 'export const r = repo;'),
  f('SC-13-application', 'server/tests/gate/x.test.ts', '2', "import { queries } from '../../modules/tenant/application/tenant-queries.ts';", 'export const q = queries;'),
  f('SC-13-domain', 'server/tests/gate/x.test.ts', '2', "import { Company } from '../../modules/tenant/domain/company.ts';", 'export const c = Company;'),
  f('SC-14', 'server/tests/gate/x.test.ts', '12', "import { status } from '../../modules/tenant/application/ports/tenant-status.impl.ts';", 'export const s = status;'),
  f('SC-15', `${TENANT}/infrastructure/repo.ts`, '10', "import { sql } from 'drizzle-orm';", "export const q = sql.raw('1');"),
  f('SC-16', `${TENANT}/application/service.ts`, '8', "import { modules } from '../../registry.ts';", 'export const m = modules;'),
  f('SC-17a', SCRIPT, 'P1-runner-reset', 'export const options = { installRunner: () => undefined };'),
  f('SC-17b', ALPHA, 'P1-runner-reset', 'export function reset(x: { resetDefaultRunnerForTests(): void }) { x.resetDefaultRunnerForTests(); }'),
  f('SC-18a', SCRIPT, 'P1-runtime-reference', `import { openScriptRuntime } ${system}`, 'export const o = openScriptRuntime;'),
  f('SC-18a-alias', SCRIPT, 'P1-runtime-reference', `import { openScriptRuntime as open } ${system}`, 'export const o = open;'),
  f('SC-18c', 'server/platform/http/x.ts', 'P1-runtime-reference', "import { openScriptRuntime } from '../system/index.ts';", 'export const o = openScriptRuntime;'),
  f('SC-18b', 'server/index.ts', 'P1-runtime-reference', 'export const b = (x: { buildRegistries(): void }) => x.buildRegistries();'),

  f(
    'control-cli',
    'server/scripts/tenant.ts',
    undefined,
    `import { loadCliEnvironment, openScriptRuntime } ${system}`,
    "import { tenantModule } from '../modules/tenant/index.ts';",
    "import { createTenantAdmin } from '../modules/tenant/admin.ts';",
    "import { parseArgs } from 'node:util';",
    "export const run = () => [loadCliEnvironment(), openScriptRuntime, tenantModule, createTenantAdmin, parseArgs, 'tenant-cli'];",
  ),
  f('SC-6-cli', 'server/scripts/tenant.ts', '13', `import { loadCliEnvironment } ${system}`, 'export const run = () => [loadCliEnvironment(), process.env.LEDGER_APP_DATABASE_URL];'),
  f('SC-script-import', SCRIPT, 'P1-script-import', "import { z } from 'zod';", 'export const s = z;'),
  f('SC-process-script', 'server/platform/http/y.ts', 'P1-runtime-reference', "export const o = { process: 'script' };"),
  f('control-process-script', 'server/platform/system/y.ts', undefined, "export const o = { process: 'script' };"),
  f('control-cli-without-loader', 'server/scripts/tenant.ts', 'P1-cli-environment', 'export const run = () => 0;'),
  f('control-test-surface', 'server/tests/gate/x.test.ts', undefined, "import { tenantModule } from '../../modules/tenant/index.ts';", "import { createTenantAdmin } from '../../modules/tenant/admin.ts';", 'export const s = [tenantModule, createTenantAdmin];'),
  f('control-tenant', `${TENANT}/admin.ts`, undefined, "export const COMPONENT = 'tenant-cli';"),

  // --- Phase 2: the second script, identity/admin.ts and the one JavaScript file (Phase 1 §9.17, G2-114) ---------
  f('control-identity-cli', IDENTITY_SCRIPT, undefined, loader, identityAdmin, "import { identityModule } from '../modules/identity/index.ts';", 'export const run = () => [loadCliEnvironment(), openScriptRuntime, identityModule, createIdentityAdmin];'),
  f('control-cli-identity-admin', 'server/scripts/tenant.ts', undefined, loader, identityAdmin, 'export const run = () => [loadCliEnvironment(), openScriptRuntime, createIdentityAdmin];'),
  f('SC-19-other-script', SCRIPT, 'P1-admin-import', identityAdmin, 'export const a = createIdentityAdmin;'),
  f('SC-19-platform', 'server/platform/http/z.ts', '8', "import { createIdentityAdmin } from '../../modules/identity/admin.ts';", 'export const a = createIdentityAdmin;'),
  f('SC-19-module', ALPHA, '2', "import { createIdentityAdmin } from '../../identity/admin.ts';", 'export const a = createIdentityAdmin;'),
  f('SC-19-index', 'server/modules/identity/index.ts', '12', "export { createIdentityAdmin } from './admin.ts';"),
  f('SC-19-reexport-module', 'server/modules/identity/other.ts', 'P1-admin-import', "export * from './admin.ts';"),
  f('SC-19-reexport-script', IDENTITY_SCRIPT, 'P1-admin-import', loader, "export { createIdentityAdmin } from '../modules/identity/admin.ts';", 'export const run = () => [loadCliEnvironment(), openScriptRuntime];'),
  f('SC-20-tenant-admin', IDENTITY_SCRIPT, 'P1-admin-import', loader, "import { createTenantAdmin } from '../modules/tenant/admin.ts';", 'export const run = () => [loadCliEnvironment(), openScriptRuntime, createTenantAdmin];'),
  f('SC-21-tenant-cli-literal', IDENTITY_SCRIPT, 'P1-cli-literal', loader, "export const run = () => [loadCliEnvironment(), openScriptRuntime, 'tenant-cli'];"),
  f('SC-22-without-loader', IDENTITY_SCRIPT, 'P1-cli-environment', 'export const run = () => 0;'),
  f('control-identity-admin-test', 'server/tests/gate/x.test.ts', undefined, "import { createIdentityAdmin } from '../../modules/identity/admin.ts';", 'export const s = createIdentityAdmin;'),
  f('control-password-worker', WORKER, undefined, "const { parentPort } = require('node:worker_threads');", "const bcrypt = require('bcryptjs');", 'parentPort.postMessage(bcrypt);'),
  f('SC-23-other-require', WORKER, 'P2-javascript', "const fs = require('node:fs');", 'module.exports = fs;'),
  f('SC-23-alias', WORKER, 'P2-javascript', 'const load = require;', "module.exports = load('bcryptjs');"),
  f('SC-23-computed', WORKER, 'P2-javascript', 'module.exports = (name) => require(name);'),
  f('SC-23-dynamic-import', WORKER, 'P2-javascript', "module.exports = import('node:fs');"),
  f('SC-24-platform-js', 'server/platform/auth/other.cjs', 'P2-javascript', "module.exports = require('bcryptjs');"),
  f('SC-24-module-js', 'server/modules/identity/helper.js', 'P2-javascript', 'export const x = 1;'),
  f('SC-24-module-mjs', 'server/modules/identity/helper.mjs', 'P2-javascript', 'export const x = 1;'),
];
