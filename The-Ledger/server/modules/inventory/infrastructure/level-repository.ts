import { and, asc, eq, isNull, not, or, sql, type SQL } from "drizzle-orm";
import { tenantScope, tenantWhere, type UnitOfWork } from "../../../platform";
import type { LocationStatus } from "../domain/location";
import type { LevelRecord, LevelRepository, PairPosition } from "../domain/repositories";
import { anyOf } from "./common";
import { stockItems, stockLevels, stockLocations } from "./schema";

// T4a-4. Read only: the trigger on the movements is the one writer.

const columns = {
  itemId: stockLevels.stockItemId,
  itemName: stockItems.name,
  unit: stockItems.unit,
  itemStatus: stockItems.status,
  threshold: stockItems.reorderThreshold,
  locationId: stockLevels.locationId,
  locationName: stockLocations.name,
  locationStatus: stockLocations.status,
  siteId: stockLocations.siteId,
  quantity: stockLevels.quantityAvailable,
  updatedAt: stockLevels.updatedAt,
};

/** Each level with its item and its place, every table held to the company. */
const joined = (uow: UnitOfWork) =>
  uow.tx
    .select(columns)
    .from(stockLevels)
    .innerJoin(
      stockItems,
      and(tenantScope(stockItems, uow.context), eq(stockItems.stockItemId, stockLevels.stockItemId)),
    )
    .innerJoin(
      stockLocations,
      and(tenantScope(stockLocations, uow.context), eq(stockLocations.locationId, stockLevels.locationId)),
    );

const toLevel = ({ itemStatus, ...row }: Awaited<ReturnType<typeof joined>>[number]): LevelRecord => ({
  ...row,
  itemActive: itemStatus === "active",
  locationStatus: row.locationStatus as LocationStatus,
});

const one = (uow: UnitOfWork, itemId: string, locationId: string) =>
  tenantWhere(
    stockLevels,
    uow.context,
    eq(stockLevels.stockItemId, itemId),
    eq(stockLevels.locationId, locationId),
  );

/** The lists that span places go by location, then item. */
async function byPlace(uow: UnitOfWork, condition: SQL | undefined, after: PairPosition | null, limit: number) {
  const rows = await joined(uow)
    .where(
      tenantWhere(
        stockLevels,
        uow.context,
        condition,
        after === null
          ? undefined
          : sql`(${stockLevels.locationId}, ${stockLevels.stockItemId}) > (${after.first}::uuid, ${after.second}::uuid)`,
      ),
    )
    .orderBy(asc(stockLevels.locationId), asc(stockLevels.stockItemId))
    .limit(limit);
  return rows.map(toLevel);
}

export const levelRepository: LevelRepository<UnitOfWork> = {
  async lock(uow, itemId, locationId) {
    const [row] = await uow.tx
      .select({ quantity: stockLevels.quantityAvailable })
      .from(stockLevels)
      .where(one(uow, itemId, locationId))
      .for("no key update");
    return row?.quantity ?? null;
  },

  async read(uow, itemId, locationId) {
    const [row] = await uow.tx
      .select({ quantity: stockLevels.quantityAvailable })
      .from(stockLevels)
      .where(one(uow, itemId, locationId));
    return row?.quantity ?? null;
  },

  async stockHeld(uow, locationId) {
    const [row] = await uow.tx
      .select({ negative: sql<boolean>`${stockLevels.quantityAvailable} < 0` })
      .from(stockLevels)
      .where(
        tenantWhere(
          stockLevels,
          uow.context,
          eq(stockLevels.locationId, locationId),
          sql`${stockLevels.quantityAvailable} <> 0`,
        ),
      )
      .orderBy(asc(stockLevels.quantityAvailable))
      .limit(1);
    return row === undefined ? null : row.negative ? "negative" : "positive";
  },

  async totalsOf(uow, itemIds) {
    if (itemIds.length === 0) return new Map();
    const rows = await uow.tx
      .select({ itemId: stockLevels.stockItemId, total: sql<string>`sum(${stockLevels.quantityAvailable})::text` })
      .from(stockLevels)
      .where(tenantWhere(stockLevels, uow.context, anyOf(stockLevels.stockItemId, itemIds)))
      .groupBy(stockLevels.stockItemId);
    return new Map(rows.map((row) => [row.itemId, row.total]));
  },

  async listStocked(uow, itemIds, locationIds) {
    if (itemIds.length === 0 || locationIds.length === 0) return [];
    return uow.tx
      .select({ itemId: stockLevels.stockItemId, locationId: stockLevels.locationId })
      .from(stockLevels)
      .where(
        tenantWhere(
          stockLevels,
          uow.context,
          anyOf(stockLevels.stockItemId, itemIds),
          anyOf(stockLevels.locationId, locationIds),
          sql`${stockLevels.quantityAvailable} > 0`,
        ),
      );
  },

  async listByItem(uow, itemId, afterLocationId, limit) {
    const rows = await joined(uow)
      .where(
        tenantWhere(
          stockLevels,
          uow.context,
          eq(stockLevels.stockItemId, itemId),
          afterLocationId === null ? undefined : sql`${stockLevels.locationId} > ${afterLocationId}::uuid`,
        ),
      )
      .orderBy(asc(stockLevels.locationId))
      .limit(limit);
    return rows.map(toLevel);
  },

  async listByLocation(uow, locationId, afterItemId, limit) {
    const rows = await joined(uow)
      .where(
        tenantWhere(
          stockLevels,
          uow.context,
          eq(stockLevels.locationId, locationId),
          afterItemId === null ? undefined : sql`${stockLevels.stockItemId} > ${afterItemId}::uuid`,
        ),
      )
      .orderBy(asc(stockLevels.stockItemId))
      .limit(limit);
    return rows.map(toLevel);
  },

  listNegative: (uow, after, limit) => byPlace(uow, sql`${stockLevels.quantityAvailable} < 0`, after, limit),

  listBelowThreshold: (uow, archivedSiteIds, after, limit) =>
    byPlace(
      uow,
      and(
        eq(stockItems.status, "active"),
        sql`${stockLevels.quantityAvailable} < ${stockItems.reorderThreshold}`,
        eq(stockLocations.status, "active"),
        archivedSiteIds.length === 0
          ? undefined
          : or(isNull(stockLocations.siteId), not(anyOf(stockLocations.siteId, archivedSiteIds))),
      ),
      after,
      limit,
    ),

  listAtInactive: (uow, after, limit) =>
    byPlace(
      uow,
      and(eq(stockLocations.status, "inactive"), sql`${stockLevels.quantityAvailable} <> 0`),
      after,
      limit,
    ),
};
