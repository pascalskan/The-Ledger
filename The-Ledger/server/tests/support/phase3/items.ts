/**
 * Milestones and deliverables as the gate calls them: the two lists, rows written by the owner, the eight routes and
 * the views. Spec: docs/backend/phases/PHASE-3-operational.md 3.9, 5.6, 6.1, 6.3, 8.
 */
import { randomUUID } from 'node:crypto';
import type { Harness } from '../harness.ts';
import type { Gate } from '../phase2/http.ts';
import { call, type Method } from './api.ts';
import { closer } from './api-2.ts';
import { bench33, gate33 } from './shifts.ts';

export interface ItemList {
  readonly name: 'milestone' | 'deliverable';
  readonly path: 'milestones' | 'deliverables';
  readonly idField: 'milestoneId' | 'deliverableId';
  readonly table: 'job_milestones' | 'job_deliverables';
  readonly column: 'milestone_id' | 'deliverable_id';
  readonly type: 'job_milestone_changed' | 'job_deliverable_changed';
  readonly statuses: readonly string[];
  /** The date fields of a body and view, and their columns, in the same order. */
  readonly dates: readonly string[];
  readonly dateColumns: readonly string[];
}

export const MILESTONES: ItemList = {
  name: 'milestone', path: 'milestones', idField: 'milestoneId', table: 'job_milestones', column: 'milestone_id', type: 'job_milestone_changed',
  statuses: ['upcoming', 'in_progress', 'completed', 'delayed'], dates: ['targetDate', 'completedDate'], dateColumns: ['target_date', 'completed_date'],
};
export const DELIVERABLES: ItemList = {
  name: 'deliverable', path: 'deliverables', idField: 'deliverableId', table: 'job_deliverables', column: 'deliverable_id', type: 'job_deliverable_changed',
  statuses: ['pending', 'submitted', 'approved'], dates: ['issuedDate'], dateColumns: ['issued_date'],
};
export const LISTS: readonly ItemList[] = [MILESTONES, DELIVERABLES];
export const BOTH = LISTS.map((list) => [list.name, list] as const);

export const itemBody = (list: ItemList, more: Record<string, unknown> = {}): Record<string, unknown> => ({
  [list.idField]: randomUUID(), title: 'Gate item title', status: list.statuses[0], ...more,
});

export const viewKeys = (list: ItemList): string[] =>
  [list.idField, 'jobId', 'title', 'description', 'status', ...list.dates, 'removedAt'].sort();

export const items = {
  list: (g: Gate, token: string, list: ItemList, jobId: string, query = '') => call(g, 'get', `/jobs/${jobId}/${list.path}${query}`, token),
  create: (g: Gate, token: string, list: ItemList, jobId: string, body: unknown) => call(g, 'post', `/jobs/${jobId}/${list.path}`, token, body),
  update: (g: Gate, token: string, list: ItemList, jobId: string, itemId: string, body: unknown) =>
    call(g, 'patch', `/jobs/${jobId}/${list.path}/${itemId}`, token, body),
  remove: (g: Gate, token: string, list: ItemList, jobId: string, itemId: string) =>
    call(g, 'post', `/jobs/${jobId}/${list.path}/${itemId}/remove`, token),
};

export interface SeedItem {
  readonly itemId?: string;
  readonly title?: string;
  readonly description?: string;
  readonly status?: string;
  readonly removedBy?: string;
}

/** A row written by the owner. */
export async function seedItem(h: Harness, list: ItemList, companyId: string, jobId: string, by: string, v: SeedItem = {}): Promise<string> {
  const itemId = v.itemId ?? randomUUID();
  await h.ownerQuery(
    `INSERT INTO operational.${list.table} (company_id, ${list.column}, job_id, title, description, status, created_by, removed_at, removed_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $8::uuid IS NULL THEN NULL ELSE clock_timestamp() END, $8)`,
    [companyId, itemId, jobId, v.title ?? 'Gate seeded item', v.description ?? null, v.status ?? list.statuses[0], by, v.removedBy ?? null],
  );
  return itemId;
}

/** The stored row, the dates as text. */
export async function itemRow(h: Harness, list: ItemList, companyId: string, itemId: string): Promise<Record<string, any> | undefined> {
  const dates = list.dateColumns.map((d) => `${d}::text AS ${d}`).join(', ');
  return (
    await h.ownerQuery<Record<string, any>>(
      `SELECT job_id, title, description, status, ${dates}, removed_at, removed_by, created_by, updated_at::text AS updated_at
         FROM operational.${list.table} WHERE company_id = $1 AND ${list.column} = $2`,
      [companyId, itemId],
    )
  ).rows[0];
}

export interface ItemRoute {
  readonly list: ItemList;
  readonly method: Method;
  readonly path: string;
  readonly kind: 'list' | 'create' | 'update' | 'remove';
}

/** The eight routes of 6.1 that part 3.4 adds (a list and three writes for each). */
export const ROUTES_34: readonly ItemRoute[] = LISTS.flatMap((list) => [
  { list, method: 'get', path: `/jobs/:jobId/${list.path}`, kind: 'list' },
  { list, method: 'post', path: `/jobs/:jobId/${list.path}`, kind: 'create' },
  { list, method: 'patch', path: `/jobs/:jobId/${list.path}/:itemId`, kind: 'update' },
  { list, method: 'post', path: `/jobs/:jobId/${list.path}/:itemId/remove`, kind: 'remove' },
] as const);

/** A good call of the route for an item that exists; a write changes something. */
export function callRoute(g: Gate, token: string, r: ItemRoute, jobId: string, itemId: string) {
  if (r.kind === 'list') return items.list(g, token, r.list, jobId);
  if (r.kind === 'create') return items.create(g, token, r.list, jobId, itemBody(r.list));
  if (r.kind === 'update') return items.update(g, token, r.list, jobId, itemId, { title: 'Gate changed title' });
  return items.remove(g, token, r.list, jobId, itemId);
}

/** The app with both fakes and the closure port reachable at `/__close/:jobId`, and a world per call. */
export const bench34 = () =>
  bench33(async (h) => {
    const review = await closer();
    return gate33(h, { operational: { exposeClosurePort: true }, extraModules: [review.module] });
  });
