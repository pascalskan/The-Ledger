/**
 * What the tenant tests share that does NOT go through the script: a script runtime with the administrator functions,
 * and reading what was written.
 */
import { randomUUID } from 'node:crypto';
import { createTenantAdmin } from '../../../modules/tenant/admin.ts';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createScriptLogger, openScriptRuntime } from '../../../platform/system/index.ts';
import type { Harness } from '../harness.ts';
import { createLogCapture, forbidInLogs, type LogCapture } from '../log-capture.ts';
import { testUrls } from '../test-env.ts';

export const OPERATOR = 'Gate Operator';

/** The company row lock the lifecycle and plan commands take (spec 5.3). */
export const COMPANY_ROW_LOCK = 'SELECT 1 FROM tenant.companies WHERE company_id = $1 FOR NO KEY UPDATE';

/** Holds a company's configuration row against any update of it. */
export const CONFIGURATION_ROW_LOCK = 'SELECT 1 FROM tenant.configurations WHERE company_id = $1 FOR UPDATE';

// The test database is shared, so most runs meet a company that is already there: the second is asked for (Phase 1 §9.17).
export const scriptEnv = (): Record<string, string> => ({
  LEDGER_APP_DATABASE_URL: testUrls().app,
  LEDGER_TEST_SECOND_COMPANY: '1',
  NODE_ENV: 'development',
  LOG_LEVEL: 'debug',
});

/** Rows in the five tables a tenant use case can write. For "nothing is written". */
export async function written(h: Harness): Promise<Record<string, number>> {
  const r = await h.ownerQuery<Record<string, number>>(
    `SELECT (SELECT count(*) FROM tenant.companies)::int AS companies, (SELECT count(*) FROM tenant.configurations)::int AS configurations,
            (SELECT count(*) FROM tenant.subscriptions)::int AS subscriptions, (SELECT count(*) FROM audit.audit_entries)::int AS audit,
            (SELECT count(*) FROM intelligence.event_outbox)::int AS outbox`,
  );
  return r.rows[0]!;
}

/** The tenant module's audit types and its events' source (spec 8, 7): what a Phase 1 assertion about "the entry" means. */
export const TENANT_AUDIT_TYPES: readonly string[] = [
  'tenant_provisioned', 'tenant_suspended', 'tenant_reactivated', 'tenant_terminated', 'tenant_plan_changed', 'tenant_configuration_updated',
];

/** `written`, counting the tenant module's audit entries and events only: `provision` also writes Identity's (Phase 2 §9.17). */
export async function writtenByTenant(h: Harness): Promise<Record<string, number>> {
  const r = await h.ownerQuery<{ audit: number; outbox: number }>(
    `SELECT (SELECT count(*) FROM audit.audit_entries WHERE entry_type = ANY($1))::int AS audit,
            (SELECT count(*) FROM intelligence.event_outbox WHERE source_module = 'tenant')::int AS outbox`,
    [TENANT_AUDIT_TYPES],
  );
  return { ...(await written(h)), ...r.rows[0]! };
}

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface CompanyState {
  readonly company: Row | undefined;
  readonly configuration: Row | undefined;
  readonly subscription: (Row & { plan_code: string }) | undefined;
  readonly audit: Row[];
  readonly outbox: Row[];
}

/**
 * Everything held about one company, timestamps as the database prints them (microseconds kept). `audit` and `outbox`
 * leave Identity's rows out (`provision` writes some, from Phase 2's T3); `written` still counts everyone's.
 */
export async function companyState(h: Harness, id: string): Promise<CompanyState> {
  // one statement: the equivalence tests read this many hundreds of times
  const all = (table: string, order: string, tenantOnly: string) =>
    `coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY ${order}) FROM ${table} t WHERE company_id = $1 AND ${tenantOnly}), '[]')`;
  const one = (table: string) => `(SELECT to_jsonb(t) FROM ${table} t WHERE company_id = $1)`;
  const r = await h.ownerQuery<{ state: { [K in keyof CompanyState]: CompanyState[K] | null } }>(
    `SELECT jsonb_build_object(
       'company', ${one('tenant.companies')},
       'configuration', ${one('tenant.configurations')},
       'subscription', (SELECT to_jsonb(t) || jsonb_build_object('plan_code', p.code) FROM tenant.subscriptions t JOIN tenant.plans p USING (plan_id) WHERE t.company_id = $1),
       'audit', ${all('audit.audit_entries', 'sequence_no', 'entry_type = ANY($2)')},
       'outbox', ${all('intelligence.event_outbox', "(payload->>'lifecycleVersion')::int NULLS LAST, created_at", "source_module <> 'identity'")}
     ) AS state`,
    [id, TENANT_AUDIT_TYPES],
  );
  const state = r.rows[0]!.state;
  return { ...state, company: state.company ?? undefined, configuration: state.configuration ?? undefined, subscription: state.subscription ?? undefined } as CompanyState;
}

export type ScriptCommand = 'provision' | 'suspend' | 'reactivate' | 'terminate' | 'change-plan' | 'show';

export const operator = (command: ScriptCommand): { name: string; hostAccount: string; scriptRunId: string; command: ScriptCommand } => ({
  name: OPERATOR,
  hostAccount: 'gate-host',
  scriptRunId: randomUUID(),
  command,
});

/**
 * A script runtime and the administrator functions, for the tests that hold two units open at once or call a use
 * case directly. It installs no default runner, so it does not collide with `run`.
 */
export async function openAdmin(): Promise<{
  runtime: Awaited<ReturnType<typeof openScriptRuntime>>;
  admin: ReturnType<typeof createTenantAdmin>;
  logs: LogCapture;
  close(): Promise<void>;
}> {
  const logs = createLogCapture();
  forbidInLogs(testUrls().app);
  const logger = createScriptLogger('debug', logs.destination);
  const runtime = await openScriptRuntime([tenantModule], scriptEnv(), { installRunner: () => undefined, logger });
  return { runtime, admin: createTenantAdmin({ logger, allowSecondCompany: true }), logs, close: () => runtime.close() };
}

/** A refusal is recognised by its class name (spec 4.1). */
export const errorName = (error: unknown): string => (error as { name?: string } | undefined)?.name ?? String(error);
