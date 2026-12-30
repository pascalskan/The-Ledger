import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { tenantWhere, type TenantTable, type UnitOfWork } from "../../../platform";
import type { NameReads } from "../domain/name-repository";
import { anyOf } from "./common";
import { assets, stockItems, stockLocations } from "./schema";

// Names alone, of whatever status: a record keeps naming what it used after that is retired. No cost,
// rate or count is selected.

async function named(uow: UnitOfWork, table: TenantTable & PgTable, id: AnyPgColumn, name: AnyPgColumn, ids: readonly string[]) {
  const rows = await uow.tx.select({ id, name }).from(table).where(tenantWhere(table, uow.context, anyOf(id, ids)));
  return rows.map((row) => ({ id: row.id as string, name: row.name as string }));
}

export const nameRepository: NameReads<UnitOfWork> = {
  stockItems: (uow, ids) => named(uow, stockItems, stockItems.stockItemId, stockItems.name, ids),
  assets: (uow, ids) => named(uow, assets, assets.assetId, assets.name, ids),
  locations: (uow, ids) => named(uow, stockLocations, stockLocations.locationId, stockLocations.name, ids),
};
