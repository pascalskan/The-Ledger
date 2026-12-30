/**
 * The bench of the Phase 4a gate (spec docs/backend/phases/PHASE-4a-inventory-asset.md 9.1): the real tenant, identity,
 * Operational, Review Centre and Inventory modules, people signed in with `signInAs`, and the companies and sites of
 * 9.1. Part 4a.2 adds `requireUnfinishedAssets` here (M2c).
 */
import { randomUUID } from 'node:crypto';
import { seedUser } from '../users.ts';
import type { Response } from 'supertest';
import { expect } from 'vitest';
import { createInventoryModule } from '../../../modules/inventory/index.ts';
import type { Harness } from '../harness.ts';
import type { Gate } from '../phase2/http.ts';
import { call, type Method } from '../phase3/api.ts';
import { seedClient, seedOperationalUsers, seedSite, type OperationalUsers } from '../phase3/part-1.ts';
import { seedJob } from '../phase3/part-2.ts';
import { reviewGate } from '../phase4/app.ts';
import { signInAs, type SeededUser } from '../users.ts';

export const inventoryGate = (h: Harness): Promise<Gate> => reviewGate(h, { extraModules: [createInventoryModule()], requireArchivedEquipment: true, requireUnfinishedAssets: true });

/** 9.1: C1; P1 and P2; W1 and W2; S1 (P1) with J1, S2 (P2) with J2, S3 with no manager. */
export interface Scene extends OperationalUsers {
  readonly clientId: string;
  readonly s1: string;
  readonly s2: string;
  readonly s3: string;
  readonly j1: string;
  readonly j2: string;
  readonly c1: string;
  readonly p1: string;
  readonly p2: string;
  readonly w1: string;
}

export const tokenFor = async (h: Harness, user: SeededUser): Promise<string> => (await signInAs(h, user)).accessToken;

export async function scene(h: Harness): Promise<Scene> {
  const users = await seedOperationalUsers(h);
  const { companyId, ceo, pm1, pm2, worker1 } = users;
  const clientId = await seedClient(h, companyId, ceo.userId);
  const s1 = await seedSite(h, companyId, clientId, ceo.userId, { assignedPmId: pm1.userId });
  const s2 = await seedSite(h, companyId, clientId, ceo.userId, { assignedPmId: pm2.userId });
  const s3 = await seedSite(h, companyId, clientId, ceo.userId, { assignedPmId: null });
  const jobOn = (siteId: string, assignedPmId: string) =>
    seedJob(h, companyId, { clientId, siteId, createdBy: ceo.userId, assignedPmId, status: 'active' });
  const j1 = await jobOn(s1, pm1.userId);
  const j2 = await jobOn(s2, pm2.userId);
  return {
    ...users, clientId, s1, s2, s3, j1, j2,
    c1: await tokenFor(h, ceo), p1: await tokenFor(h, pm1), p2: await tokenFor(h, pm2), w1: await tokenFor(h, worker1),
  };
}

export const setSitePm = (h: Harness, s: Scene, siteId: string, pmId: string) =>
  h.ownerQuery('UPDATE operational.sites SET assigned_pm_id = $3, updated_at = now() WHERE company_id = $1 AND site_id = $2', [s.companyId, siteId, pmId]);
export const archiveSite = (h: Harness, s: Scene, siteId: string) =>
  h.ownerQuery(
    `UPDATE operational.sites SET status = 'archived', archived_at = now(), archived_by = $3, updated_at = now() WHERE company_id = $1 AND site_id = $2`,
    [s.companyId, siteId, s.ceo.userId],
  );

// ---------------------------------------------------------------------------
// Routes and answers (6.1, 6.4)
// ---------------------------------------------------------------------------

export type Body = Record<string, unknown>;

export const stock = (g: Gate, method: Method, path: string, token: string | undefined, body?: unknown) =>
  call(g, method, `/stock${path}`, token, method === 'get' ? undefined : (body ?? {}));
export const get = (g: Gate, token: string, path: string) => stock(g, 'get', path, token);
export const post = (g: Gate, token: string, path: string, body?: unknown) => stock(g, 'post', path, token, body);
export const patch = (g: Gate, token: string, path: string, body?: unknown) => stock(g, 'patch', path, token, body);

