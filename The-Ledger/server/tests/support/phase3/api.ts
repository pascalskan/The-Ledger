/**
 * The routes of part 3.1 as the gate calls them (spec docs/backend/phases/PHASE-3-operational.md 6.1 to 6.4), typed
 * from the specification. Everyone signs in over HTTP through the Phase 2 harness: no hand-made token.
 */
import { randomUUID } from 'node:crypto';
import request, { type Response, type Test } from 'supertest';
import { expect } from 'vitest';
import type { Harness } from '../harness.ts';
import { TEST_APP_ORIGIN } from '../keys.ts';
import { client as identityClient, type Gate } from '../phase2/http.ts';
import type { SeededUser } from '../users.ts';
import { operationalApp, operationalState, seedOperational, type OperationalAppOptions, type OperationalSeed } from './part-1.ts';

export const API = '/api/v1';
export type Method = 'get' | 'post' | 'patch';

export const operationalGate = async (h: Harness, options: OperationalAppOptions = {}): Promise<Gate> =>
  identityClient(await operationalApp(h, options));

export function call(gate: Gate, method: Method, path: string, token?: string, body?: unknown): Test {
  const test = request(gate.app)[method](`${API}${path}`);
  if (method !== 'get') test.set('Origin', TEST_APP_ORIGIN);
  if (token !== undefined) test.set('Authorization', `Bearer ${token}`);
  return body === undefined ? test : test.send(body as object);
}

export const tokenOf = async (gate: Gate, user: SeededUser): Promise<string> => (await gate.signIn(user)).accessToken;

export interface World extends OperationalSeed {
  readonly tokens: { readonly ceo: string; readonly pm1: string; readonly pm2: string; readonly worker1: string };
}

/** A seeded company (`seedOperational`: PM1's site; PM2 has nothing) with its people signed in. */
export async function world(h: Harness, gate: Gate): Promise<World> {
  const seed = await seedOperational(h);
  const tokens = {
    ceo: await tokenOf(gate, seed.ceo),
    pm1: await tokenOf(gate, seed.pm1),
    pm2: await tokenOf(gate, seed.pm2),
    worker1: await tokenOf(gate, seed.worker1),
  };
  return { ...seed, tokens };
}

// ---------------------------------------------------------------------------
// Refusals (6.4) and answers (6.3)
// ---------------------------------------------------------------------------

export const REFUSALS = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  OWN_PAY: 403,
  NOT_FOUND: 404,
  ID_IN_USE: 409,
  PROFILE_EXISTS: 409,
  NOT_ELIGIBLE: 422,
  SITE_ARCHIVED: 422,
} as const;

/** Exact status and code, in the platform's envelope, with no data. */
export function expectRefused(res: Response, code: keyof typeof REFUSALS, label = ''): void {
  expect([label, res.status, res.body?.error?.code]).toEqual([label, REFUSALS[code], code]);
  expect(res.body.data).toBeUndefined();
}

export function expectStatus(res: Response, status: number, label = ''): void {
  expect([label, res.status, res.body?.error]).toEqual([label, status, undefined]);
}

export const VIEW_KEYS = {
  client: ['billingAddress', 'clientId', 'createdAt', 'email', 'mayChange', 'name', 'paymentTermsDays', 'phone', 'status', 'updatedAt'],
  site: [
    'accessNotes', 'address', 'archivedAt', 'assignedPm', 'clientId', 'createdAt', 'latitude', 'longitude', 'name', 'siteId', 'siteType',
    'status', 'updatedAt',
  ],
  contact: ['contactId', 'email', 'kind', 'name', 'phone', 'removedAt', 'role'],
  workerForCeo: ['archived', 'baseRate', 'classification', 'displayName', 'profileLabel', 'rateCurrency', 'userId'],
  workerForPm: ['archived', 'classification', 'displayName', 'profileLabel', 'userId'],
  profileRef: ['displayName', 'profileLabel', 'userId'],
  personRef: ['archived', 'displayName', 'userId'],
  address: ['city', 'country', 'postcode', 'street'],
} as const;

