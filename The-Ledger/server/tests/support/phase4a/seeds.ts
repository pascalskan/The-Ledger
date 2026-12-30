/**
 * Rows seeded by the owner, by the rules of 9.1 (the triggers stop the owner too: a level only through movements, an
 * item with its cost, a transfer both legs, a movement its cost row, an approved request its movement), and what the
 * rows read back: the "S" snapshot and the level check.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { expect } from 'vitest';
import type { Harness } from '../harness.ts';
import { committed } from '../phase4/seeds.ts';
import { approvedFor } from './approved.ts';
import type { Scene } from './app.ts';

export { committed };

export async function insert(client: pg.PoolClient | Harness, table: string, row: Record<string, unknown>): Promise<void> {
  const columns = Object.keys(row);
  const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`;
  if ('ownerQuery' in client) await client.ownerQuery(sql, Object.values(row));
  else await client.query(sql, Object.values(row));
}

export interface SeedItem {
  readonly id?: string;
  readonly name?: string;
  readonly threshold?: number | null;
  readonly cost?: string;
  readonly by?: string;
  readonly createdAt?: string;
}
export async function seedItem(h: Harness, s: { companyId: string; ceo: { userId: string } }, more: SeedItem = {}): Promise<string> {
  const id = more.id ?? randomUUID();
  const by = more.by ?? s.ceo.userId;
  await committed(h, async (c) => {
    await insert(c, 'inventory.stock_items', {
      company_id: s.companyId, stock_item_id: id, name: more.name ?? 'Seeded item', category: 'cleaning_consumables', unit: 'box',
      reorder_threshold: more.threshold ?? null, created_by: by, ...(more.createdAt ? { created_at: more.createdAt } : {}),
    });
    await insert(c, 'inventory.stock_item_costs', {
      company_id: s.companyId, cost_id: randomUUID(), stock_item_id: id, unit_cost: more.cost ?? '1.0000', currency: 'GBP', set_by: by,
    });
  });
  return id;
}

export async function seedLocation(
  h: Harness,
  s: { companyId: string; ceo: { userId: string } },
  type: 'depot' | 'vehicle' | 'site',
  more: { id?: string; siteId?: string; holder?: string; isDefault?: boolean; status?: string; name?: string } = {},
): Promise<string> {
  const id = more.id ?? randomUUID();
  await insert(h, 'inventory.stock_locations', {
    company_id: s.companyId, location_id: id, location_type: type, name: more.name ?? `Seeded ${type}`, site_id: more.siteId ?? null,
    holder_worker_id: more.holder ?? null, is_default: more.isDefault ?? false, status: more.status ?? 'active', created_by: s.ceo.userId,
  });
  return id;
}

export interface SeedMovement {
  readonly itemId: string;
  readonly locationId: string;
  /** Signed. */
  readonly quantity: string;
  readonly kind?: 'replenishment' | 'writeoff' | 'usage';
  readonly jobId?: string;
  readonly workerId?: string;
  readonly by?: string;
  readonly cost?: string;
  readonly recordedAt?: string;
}
/** A movement as 9.1 wants it: a receipt or write-off with its cost row, a usage row with its four columns. */
export async function seedMovement(h: Harness, s: Scene, m: SeedMovement): Promise<string> {
  const id = randomUUID();
  const kind = m.kind ?? (m.quantity.startsWith('-') ? 'usage' : 'replenishment');
  const usage = kind === 'usage';
  const row = {
    company_id: s.companyId, movement_id: id, kind, stock_item_id: m.itemId, location_id: m.locationId, quantity: m.quantity,
    recorded_by: usage ? null : (m.by ?? s.ceo.userId), note: kind === 'writeoff' ? 'Seeded reason' : null,
    job_id: usage ? (m.jobId ?? s.j1) : null, worker_id: usage ? (m.workerId ?? s.worker1.userId) : null,
    submission_id: usage ? randomUUID() : null, source_mutation_id: usage ? randomUUID() : null,
    ...(m.recordedAt ? { recorded_at: m.recordedAt } : {}),
  };
  if (usage) await approvedFor(h, row);
  await committed(h, async (c) => {
    await insert(c, 'inventory.stock_movements', row);
    if (!usage) await insert(c, 'inventory.stock_movement_costs', { company_id: s.companyId, movement_id: id, unit_cost: m.cost ?? '1.0000', currency: 'GBP' });
  });
  return id;
}

export async function seedRequest(
  h: Harness,
  s: Scene,
  r: { itemId: string; locationId: string; by: string; quantity?: string; at?: string; status?: 'pending' | 'declined' | 'withdrawn'; id?: string },
): Promise<string> {
  const id = r.id ?? randomUUID();
  const status = r.status ?? 'pending';
  await insert(h, 'inventory.write_off_requests', {
    company_id: s.companyId, request_id: id, stock_item_id: r.itemId, location_id: r.locationId, quantity: r.quantity ?? '1',
    reason: 'Seeded request', requested_by: r.by, status, ...(r.at ? { requested_at: r.at } : {}),
    ...(status === 'pending' ? {} : {
      decided_by: status === 'withdrawn' ? r.by : s.ceo.userId, decided_at: r.at ?? new Date().toISOString(),
      decision_note: status === 'declined' ? 'Seeded decline' : null,
    }),
  });
  return id;
}