export const REFUSALS = {
  VALIDATION_ERROR: 400, FORBIDDEN: 403, NOT_FOUND: 404, SITE_NOT_FOUND: 404, ID_IN_USE: 409, NO_DEPOT: 409,
  DEFAULT_LOCATION: 409, LOCATION_HOLDS_STOCK: 409, SITE_HAS_STORE: 409, HOLDER_HAS_VAN: 409, INSUFFICIENT_STOCK: 409,
  REQUEST_PENDING: 409, REQUEST_NOT_PENDING: 409, REQUEST_LIMIT: 429, ITEM_DISCONTINUED: 422, LOCATION_INACTIVE: 422,
  SITE_ARCHIVED: 422, NOT_A_DEPOT: 422, HOLDER_NOT_ALLOWED: 422, LOCATION_NOT_AVAILABLE: 422,
  TARGET_NOT_FOUND: 404, NOT_YOUR_ASSIGNMENT: 403, RATE_CHANGED: 409, REQUEST_NOT_NEEDED: 422, ASSET_ALREADY_ASSIGNED: 409,
  ASSIGNMENT_CHANGED: 409, ASSIGNMENT_OPEN: 409, ALREADY_IN_MAINTENANCE: 409, ASSET_RETIRED: 422, ASSET_IN_MAINTENANCE: 422, JOB_NOT_OPEN: 422,
} as const;
export type Code = keyof typeof REFUSALS;

/** Exact status and code, and no data. */
export function refused(res: Response, code: Code, label = ''): void {
  expect([label, res.status, res.body?.error?.code]).toEqual([label, REFUSALS[code], code]);
  expect(res.body.data, label).toBeUndefined();
}
export function sent(res: Response, status = 201, label = ''): any {
  expect([label, res.status, res.body?.error?.code]).toEqual([label, status, undefined]);
  return res.body.data;
}

/** Every row of a paged list, following `nextCursor`. */
export async function pages(g: Gate, token: string, path: string, limit: number): Promise<any[]> {
  const rows: any[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 200; page += 1) {
    const query: string = `${path.includes('?') ? '&' : '?'}limit=${limit}${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`;
    const res = await get(g, token, `${path}${query}`);
    sent(res, 200, path);
    expect(res.body.data.length).toBeLessThanOrEqual(limit);
    rows.push(...res.body.data);
    cursor = res.body.pagination.nextCursor;
    if (cursor === null) return rows;
  }
  throw new Error(`gate: ${path} never ended its pages`);
}

// ---------------------------------------------------------------------------
// Things made through the API
// ---------------------------------------------------------------------------

export const itemBody = (more: Body = {}): Body => ({
  itemId: randomUUID(), name: 'Gate item', category: 'cleaning_consumables', unit: 'bottle', unitCost: '2.5000', ...more,
});
export const depotBody = (more: Body = {}): Body => ({ locationId: randomUUID(), type: 'depot', name: 'Gate depot', ...more });
export const vanBody = (more: Body = {}): Body => ({ locationId: randomUUID(), type: 'vehicle', name: 'Gate van', ...more });
export const storeBody = (siteId: string, more: Body = {}): Body => ({ locationId: randomUUID(), type: 'site', name: 'Gate store', siteId, ...more });

export async function makeLocation(g: Gate, token: string, body: Body): Promise<string> {
  sent(await post(g, token, '/locations', body), 201, 'location');
  return body.locationId as string;
}
export async function makeItem(g: Gate, token: string, more: Body = {}): Promise<string> {
  const body = itemBody(more);
  sent(await post(g, token, '/items', body), 201, 'item');
  return body.itemId as string;
}
export const receipt = (itemId: string, locationId: string, quantity: string, more: Body = {}): Body => ({
  movementId: randomUUID(), itemId, locationId, quantity, unitCost: '2.5000', ...more,
});
export const move = (itemId: string, fromLocationId: string, toLocationId: string, quantity: string, more: Body = {}): Body => ({
  transferId: randomUUID(), itemId, fromLocationId, toLocationId, quantity, ...more,
});
export const writeOff = (itemId: string, locationId: string, quantity: string, more: Body = {}): Body => ({
  movementId: randomUUID(), itemId, locationId, quantity, reason: 'Gate write-off reason', ...more,
});
export const ask = (itemId: string, locationId: string, quantity: string, more: Body = {}): Body => ({
  requestId: randomUUID(), itemId, locationId, quantity, reason: 'Gate request reason', ...more,
});
export async function replenish(g: Gate, token: string, itemId: string, locationId: string, quantity: string, more: Body = {}) {
  return sent(await post(g, token, '/replenishments', receipt(itemId, locationId, quantity, more)), 201, 'replenish');
}

