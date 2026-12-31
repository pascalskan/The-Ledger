/**
 * The Phase 5 chain with Accounting beside it (PHASE-6 4.2, 4.4, 6): an app and a worker holding the test-only simulated
 * provider, and the app as production's registry builds it. Public names only: the module factory and its option.
 */
import { createAccountingModule, type AccountingAdapter } from '../../../modules/accounting/index.ts';
import { modules as registry } from '../../../modules/registry.ts';
import type { Harness } from '../harness.ts';
import { intakeGate, sent, type IntakeGate } from '../phase4/intake.ts';
import { call } from '../phase3/api.ts';
import { appModules, company5, gate5, type Gate5, type Tokens } from '../phase5/app.ts';
import type { World } from '../phase5/world.ts';
import { setOthersAside, startTasks } from './tasks.ts';

/** No row of G2 sends anything. */
export const simulated: AccountingAdapter = {
  provider: 'simulated',
  availability: 'available',
  canUpdate: true,
  canVoid: true,
  send: async () => {
    throw new Error('gate: nothing is sent in these rows');
  },
};
const withSimulated = () => createAccountingModule({ simulatedProvider: simulated });

export async function gate6(h: Harness): Promise<Gate5> {
  await setOthersAside(h);
  return gate5(h, [withSimulated()]);
}

/** The registry's own Accounting module: what production runs. */
export async function productionGate(h: Harness): Promise<IntakeGate> {
  const accounting = registry.find((m) => m.name === 'accounting')!;
  return intakeGate(h, { extraModules: [accounting] });
}

export const acct = (g: IntakeGate, method: 'get' | 'post' | 'put', path: string, token?: string, body?: unknown) =>
  call(g.gate, method as never, `/accounting${path}`, token, body);
export const good = async (g: IntakeGate, method: 'get' | 'post' | 'put', path: string, token: string, body?: unknown) =>
  sent(await acct(g, method, path, token, body ?? (method === 'get' ? undefined : {})), 200, `${method} ${path}`);

export const enable = (g: IntakeGate, token: string, sendFrom?: string) =>
  good(g, 'post', '/providers/simulated/enable', token, sendFrom === undefined ? {} : { sendFrom });

/** `PUT /settings` with the version shown now and the named fields changed. */
export async function putSettings(g: IntakeGate, token: string, change: Record<string, unknown>) {
  const { version, syncMode, retryEnabled, retryMinutes, sendFrom } = await good(g, 'get', '/settings', token);
  return good(g, 'put', '/settings', token, { version, syncMode, retryEnabled, retryMinutes, sendFrom, ...change });
}

export async function company6(h: Harness): Promise<{ w: World; t: Tokens }> {
  return company5(h);
}

/** A worker stepped by hand (4.1). The file stops it in its own `afterAll`. */
export async function sweeper(): Promise<{ sweep: () => Promise<void>; stop: () => Promise<void> }> {
  const made = await startTasks([...(await appModules()), withSimulated()], { startLoop: false });
  if (made.running === undefined || made.running === null) throw new Error('gate: the worker did not start');
  const { running, capture } = made;
  const sweep = async () => {
    const seen = capture.lines().length;
    await running.tasks.runOnce('accounting.sweep');
    // a task that throws is logged and runs again (4.1): a row must not pass on a sweep that failed
    const failed = capture.lines().slice(seen).filter((l) => l.level === 'error' || l.level === 'fatal');
    if (failed.length > 0) throw new Error(`gate: an error was logged during the sweep: ${JSON.stringify(failed[0])}`);
  };
  return { sweep, stop: () => running.stop() };
}

export interface Row6 {
  [column: string]: any;
}
export const syncRows = async (h: Harness, companyId: string): Promise<Row6[]> =>
  (await h.ownerQuery<Row6>(`SELECT * FROM accounting.sync_records WHERE company_id = $1 ORDER BY record_id`, [companyId])).rows;
export const syncRow = async (h: Harness, companyId: string, recordId: string): Promise<Row6 | undefined> =>
  (await syncRows(h, companyId)).find((r) => r.record_id === recordId);

/** Everything Accounting could write for the company, and its history and events. */
export async function footprint6(h: Harness, companyId: string): Promise<unknown> {
  const all = async (from: string) =>
    (await h.ownerQuery<{ row: string }>(`SELECT to_jsonb(t)::text AS row FROM ${from} t WHERE company_id = $1 ORDER BY 1`, [companyId])).rows;
  const out: Record<string, unknown> = {};
  for (const table of ['settings', 'providers', 'sync_records', 'sync_attempts', 'send_requests', 'sweep_state']) out[table] = await all(`accounting.${table}`);
  out.audit = await all('audit.audit_entries');
  out.events = await all('intelligence.event_outbox');
  return out;
}
