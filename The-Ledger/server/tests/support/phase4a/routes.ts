/** Every route of 6.1 as the gate calls it, typed from the specification, with ids of a given set. */
import { randomUUID } from 'node:crypto';
import type { Method } from '../phase3/api.ts';
import {
  ask, assetBody, assignment, depotBody, itemBody, move, rateAsk, receipt, writeOff, type Body, type Scene, type Stocked,
} from './app.ts';
import type { Harness } from '../harness.ts';
import { seedAsset, seedRequest } from './seeds.ts';

export interface Ids extends Stocked {
  readonly siteId: string;
  readonly holderId: string;
  readonly jobId: string;
  /** Two waiting write-off requests of P1: one to decide, one to withdraw. */
  readonly requestId: string;
}

export interface Route {
  readonly name: string;
  readonly method: Method;
  readonly roles: ReadonlyArray<'ceo' | 'pm' | 'worker'>;
  readonly path: (w: Ids) => string;
  readonly body?: (w: Ids) => Body;
  /** True when the path or the body names an id of the company. */
  readonly names: boolean;
}

export const idsOf = async (h: Harness, s: Scene, st: Stocked): Promise<Ids> => ({
  ...st, siteId: s.s1, holderId: s.worker2.userId, jobId: s.j1,
  requestId: await seedRequest(h, s, { itemId: st.itemId, locationId: st.depot, by: s.pm1.userId }),
});

const management = ['ceo', 'pm'] as const;
const route = (
  method: Method, template: string, path: (w: Ids) => string, more: { roles?: Route['roles']; body?: Route['body']; names?: boolean } = {},
): Route => ({
  name: `${method.toUpperCase()} ${template}`, method, path, roles: more.roles ?? management,
  ...(more.body ? { body: more.body } : {}), names: more.names ?? (template.includes(':') || more.body !== undefined),
});

export const ROUTES: readonly Route[] = [
  route('get', '/items', () => '/items'),
  route('get', '/items/:itemId', (w) => `/items/${w.itemId}`),
  route('post', '/items', () => '/items', { body: () => itemBody(), names: false }),
  route('patch', '/items/:itemId', (w) => `/items/${w.itemId}`, { body: () => ({ name: 'Gate renamed' }) }),
  route('post', '/items/:itemId/cost', (w) => `/items/${w.itemId}/cost`, { body: () => ({ unitCost: '3.0000' }) }),
  route('post', '/items/:itemId/discontinue', (w) => `/items/${w.itemId}/discontinue`),
  route('get', '/items/:itemId/costs', (w) => `/items/${w.itemId}/costs`),
  route('get', '/items/:itemId/levels', (w) => `/items/${w.itemId}/levels`),
  route('get', '/locations', () => '/locations'),
  route('get', '/locations/:locationId', (w) => `/locations/${w.store1}`),
  route('get', '/locations/:locationId/levels', (w) => `/locations/${w.depot}/levels`),
  route('post', '/locations', () => '/locations', { body: () => depotBody(), names: false }),
  route('patch', '/locations/:locationId', (w) => `/locations/${w.store1}`, { body: () => ({ name: 'Gate renamed' }) }),
  route('post', '/locations/:locationId/deactivate', (w) => `/locations/${w.store1}/deactivate`),
  route('post', '/locations/:locationId/reactivate', (w) => `/locations/${w.store1}/reactivate`),
  route('post', '/locations/:locationId/make-default', (w) => `/locations/${w.depot}/make-default`, { roles: ['ceo'] }),
  route('post', '/replenishments', () => '/replenishments', { body: (w) => receipt(w.itemId, w.depot, '1') }),
  route('post', '/transfers', () => '/transfers', { body: (w) => move(w.itemId, w.depot, w.van, '1') }),
  route('post', '/write-offs', () => '/write-offs', { roles: ['ceo'], body: (w) => writeOff(w.itemId, w.depot, '1') }),
  route('get', '/write-off-requests', () => '/write-off-requests'),
  route('get', '/write-off-requests/:requestId', (w) => `/write-off-requests/${w.requestId}`),
  route('post', '/write-off-requests', () => '/write-off-requests', { roles: ['pm'], body: (w) => ask(w.itemId, w.van, '1') }),
  route('post', '/write-off-requests/:requestId/approve', (w) => `/write-off-requests/${w.requestId}/approve`, { roles: ['ceo'] }),
  route('post', '/write-off-requests/:requestId/decline', (w) => `/write-off-requests/${w.requestId}/decline`, { roles: ['ceo'], body: () => ({ note: 'Gate decline' }) }),
  route('post', '/write-off-requests/:requestId/withdraw', (w) => `/write-off-requests/${w.requestId}/withdraw`, { roles: ['pm'] }),
  route('get', '/movements', () => '/movements'),
  route('get', '/price-changes', () => '/price-changes', { roles: ['ceo'] }),
  ...['negative', 'below-threshold', 'archived-site-stores', 'holder-inactive-vans', 'inactive-locations'].map((list) =>
    route('get', `/attention/${list}`, () => `/attention/${list}`)),
  route('get', '/catalogue', () => '/catalogue', { roles: ['worker', 'ceo', 'pm'] }),
];