/** Every table of `inventory`, found in the catalogue, so that a table of a later part is read too. */
export async function inventoryTables(h: Harness): Promise<string[]> {
  const found = await h.ownerQuery<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'inventory' AND c.relkind = 'r' ORDER BY 1`,
  );
  if (found.rows.length === 0) throw new Error('gate: schema inventory has no table');
  return found.rows.map((r) => r.name);
}

export async function snapshot(h: Harness, companyId: string): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  const read = async (name: string, from: string) => {
    out[name] = (await h.ownerQuery<{ row: string }>(`SELECT t::text AS row FROM ${from} t WHERE company_id = $1 ORDER BY 1`, [companyId])).rows.map((r) => r.row);
  };
  for (const table of await inventoryTables(h)) await read(table, `inventory."${table}"`);
  await read('audit', 'audit.audit_entries');
  await read('events', 'intelligence.event_outbox');
  return out;
}

/** "S": rows, audit entries and events of the company are what they were. */
export async function still(h: Harness, companyId: string, work: () => Promise<unknown>): Promise<void> {
  const before = await snapshot(h, companyId);
  await work();
  expect(await snapshot(h, companyId)).toEqual(before);
}

/** 3.8: every level is the sum of its movements, and there is no movement without a level (9.1, after every write). */
export async function sumsHold(h: Harness, companyId: string): Promise<void> {
  const wrong = await h.ownerQuery(
    `SELECT coalesce(l.stock_item_id, m.stock_item_id) AS item, coalesce(l.location_id, m.location_id) AS location, l.quantity_available, m.total
       FROM (SELECT * FROM inventory.stock_levels WHERE company_id = $1) l
       FULL JOIN (SELECT stock_item_id, location_id, sum(quantity) AS total FROM inventory.stock_movements WHERE company_id = $1 GROUP BY 1, 2) m
         ON l.stock_item_id = m.stock_item_id AND l.location_id = m.location_id
      WHERE l.quantity_available IS DISTINCT FROM m.total`,
    [companyId],
  );
  expect(wrong.rows).toEqual([]);
}

export async function level(h: Harness, companyId: string, itemId: string, locationId: string): Promise<number> {
  const found = await h.ownerQuery<{ q: string }>(
    'SELECT quantity_available::text AS q FROM inventory.stock_levels WHERE company_id = $1 AND stock_item_id = $2 AND location_id = $3',
    [companyId, itemId, locationId],
  );
  return Number(found.rows[0]?.q ?? 0);
}

export const count = async (h: Harness, sql: string, values: unknown[] = []): Promise<number> =>
  (await h.ownerQuery<{ n: number }>(`SELECT count(*)::int AS n FROM (${sql}) q`, values)).rows[0]!.n;

export interface SeedAsset {
  readonly id?: string;
  readonly name?: string;
  readonly type?: string;
  readonly status?: 'available' | 'assigned' | 'maintenance' | 'retired';
  readonly rate?: string;
  readonly purchaseCost?: string;
  readonly locationId?: string;
  readonly createdAt?: string;
  /** An open assignment (status `assigned`). */
  readonly target?: { jobId: string } | { workerId: string } | { siteId: string };
}
export interface SeededAsset {
  readonly assetId: string;
  readonly rateId: string;
  readonly purchaseCostId: string | null;
  readonly assignmentId: string | null;
  readonly maintenanceId: string | null;
}
/** An asset with its rate, and the row its status needs, in one owner transaction (9.1). */
export async function seedAsset(h: Harness, s: { companyId: string; ceo: { userId: string } }, more: SeedAsset = {}): Promise<SeededAsset> {
  const assetId = more.id ?? randomUUID();
  const rateId = randomUUID();
  const purchaseCostId = more.purchaseCost === undefined ? null : randomUUID();
  const assignmentId = more.target === undefined ? null : randomUUID();
  const status = more.status ?? (assignmentId === null ? 'available' : 'assigned');
  const maintenanceId = status === 'maintenance' ? randomUUID() : null;
  const company_id = s.companyId;
  const by = s.ceo.userId;
  await committed(h, async (c) => {
    await insert(c, 'inventory.assets', {
      company_id, asset_id: assetId, name: more.name ?? 'Seeded asset', asset_type: more.type ?? 'security_equipment', location_id: more.locationId ?? null,
      created_by: by, ...(more.createdAt ? { created_at: more.createdAt } : {}),
    });
    await insert(c, 'inventory.asset_rates', { company_id, rate_id: rateId, asset_id: assetId, cost_model: 'per_hour', cost_rate: more.rate ?? '4.50', currency: 'GBP', set_by: by });
    if (purchaseCostId !== null) {
      await insert(c, 'inventory.asset_purchase_costs', { company_id, purchase_cost_id: purchaseCostId, asset_id: assetId, purchase_cost: more.purchaseCost, currency: 'GBP', set_by: by });
    }
    if (assignmentId !== null) {
      const t = more.target as { jobId?: string; workerId?: string; siteId?: string };
      await insert(c, 'inventory.asset_assignments', {
        company_id, assignment_id: assignmentId, asset_id: assetId, target_type: t.jobId ? 'job' : t.workerId ? 'worker' : 'site',
        job_id: t.jobId ?? null, worker_id: t.workerId ?? null, site_id: t.siteId ?? null, assigned_by: by,
      });
    }
    if (maintenanceId !== null) await insert(c, 'inventory.asset_maintenance', { company_id, maintenance_id: maintenanceId, asset_id: assetId, started_by: by });
    if (status === 'retired') {
      await c.query(`UPDATE inventory.assets SET status = 'retired', retired_at = now(), retired_by = $3 WHERE company_id = $1 AND asset_id = $2`, [company_id, assetId, by]);
    } else if (status !== 'available') {
      await c.query('UPDATE inventory.assets SET status = $3 WHERE company_id = $1 AND asset_id = $2', [company_id, assetId, status]);
    }
  });
  return { assetId, rateId, purchaseCostId, assignmentId, maintenanceId };
}