export function expectKeys(data: unknown, view: keyof typeof VIEW_KEYS, more: readonly string[] = []): void {
  expect([view, Object.keys(data as object).sort()]).toEqual([view, [...VIEW_KEYS[view], ...more].sort()]);
}

export interface Page<T = Record<string, unknown>> {
  readonly data: T[];
  readonly pagination: { readonly nextCursor: string | null; readonly hasMore: boolean; readonly limit: number };
}

/** Every row of a list, following `nextCursor` (at most `pages` times). */
export async function everyRow(gate: Gate, path: string, token: string, limit: number, pages = 500): Promise<Array<Record<string, unknown>>> {
  const rows: Array<Record<string, unknown>> = [];
  let cursor: string | null = null;
  for (let page = 0; page < pages; page += 1) {
    const query: string = `${path.includes('?') ? '&' : '?'}limit=${limit}${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`;
    const res = await call(gate, 'get', `${path}${query}`, token);
    expectStatus(res, 200, path);
    const body = res.body as Page;
    expect(body.data.length).toBeLessThanOrEqual(limit);
    rows.push(...body.data);
    cursor = body.pagination.nextCursor;
    if (cursor === null) return rows;
  }
  throw new Error(`gate: ${path} never ended its pages`);
}

// ---------------------------------------------------------------------------
// Bodies
// ---------------------------------------------------------------------------

export const newClient = (more: Record<string, unknown> = {}) => ({ clientId: randomUUID(), name: 'Gate Client Ltd', ...more });

export const ADDRESS = { street: 'Gate Street 9', city: 'Gateford', postcode: 'GA9 9TE', country: 'GB' };

export const newSite = (clientId: string, more: Record<string, unknown> = {}) => ({
  siteId: randomUUID(), clientId, name: 'Gate New Site', address: ADDRESS, siteType: 'office', ...more,
});

export const newContact = (more: Record<string, unknown> = {}) => ({ contactId: randomUUID(), kind: 'site', name: 'Gate New Contact', ...more });

// ---------------------------------------------------------------------------
// The route table (6.1, 6.2; part 3.1 only: archiving a site is part 3.2)
// ---------------------------------------------------------------------------

export type Role = 'ceo' | 'pm' | 'worker';

export interface Route {
  /** The template as 6.1 writes it. */
  readonly path: string;
  readonly method: Method;
  readonly roles: readonly Role[];
  /** The path with ids of this world. */
  readonly at: (w: OperationalSeed) => string;
  /** A valid body that changes something in this world. */
  readonly body?: (w: OperationalSeed) => unknown;
  /** What the twin answers. A PM label made by its first set answers 200 (G3-170), though 6 says "201 for a row made". */
  readonly ok: number;
}

const management: readonly Role[] = ['ceo', 'pm'];
const ceoOnly: readonly Role[] = ['ceo'];

const route = (
  method: Method, path: string, roles: readonly Role[], at: (w: OperationalSeed) => string,
  more: { body?: (w: OperationalSeed) => unknown; ok?: number } = {},
): Route => ({ method, path, roles, at, ok: more.ok ?? 200, ...(more.body ? { body: more.body } : {}) });

