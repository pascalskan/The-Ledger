import { asc, eq, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { ItemStatus, StockCategory } from "../domain/item";
import type { CatalogueRecord, ItemRecord, ItemRepository, TimePosition } from "../domain/repositories";
import { anyOf, LOCK_STRENGTH, onlyRow, positionOf } from "./common";
import { stockItems } from "./schema";

// T4a-1. The insert is a SQL template because the grants are column by column.

const columns = {
  itemId: stockItems.stockItemId,
  name: stockItems.name,
  sku: stockItems.sku,
  category: stockItems.category,
  description: stockItems.description,
  unit: stockItems.unit,
  reorderThreshold: stockItems.reorderThreshold,
  status: stockItems.status,
  createdBy: stockItems.createdBy,
  createdAt: stockItems.createdAt,
  position: positionOf(stockItems.createdAt),
};

const items = (uow: UnitOfWork) => uow.tx.select(columns).from(stockItems);

function toItem(row: Awaited<ReturnType<typeof items>>[number]): ItemRecord {
  return { ...row, category: row.category as StockCategory, status: row.status as ItemStatus };
}

const after = (position: TimePosition | null) =>
  position === null
    ? undefined
    : sql`(${stockItems.createdAt}, ${stockItems.stockItemId}) > (${position.at}::timestamptz, ${position.id}::uuid)`;

export const itemRepository: ItemRepository<UnitOfWork> = {
  async insert(uow, item) {
    const row = tenantValues(stockItems, uow.context, {
      stockItemId: item.itemId,
      name: item.name,
      sku: item.sku,
      category: item.category,
      description: item.description,
      unit: item.unit,
      reorderThreshold: item.reorderThreshold,
      createdBy: item.createdBy,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${stockItems} (company_id, stock_item_id, name, sku, category, description, unit,
            reorder_threshold, created_by)
          VALUES (${row.companyId}, ${row.stockItemId}, ${row.name}, ${row.sku}, ${row.category}, ${row.description},
            ${row.unit}, ${row.reorderThreshold}, ${row.createdBy})
          ON CONFLICT DO NOTHING RETURNING stock_item_id`,
    );
    return result.rows.length === 1;
  },

  async lock(uow, itemId, strength) {
    const rows = await uow.tx
      .select({ itemId: stockItems.stockItemId })
      .from(stockItems)
      .where(tenantWhere(stockItems, uow.context, eq(stockItems.stockItemId, itemId)))
      .for(LOCK_STRENGTH[strength]);
    return rows.length === 1;
  },

  async find(uow, itemId) {
    const [row] = await items(uow).where(tenantWhere(stockItems, uow.context, eq(stockItems.stockItemId, itemId)));
    return row === undefined ? null : toItem(row);
  },

  async readByIds(uow, itemIds) {
    if (itemIds.length === 0) return [];
    const rows = await items(uow).where(tenantWhere(stockItems, uow.context, anyOf(stockItems.stockItemId, itemIds)));
    return rows.map(toItem);
  },

  async update(uow, itemId, fields) {
    onlyRow(
      await uow.tx
        .update(stockItems)
        .set({
          name: fields.name,
          sku: fields.sku,
          category: fields.category,
          description: fields.description,
          reorderThreshold: fields.reorderThreshold,
          updatedAt: sql`clock_timestamp()`,
        })
        .where(tenantWhere(stockItems, uow.context, eq(stockItems.stockItemId, itemId)))
        .returning({ itemId: stockItems.stockItemId }),
    );
  },

  async discontinue(uow, itemId, by) {
    onlyRow(
      await uow.tx
        .update(stockItems)
        .set({
          status: "discontinued",
          discontinuedAt: sql`clock_timestamp()`,
          discontinuedBy: by,
          updatedAt: sql`clock_timestamp()`,
        })
        .where(tenantWhere(stockItems, uow.context, eq(stockItems.stockItemId, itemId)))
        .returning({ itemId: stockItems.stockItemId }),
    );
  },

  async list(uow, { status }, position, limit) {
    const rows = await items(uow)
      .where(
        tenantWhere(
          stockItems,
          uow.context,
          status === undefined ? undefined : eq(stockItems.status, status),
          after(position),
        ),
      )
      .orderBy(asc(stockItems.createdAt), asc(stockItems.stockItemId))
      .limit(limit);
    return rows.map(toItem);
  },

  // A query of its own, with a type of its own: nothing a worker may not see is selected (§4.11).
  async catalogue(uow, ids, position, limit) {
    const rows = await uow.tx
      .select({
        itemId: stockItems.stockItemId,
        name: stockItems.name,
        sku: stockItems.sku,
        category: stockItems.category,
        unit: stockItems.unit,
        status: stockItems.status,
        position: positionOf(stockItems.createdAt),
      })
      .from(stockItems)
      .where(
        tenantWhere(
          stockItems,
          uow.context,
          ids === null ? eq(stockItems.status, "active") : anyOf(stockItems.stockItemId, ids),
          after(position),
        ),
      )
      .orderBy(asc(stockItems.createdAt), asc(stockItems.stockItemId))
      .limit(limit);
    return rows as CatalogueRecord[];
  },
};