/** A depot, a van held by W1, the store of S1 and of S2 and of S3, and one item with 10 in the depot. */
export interface Stocked {
  readonly itemId: string;
  readonly depot: string;
  readonly van: string;
  readonly store1: string;
  readonly store2: string;
  readonly store3: string;
}
export async function stocked(g: Gate, s: Scene, quantity = '10'): Promise<Stocked> {
  const depot = await makeLocation(g, s.c1, depotBody());
  const van = await makeLocation(g, s.c1, vanBody({ holderWorkerId: s.worker1.userId }));
  const store1 = await makeLocation(g, s.c1, storeBody(s.s1));
  const store2 = await makeLocation(g, s.c1, storeBody(s.s2));
  const store3 = await makeLocation(g, s.c1, storeBody(s.s3));
  const itemId = await makeItem(g, s.c1);
  if (quantity !== '0') await replenish(g, s.c1, itemId, depot, quantity);
  return { itemId, depot, van, store1, store2, store3 };
}

// ---------------------------------------------------------------------------
// Equipment (6.2)
// ---------------------------------------------------------------------------

export const kit = (g: Gate, method: Method, path: string, token: string | undefined, body?: unknown) =>
  call(g, method, `/assets${path}`, token, method === 'get' ? undefined : (body ?? {}));
export const aget = (g: Gate, token: string, path: string) => kit(g, 'get', path, token);
export const apost = (g: Gate, token: string, path: string, body?: unknown) => kit(g, 'post', path, token, body);
export const apatch = (g: Gate, token: string, path: string, body?: unknown) => kit(g, 'patch', path, token, body);

export const assetBody = (more: Body = {}): Body => ({
  assetId: randomUUID(), name: 'Gate vacuum', type: 'security_equipment', costModel: 'per_hour', costRate: '4.50', ...more,
});
export async function makeAsset(g: Gate, token: string, more: Body = {}): Promise<string> {
  const body = assetBody(more);
  sent(await apost(g, token, '/', body), 201, 'asset');
  return body.assetId as string;
}
export type Target = { readonly jobId: string } | { readonly workerId: string } | { readonly siteId: string };
export const assignment = (target: Target, more: Body = {}): Body => ({
  assignmentId: randomUUID(), targetType: 'jobId' in target ? 'job' : 'workerId' in target ? 'worker' : 'site', ...target, ...more,
});
/** Assigns and answers the assignment's id. */
export async function assign(g: Gate, token: string, assetId: string, target: Target, more: Body = {}): Promise<string> {
  const body = assignment(target, more);
  sent(await apost(g, token, `/${assetId}/assignments`, body), 201, 'assign');
  return body.assignmentId as string;
}
export const endIt = (g: Gate, token: string, assetId: string, assignmentId: string) =>
  apost(g, token, `/${assetId}/assignments/${assignmentId}/end`);
export const maintain = (g: Gate, token: string, assetId: string, more: Body = {}) =>
  apost(g, token, `/${assetId}/maintenance`, { maintenanceId: randomUUID(), ...more });
export const complete = (g: Gate, token: string, assetId: string, maintenanceId: string, more: Body = {}) =>
  apost(g, token, `/${assetId}/maintenance/${maintenanceId}/complete`, more);
export const retire = (g: Gate, token: string, assetId: string) => apost(g, token, `/${assetId}/retire`);
export async function readAsset(g: Gate, token: string, assetId: string): Promise<any> {
  return sent(await aget(g, token, `/${assetId}`), 200, 'asset');
}

export const newAssetAsk = (more: Body = {}): Body => ({
  requestId: randomUUID(), kind: 'new_asset', name: 'Asked vacuum', type: 'security_equipment', costModel: 'per_hour', costRate: '5.00', ...more,
});
export const rateAsk = (assetId: string, againstRateId: string, more: Body = {}): Body => ({
  requestId: randomUUID(), kind: 'rate', assetId, costModel: 'per_hour', costRate: '9.00', againstRateId, ...more,
});
export const purchaseAsk = (assetId: string, againstPurchaseCostId: string | null, more: Body = {}): Body => ({
  requestId: randomUUID(), kind: 'purchase_cost', assetId, purchaseCost: '250.00', againstPurchaseCostId, ...more,
});

/** An answer in one line, for races: the status and, on a refusal, its code. */
export const outcome = (r: { status: number; body: any }) => `${r.status} ${r.body.error?.code ?? ''}`.trim();

/** The token of one more CEO of the company. */
export const extraCeo = async (h: Harness, s: Scene) => tokenFor(h, await seedUser(h, { companyId: s.companyId, role: 'ceo' }));