export const ROUTES: readonly Route[] = [
  route('get', '/clients', management, () => '/clients'),
  route('get', '/clients/:clientId', management, (w) => `/clients/${w.clientId}`),
  route('post', '/clients', management, () => '/clients', { body: () => newClient(), ok: 201 }),
  route('patch', '/clients/:clientId', management, (w) => `/clients/${w.clientId}`, { body: () => ({ name: 'Gate Renamed Client' }) }),
  route('post', '/clients/:clientId/status', management, (w) => `/clients/${w.clientId}/status`, { body: () => ({ status: 'inactive' }) }),
  route('get', '/clients/:clientId/previous-addresses', management, (w) => `/clients/${w.clientId}/previous-addresses`),
  route('get', '/sites', management, () => '/sites'),
  route('get', '/sites/:siteId', management, (w) => `/sites/${w.siteId}`),
  route('post', '/sites', management, () => '/sites', { body: (w) => newSite(w.clientId), ok: 201 }),
  route('patch', '/sites/:siteId', management, (w) => `/sites/${w.siteId}`, { body: () => ({ name: 'Gate Renamed Site' }) }),
  route('post', '/sites/:siteId/status', management, (w) => `/sites/${w.siteId}/status`, { body: () => ({ status: 'inactive' }) }),
  route('post', '/sites/:siteId/pm', ceoOnly, (w) => `/sites/${w.siteId}/pm`, { body: (w) => ({ assignedPmId: w.pm2.userId }) }),
  route('get', '/sites/:siteId/previous-addresses', management, (w) => `/sites/${w.siteId}/previous-addresses`),
  route('post', '/sites/:siteId/contacts', management, (w) => `/sites/${w.siteId}/contacts`, { body: () => newContact(), ok: 201 }),
  route('patch', '/sites/:siteId/contacts/:contactId', management, (w) => `/sites/${w.siteId}/contacts/${w.contactId}`, {
    body: () => ({ name: 'Gate Renamed Contact' }),
  }),
  route('post', '/sites/:siteId/contacts/:contactId/remove', management, (w) => `/sites/${w.siteId}/contacts/${w.contactId}/remove`),
  route('get', '/workers', management, () => '/workers'),
  route('get', '/workers/assignable', management, () => '/workers/assignable'),
  route('get', '/workers/managers', management, () => '/workers/managers'),
  route('get', '/workers/:userId', management, (w) => `/workers/${w.worker1.userId}`),
  route('post', '/workers', ceoOnly, () => '/workers', {
    body: (w) => ({ userId: w.worker2.userId, classification: 'contractor', rate: '21.50' }), ok: 201,
  }),
  route('post', '/workers/:userId/classification', ceoOnly, (w) => `/workers/${w.worker1.userId}/classification`, {
    body: () => ({ classification: 'contractor' }),
  }),
  route('post', '/workers/:userId/rate', ceoOnly, (w) => `/workers/${w.worker1.userId}/rate`, { body: () => ({ rate: '22.75' }) }),
  route('patch', '/workers/:userId', ceoOnly, (w) => `/workers/${w.worker1.userId}`, { body: () => ({ profileLabel: 'Gate label' }) }),
  route('post', '/workers/managers/:userId', ceoOnly, (w) => `/workers/managers/${w.pm2.userId}`, {
    body: () => ({ profileLabel: 'Gate manager label' }),
  }),
  route('get', '/workers/me', ['worker'], () => '/workers/me'),
];

export const nameOf = (r: Route): string => `${r.method.toUpperCase()} ${r.path}`;
export const WRITES = ROUTES.filter((r) => r.method !== 'get');

export const send = (gate: Gate, r: Route, w: OperationalSeed, token: string | undefined, body?: unknown): Test =>
  call(gate, r.method, r.at(w), token, body === undefined ? r.body?.(w) : body);

export function expectDone(res: Response, r: Route): void {
  expectStatus(res, r.ok, nameOf(r));
}

/** 9.1's "S": `work` changes no operational row of these companies and writes no audit entry or event anywhere. */
export async function unchanged(h: Harness, companyIds: readonly string[], work: () => Promise<unknown>): Promise<void> {
  const before = await operationalState(h, ...companyIds);
  await work();
  expect(await operationalState(h, ...companyIds)).toEqual(before);
}

/**
 * Built on first use: while the module is missing each row fails with the missing file's name, and none is skipped, as
 * a throwing `beforeAll` would have it.
 */
export function once<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | undefined;
  return () => (made ??= make());
}