export interface KitIds {
  readonly assetId: string;
  readonly rateId: string;
  readonly jobId: string;
  readonly assignmentId: string;
  readonly maintainedId: string;
  readonly maintenanceId: string;
  /** A waiting request of P1 (a new asset). */
  readonly requestId: string;
}
/** An asset on J1, one in maintenance, and one waiting request of P1. Call once for a company. */
export async function kitIdsOf(h: Harness, s: Scene): Promise<KitIds> {
  const held = await seedAsset(h, s, { target: { jobId: s.j1 } });
  const broken = await seedAsset(h, s, { status: 'maintenance' });
  const requestId = randomUUID();
  await h.ownerQuery(
    `INSERT INTO inventory.asset_requests (company_id, request_id, kind, new_asset_id, name, asset_type, cost_model, cost_rate, currency, requested_by)
     VALUES ($1, $2, 'new_asset', $3, 'Seeded asked', 'security_equipment', 'per_hour', 1, 'GBP', $4)`,
    [s.companyId, requestId, randomUUID(), s.pm1.userId],
  );
  return {
    assetId: held.assetId, rateId: held.rateId, jobId: s.j1, assignmentId: held.assignmentId!, maintainedId: broken.assetId,
    maintenanceId: broken.maintenanceId!, requestId,
  };
}
export interface KitRoute {
  readonly name: string;
  readonly method: Method;
  readonly roles: ReadonlyArray<'ceo' | 'pm' | 'worker'>;
  readonly path: (w: KitIds) => string;
  readonly body?: (w: KitIds) => Body;
  readonly names: boolean;
}
const kitRoute = (
  method: Method, template: string, path: (w: KitIds) => string, more: { roles?: KitRoute['roles']; body?: KitRoute['body']; names?: boolean } = {},
): KitRoute => ({
  name: `${method.toUpperCase()} /assets${template}`, method, path, roles: more.roles ?? management,
  ...(more.body ? { body: more.body } : {}), names: more.names ?? (template.includes(':') || more.body !== undefined),
});
const ceoOnly = ['ceo'] as const;
export const KIT_ROUTES: readonly KitRoute[] = [
  kitRoute('get', '/', () => '/'),
  kitRoute('get', '/:assetId', (w) => `/${w.assetId}`),
  kitRoute('post', '/', () => '/', { roles: ceoOnly, body: () => assetBody(), names: false }),
  kitRoute('patch', '/:assetId', (w) => `/${w.assetId}`, { roles: ceoOnly, body: () => ({ name: 'Gate renamed' }) }),
  kitRoute('post', '/:assetId/rate', (w) => `/${w.assetId}/rate`, { roles: ceoOnly, body: () => ({ costModel: 'per_use', costRate: '2.00' }) }),
  kitRoute('post', '/:assetId/purchase-cost', (w) => `/${w.assetId}/purchase-cost`, { roles: ceoOnly, body: () => ({ purchaseCost: '10.00' }) }),
  kitRoute('post', '/:assetId/assignments', (w) => `/${w.assetId}/assignments`, { body: (w) => assignment({ jobId: w.jobId }) }),
  kitRoute('post', '/:assetId/assignments/:assignmentId/end', (w) => `/${w.assetId}/assignments/${w.assignmentId}/end`),
  kitRoute('post', '/:assetId/maintenance', (w) => `/${w.assetId}/maintenance`, { body: () => ({ maintenanceId: randomUUID() }) }),
  kitRoute('post', '/:assetId/maintenance/:maintenanceId/complete', (w) => `/${w.maintainedId}/maintenance/${w.maintenanceId}/complete`),
  kitRoute('post', '/:assetId/retire', (w) => `/${w.assetId}/retire`, { roles: ceoOnly }),
  ...['assignments', 'maintenance', 'usage', 'rates', 'purchase-costs'].map((part) => kitRoute('get', `/:assetId/${part}`, (w) => `/${w.assetId}/${part}`)),
  kitRoute('get', '/rate-changes', () => '/rate-changes', { roles: ceoOnly }),
  kitRoute('get', '/requests', () => '/requests'),
  kitRoute('get', '/requests/:requestId', (w) => `/requests/${w.requestId}`),
  kitRoute('post', '/requests', () => '/requests', { roles: ['pm'], body: (w) => rateAsk(w.assetId, w.rateId) }),
  kitRoute('post', '/requests/:requestId/approve', (w) => `/requests/${w.requestId}/approve`, { roles: ceoOnly }),
  kitRoute('post', '/requests/:requestId/decline', (w) => `/requests/${w.requestId}/decline`, { roles: ceoOnly, body: () => ({ note: 'Gate decline' }) }),
  kitRoute('post', '/requests/:requestId/withdraw', (w) => `/requests/${w.requestId}/withdraw`, { roles: ['pm'] }),
  ...['job-over', 'holder-inactive', 'site-archived'].map((list) => kitRoute('get', `/attention/${list}`, () => `/attention/${list}`)),
  kitRoute('get', '/catalogue', () => '/catalogue', { roles: ['worker', 'ceo', 'pm'] }),
];
