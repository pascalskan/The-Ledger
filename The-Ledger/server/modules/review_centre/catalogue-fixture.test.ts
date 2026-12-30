import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { TestPools } from "../../platform/testing/index";

// What the module's own database tests share about report lines, which name real stock items and
// equipment (Phase 4a spec §3.11): a catalogue that knows no id, for tests that are not about usage,
// and the rows behind the ids the others use, seeded as the owner.

/** Not annotated as the catalogue's type, so that it may answer more than one version of it asks. */
export const noCatalogue = Object.freeze({
  resolveStock: async () => [],
  resolveAssets: async () => [],
  describeUsage: async () => ({ stock: [], assets: [] }),
  suggestStockLocations: async () => [],
  judgeNamedLocations: async () => null,
});

/** Items with their cost and equipment with its rate, in one transaction: the presence triggers are deferred. */
export async function seedCatalogued(
  owner: TestPools["owner"],
  companyId: string,
  createdBy: string,
  ids: { readonly stock?: readonly string[]; readonly assets?: readonly string[] },
): Promise<void> {
  await owner.inTransaction(async (client) => {
    for (const id of ids.stock ?? []) {
      await client.query(
        `INSERT INTO inventory.stock_items (company_id, stock_item_id, name, category, unit, created_by)
         VALUES ($1, $2, 'Cable', 'maintenance_supplies', 'm', $3)`,
        [companyId, id, createdBy],
      );
      await client.query(
        `INSERT INTO inventory.stock_item_costs (company_id, cost_id, stock_item_id, unit_cost, currency, set_by)
         VALUES ($1, $2, $3, 1, 'GBP', $4)`,
        [companyId, randomUUID(), id, createdBy],
      );
    }
    for (const id of ids.assets ?? []) {
      await client.query(
        `INSERT INTO inventory.assets (company_id, asset_id, name, asset_type, created_by)
         VALUES ($1, $2, 'Saw', 'security_equipment', $3)`,
        [companyId, id, createdBy],
      );
      await client.query(
        `INSERT INTO inventory.asset_rates (company_id, rate_id, asset_id, cost_model, cost_rate, currency, set_by)
         VALUES ($1, $2, $3, 'per_hour', 1, 'GBP', $4)`,
        [companyId, randomUUID(), id, createdBy],
      );
    }
  });
}

describe("the catalogue that knows no id", () => {
  it("answers no stock item", async () => {
    expect(await noCatalogue.resolveStock()).toEqual([]);
  });
});
