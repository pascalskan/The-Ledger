/**
 * What the Review Centre's usage lines need from Phase 4a (§11.2), for rows that are not about it: the catalogue of an
 * app that knows no id, and real items and assets behind the ids a fake catalogue knows, so that the keys on the report
 * lines hold them. Seeded as the owner by 9.1's rules: an item with its cost, an asset with its rate, in one transaction.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { Harness } from '../harness.ts';
import { committed } from './seeds.ts';

/**
 * Passed always, since from Phase 4a the Review Centre has no default of its own. `judgeNamedLocations` is Phase 4a's
 * method: the factory's type has no such field before it, so this object is not annotated with that type.
 */
export const noCatalogue = Object.freeze({
  resolveStock: async () => [],
  resolveAssets: async () => [],
  describeUsage: async () => ({ stock: [], assets: [] }),
  suggestStockLocations: async () => [],
  judgeNamedLocations: async () => null,
});

const insert = (c: pg.PoolClient, table: string, row: Record<string, unknown>) => {
  const names = Object.keys(row);
  return c.query(`INSERT INTO inventory.${table} (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(row));
};

export async function seedCatalogued(
  h: Harness,
  s: { readonly companyId: string; readonly ceo: { readonly userId: string } },
  ids: { readonly stock?: readonly string[]; readonly assets?: readonly string[] },
): Promise<void> {
  const company = s.companyId;
  const by = s.ceo.userId;
  await committed(h, async (c) => {
    for (const id of ids.stock ?? []) {
      await insert(c, 'stock_items', { company_id: company, stock_item_id: id, name: 'Gate item', category: 'cleaning_consumables', unit: 'box', created_by: by });
      await insert(c, 'stock_item_costs', { company_id: company, cost_id: randomUUID(), stock_item_id: id, unit_cost: '1.0000', currency: 'GBP', set_by: by });
    }
    for (const id of ids.assets ?? []) {
      await insert(c, 'assets', { company_id: company, asset_id: id, name: 'Gate asset', asset_type: 'security_equipment', created_by: by });
      await insert(c, 'asset_rates', { company_id: company, rate_id: randomUUID(), asset_id: id, cost_model: 'per_hour', cost_rate: '1.00', currency: 'GBP', set_by: by });
    }
  });
}
