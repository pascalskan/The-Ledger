/** The real app with the tenant module and the probe modules, and what the G1-28 to G1-39 tests share. */
import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { expect } from 'vitest';
import { tenantModule } from '../../../modules/tenant/index.ts';
import type { ModuleRegistration } from '../../../platform/testing/index.ts';
import type { BuildAppOptions, Harness } from '../harness.ts';
import { forbidInLogs } from '../log-capture.ts';
import { apiEnv } from '../test-env.ts';
import { seededUserId, syntheticEmail } from '../ids.ts';
import { platformToken } from '../keys.ts';
import { seedCompanyUsers } from '../users.ts';
import { TEXT_FIELDS } from './edge-inputs.ts';
import { marker } from './markers.ts';
import { companyState, written } from './tenant-db.ts';

/** The `Authorization` value of the company's seeded CEO. */
export const ceoBearer = (_h: Harness, companyId: string): string =>
  `Bearer ${platformToken({ userId: seededUserId(companyId, 'ceo'), companyId, role: 'ceo', email: syntheticEmail('g1-tenant') })}`;

export const CONFIGURATION = '/api/v1/tenant/configuration';
export const CONTEXT_PROBE = '/api/v1/__probe/context';
export const PORTAL_PROBE = '/portal/v1/__probe/context';

export const MESSAGES = {
  TENANT_SUSPENDED: 'This account is suspended.',
  TENANT_TERMINATED: 'This account has been closed.',
} as const;

export async function tenantApp(
  h: Harness,
  lifetimeMs: number,
  options: { modules?: readonly ModuleRegistration[]; db?: BuildAppOptions['db'] } = {},
): Promise<Express> {
  const built = await h.buildApp({
    env: apiEnv({ TENANT_STATUS_CACHE_MS: String(lifetimeMs) }),
    modules: options.modules ?? [...h.kit.modules, tenantModule],
    ...(options.db === undefined ? {} : { db: options.db }),
  });
  return built.app;
}

export const get = (app: Express, path: string, token: string) => request(app).get(path).set('Authorization', `Bearer ${token}`);

/** Supertest sends nothing until `then`: this starts the request now. */
export const startPatch = (app: Express, token: string, body: object) =>
  request(app).patch(CONFIGURATION).set('Authorization', `Bearer ${token}`).send(body).then((r) => r);

export function expectClosed(res: { status: number; body: { error?: { code?: string; message?: string } } }, code: keyof typeof MESSAGES): void {
  expect([res.status, res.body.error?.code, res.body.error?.message]).toEqual([403, code, MESSAGES[code]]);
}

/** The database's clock, in milliseconds. Times that bound a commit are compared on this clock only. */
export async function databaseNow(h: Harness): Promise<number> {
  const r = await h.ownerQuery<{ ms: string }>(`SELECT (extract(epoch FROM clock_timestamp()) * 1000)::text AS ms`);
  return Number(r.rows[0]!.ms);
}

// --- the configuration API (G1-40 to G1-54) ---------------------------------

export const FIELDS = TEXT_FIELDS;

export async function tenantBuilt(h: Harness, modules: readonly ModuleRegistration[] = [...h.kit.modules, tenantModule]) {
  const built = await h.buildApp({ env: apiEnv({ TENANT_STATUS_CACHE_MS: '0' }), modules });
  return { app: built.app, runner: built.registries!.runner };
}

/** The raw body as written, so `__proto__` and malformed values arrive as sent. */
export const patchRaw = (app: Express, token: string, body: string) =>
  request(app).patch(CONFIGURATION).set({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }).send(body);

export const patchBody = (app: Express, token: string, body: object) => patchRaw(app, token, JSON.stringify(body));

/** Everything a refused request must leave as it was: the company's rows, and the row counts of the audit and outbox. */
export async function snapshot(h: Harness, ...ids: string[]) {
  return { companies: await Promise.all(ids.map((id) => companyState(h, id))), counts: await written(h) };
}

export interface Distinct {
  readonly id: string;
  readonly values: Record<(typeof FIELDS)[number], string>;
  readonly currency: string;
  readonly isDemo: boolean;
  readonly plan: string;
}

