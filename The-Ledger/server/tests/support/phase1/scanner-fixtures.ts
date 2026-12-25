/**
 * The G1-24 fixture table (SC-1 ... SC-18). Each fixture is one file that breaks exactly one rule; `clean` rows are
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
  f('control-cli-without-loader', 'server/scripts/tenant.ts', 'P1-cli-environment', 'export const run = () => 0;'),
  f('control-test-surface', 'server/tests/gate/x.test.ts', undefined, "import { tenantModule } from '../../modules/tenant/index.ts';", "import { createTenantAdmin } from '../../modules/tenant/admin.ts';", 'export const s = [tenantModule, createTenantAdmin];'),
  f('control-tenant', `${TENANT}/admin.ts`, undefined, "export const COMPONENT = 'tenant-cli';"),
];
