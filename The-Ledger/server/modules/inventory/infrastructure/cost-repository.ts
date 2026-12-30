import { and, desc, eq, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { CostRecord, CostRepository, TimePosition } from "../domain/repositories";
import { anyOf, positionOf } from "./common";
import { stockItemCosts, stockItems, stockMovementCosts } from "./schema";

// T4a-2 and T4a-6: the one repository that reads a cost table (§4.11). `boundaries.test.ts` names who
// may import it. No worker's answer is built from it.

const CURRENCY = "GBP";

const columns = {
  costId: stockItemCosts.costId,
  itemId: stockItemCosts.stockItemId,
  unitCost: stockItemCosts.unitCost,
  currency: stockItemCosts.currency,
  setBy: stockItemCosts.setBy,
  setAt: stockItemCosts.setAt,
  position: positionOf(stockItemCosts.setAt),
};

interface CostInForceRow extends Record<string, unknown> {
  cost_id: string;
  item_id: string;
  unit_cost: string;
  currency: string;
  set_by: string;
  set_at_ms: number;
  position: string;
}

interface PriceRow extends Record<string, unknown> {
  cost_id: string;
  item_id: string;
  item_name: string;
  unit_cost: string;
  currency: string;
  set_by: string;
  set_at_ms: number;
  position: string;
  previous_id: string | null;
  previous_cost: string | null;
  previous_currency: string | null;
  previous_by: string | null;
  previous_at_ms: number | null;
}

export const costRepository: CostRepository<UnitOfWork> = {
  async insertItemCost(uow, cost) {
    const row = tenantValues(stockItemCosts, uow.context, {
      costId: cost.costId,
      stockItemId: cost.itemId,
      unitCost: cost.unitCost,
      currency: CURRENCY,
      setBy: cost.setBy,
    });
    await uow.tx.execute(
      sql`INSERT INTO ${stockItemCosts} (company_id, cost_id, stock_item_id, unit_cost, currency, set_by)
          VALUES (${row.companyId}, ${row.costId}, ${row.stockItemId}, ${row.unitCost}, ${row.currency}, ${row.setBy})`,
    );
  },

  // One look in `stock_item_costs_set_at_key` for each item, however long its history.
  async costsInForce(uow, itemIds) {
    if (itemIds.length === 0) return new Map();
    const result = await uow.tx.execute<CostInForceRow>(
      sql`SELECT c.cost_id, c.stock_item_id AS item_id, c.unit_cost, c.currency, c.set_by,
                 (extract(epoch FROM c.set_at) * 1000)::float8 AS set_at_ms, ${positionOf(sql`c.set_at`)} AS position
            FROM unnest(${sql.param([...new Set(itemIds)])}::uuid[]) AS i(item_id)
           CROSS JOIN LATERAL (
              SELECT o.cost_id, o.stock_item_id, o.unit_cost, o.currency, o.set_by, o.set_at
                FROM ${stockItemCosts} AS o
               WHERE o.company_id = ${uow.context.companyId} AND o.stock_item_id = i.item_id
               ORDER BY o.set_at DESC LIMIT 1
           ) AS c`,
    );
    return new Map(
      result.rows.map((row) => [
        row.item_id,
        {
          costId: row.cost_id,
          itemId: row.item_id,
          unitCost: row.unit_cost,
          currency: row.currency,
          setBy: row.set_by,
          setAt: new Date(row.set_at_ms),
          position: row.position,
        },
      ]),
    );
  },

  async history(uow, itemId, after, limit): Promise<CostRecord[]> {
    return uow.tx
      .select(columns)
      .from(stockItemCosts)
      .where(
        tenantWhere(
          stockItemCosts,
          uow.context,
          eq(stockItemCosts.stockItemId, itemId),
          after === null ? undefined : sql`${stockItemCosts.setAt} < ${after.at}::timestamptz`,
        ),
      )
      .orderBy(desc(stockItemCosts.setAt))
      .limit(limit);
  },

  // Each row beside the next older one of the same item.
  async recentChanges(uow, after: TimePosition | null, limit) {
    const company = uow.context.companyId;
    const result = await uow.tx.execute<PriceRow>(
      sql`SELECT c.cost_id, c.stock_item_id AS item_id, i.name AS item_name, c.unit_cost, c.currency, c.set_by,
                 (extract(epoch FROM c.set_at) * 1000)::float8 AS set_at_ms,
                 ${positionOf(sql`c.set_at`)} AS position,
                 p.cost_id AS previous_id, p.unit_cost AS previous_cost, p.currency AS previous_currency,
                 p.set_by AS previous_by, (extract(epoch FROM p.set_at) * 1000)::float8 AS previous_at_ms
            FROM ${stockItemCosts} AS c
            JOIN ${stockItems} AS i ON i.company_id = c.company_id AND i.stock_item_id = c.stock_item_id
            LEFT JOIN LATERAL (
              SELECT o.cost_id, o.unit_cost, o.currency, o.set_by, o.set_at FROM ${stockItemCosts} AS o
               WHERE o.company_id = c.company_id AND o.stock_item_id = c.stock_item_id AND o.set_at < c.set_at
               ORDER BY o.set_at DESC LIMIT 1
            ) AS p ON true
           WHERE ${and(
             sql`c.company_id = ${company}`,
             after === null ? undefined : sql`(c.set_at, c.cost_id) < (${after.at}::timestamptz, ${after.id}::uuid)`,
           )}
           ORDER BY c.set_at DESC, c.cost_id DESC
           LIMIT ${limit}`,
    );
    return result.rows.map((row) => ({
      costId: row.cost_id,
      itemId: row.item_id,
      itemName: row.item_name,
      unitCost: row.unit_cost,
      currency: row.currency,
      setBy: row.set_by,
      setAt: new Date(row.set_at_ms),
      position: row.position,
      previous:
        row.previous_id === null
          ? null
          : {
              costId: row.previous_id,
              itemId: row.item_id,
              unitCost: row.previous_cost!,
              currency: row.previous_currency!,
              setBy: row.previous_by!,
              setAt: new Date(row.previous_at_ms!),
              position: "",
            },
    }));
  },

  async insertMovementCost(uow, movementId, unitCost) {
    const row = tenantValues(stockMovementCosts, uow.context, { movementId, unitCost, currency: CURRENCY });
    await uow.tx.execute(
      sql`INSERT INTO ${stockMovementCosts} (company_id, movement_id, unit_cost, currency)
          VALUES (${row.companyId}, ${row.movementId}, ${row.unitCost}, ${row.currency})`,
    );
  },

  async movementCosts(uow, movementIds) {
    if (movementIds.length === 0) return new Map();
    const rows = await uow.tx
      .select({
        movementId: stockMovementCosts.movementId,
        unitCost: stockMovementCosts.unitCost,
        currency: stockMovementCosts.currency,
      })
      .from(stockMovementCosts)
      .where(tenantWhere(stockMovementCosts, uow.context, anyOf(stockMovementCosts.movementId, movementIds)));
    return new Map(rows.map(({ movementId, ...cost }) => [movementId, cost]));
  },
};