/**
 * A company whose every field differs from any other made here, so that a leak shows. Its texts are markers, which the
 * log sweep forbids in any log line. Written by the owner: set-up, no audit entry, no event.
 * Not `seedCompany`: that helper always writes GBP, and the currency cannot be changed afterwards.
 */
export async function distinctCompany(h: Harness, tag: string, options: { isDemo?: boolean; currency?: string; plan?: string } = {}): Promise<Distinct> {
  const id = randomUUID();
  const { isDemo = false, currency = 'GBP', plan = 'standard' } = options;
  const values = {
    legalName: marker(`${tag}-legal`),
    address: marker(`${tag}-address`),
    contactEmail: `${marker(`${tag}-mail`)}@example.invalid`,
    contactPhone: `+44 ${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`,
    website: `https://example.invalid/${marker(`${tag}-web`)}`,
  };
  forbidInLogs(values.contactPhone); // the other four are markers, which are registered already
  await h.ownerQuery('INSERT INTO tenant.companies (company_id, name, is_demo) VALUES ($1, $2, $3)', [id, marker(`${tag}-name`), isDemo]);
  await h.ownerQuery('INSERT INTO tenant.subscriptions (company_id, plan_id) SELECT $1::uuid, plan_id FROM tenant.plans WHERE code = $2', [id, plan]);
  await h.ownerQuery(
    `INSERT INTO tenant.configurations (company_id, legal_name, address, contact_email, contact_phone, website, default_currency)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, values.legalName, values.address, values.contactEmail, values.contactPhone, values.website, currency],
  );
  await seedCompanyUsers(h, id);
  return { id, values, currency, isDemo, plan };
}

/** The `200` body of spec 6.2 for a company made by `distinctCompany`. */
export const expectedData = (c: Distinct, changes: Partial<Record<(typeof FIELDS)[number], string | null>> = {}) => ({
  companyId: c.id,
  ...c.values,
  ...changes,
  defaultCurrency: c.currency,
  isDemo: c.isDemo,
  updatedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/),
});

const ALLOWED_PATHS = [...FIELDS, 'body'];

/** The two fixed messages under `body` (spec 6.3). */
export const EMPTY_CHANGE = 'Send at least one field to change, as JSON.';
export const UNKNOWN_KEY = 'The request contains a field that is not allowed.';

/** `details` names exactly `paths`; for `body`, with exactly this message. */
export function expectDetails(res: { body: { error?: { details?: Record<string, unknown> } } }, label: string, paths: readonly string[], bodyMessage?: string): void {
  const details = (res.body.error?.details ?? {}) as Record<string, string[]>;
  expect([label, Object.keys(details).sort()]).toEqual([label, [...paths].sort()]);
  if (bodyMessage !== undefined) expect([label, details.body]).toEqual([label, [bodyMessage]]);
}

/** A `400 VALIDATION_ERROR` with sanitised details (spec 6.3), none of which holds a received value. */
export function expectValidation(res: { status: number; body: { error?: { code?: string; details?: Record<string, unknown> } } }, ...received: string[]): void {
  expect([res.status, res.body.error?.code]).toEqual([400, 'VALIDATION_ERROR']);
  const details = (res.body.error!.details ?? {}) as Record<string, string[]>;
  const messages = Object.values(details).flat();
  expect(Object.keys(details).filter((k) => !ALLOWED_PATHS.includes(k))).toEqual([]);
  expect(Object.keys(details).length).toBeLessThanOrEqual(10);
  expect(messages.every((m) => typeof m === 'string' && m.length <= 120)).toBe(true);
  expect(messages.filter((m) => /unrecognized|expected .* received|invalid (input|type|key)|^required$/i.test(m))).toEqual([]);
  // a 400 that names nothing would pass every check above
  expect(Object.keys(details).length).toBeGreaterThan(0);
  const text = JSON.stringify(res.body);
  // Position, not value: a failure must not print the value it caught.
  expect(received.flatMap((value, i) => (text.includes(value) ? [i] : []))).toEqual([]);
}
