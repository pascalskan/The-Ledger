/**
 * What the tenant tests share that does NOT go through the script: a script runtime with the administrator functions,
 * and reading what was written. A file that imports only this one does not wait for `server/scripts/tenant.ts`.
 */
import { randomUUID } from 'node:crypto';
import { createTenantAdmin } from '../../../modules/tenant/admin.ts';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createScriptLogger, openScriptRuntime } from '../../../platform/system/index.ts';
import type { Harness } from '../harness.ts';
import { createLogCapture, forbidInLogs, type LogCapture } from '../log-capture.ts';
import { testUrls } from '../test-env.ts';

export const OPERATOR = 'Gate Operator';

export const scriptEnv = (): Record<string, string> => ({ LEDGER_APP_DATABASE_URL: testUrls().app, NODE_ENV: 'development', LOG_LEVEL: 'debug' });

/** Rows in the five tables a tenant use case can write. For "nothing is written". */
export async function written(h: Harness): Promise<Record<string, number>> {
  const r = await h.ownerQuery<Record<string, number>>(
    `SELECT (SELECT count(*) FROM tenant.companies)::int AS companies, (SELECT count(*) FROM tenant.configurations)::int AS configurations,
            (SELECT count(*) FROM tenant.subscriptions)::int AS subscriptions, (SELECT count(*) FROM audit.audit_entries)::int AS audit,
            (SELECT count(*) FROM intelligence.event_outbox)::int AS outbox`,
  );
  return r.rows[0]!;
}

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface CompanyState {
  readonly company: Row | undefined;
  readonly configuration: Row | undefined;
  readonly subscription: (Row & { plan_code: string }) | undefined;
  readonly audit: Row[];
  readonly outbox: Row[];
}

/** Everything held about one company, timestamps as the database prints them (microseconds kept). */
export async function companyState(h: Harness, id: string): Promise<CompanyState> {
  const rows = async (text: string): Promise<Row[]> => (await h.ownerQuery<{ row: Row }>(text, [id])).rows.map((r) => r.row);
  return {
    company: (await rows(`SELECT to_jsonb(t) AS row FROM tenant.companies t WHERE company_id = $1`))[0],
    configuration: (await rows(`SELECT to_jsonb(t) AS row FROM tenant.configurations t WHERE company_id = $1`))[0],
    subscription: (await rows(
      `SELECT to_jsonb(t) || jsonb_build_object('plan_code', p.code) AS row FROM tenant.subscriptions t JOIN tenant.plans p USING (plan_id) WHERE t.company_id = $1`,
    ))[0] as CompanyState['subscription'],
    audit: await rows(`SELECT to_jsonb(t) AS row FROM audit.audit_entries t WHERE company_id = $1 ORDER BY sequence_no`),
    outbox: await rows(`SELECT to_jsonb(t) AS row FROM intelligence.event_outbox t WHERE company_id = $1 ORDER BY (payload->>'lifecycleVersion')::int NULLS LAST, created_at`),
  };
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
  return { runtime, admin: createTenantAdmin({ logger }), logs, close: () => runtime.close() };
}

/** A refusal is recognised by its class name (spec 4.1). */
export const errorName = (error: unknown): string => (error as { name?: string } | undefined)?.name ?? String(error);
