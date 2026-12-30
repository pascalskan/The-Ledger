import { and, asc, eq, isNotNull, ne, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { LocationStatus, LocationType } from "../domain/location";
import type { LocationRecord, LocationRepository, PairPosition } from "../domain/repositories";
import { anyOf, LOCK_STRENGTH, onlyRow, positionOf } from "./common";
import { stockLevels, stockLocations } from "./schema";

// T4a-3.

const columns = {
  locationId: stockLocations.locationId,
  type: stockLocations.locationType,
  name: stockLocations.name,
  siteId: stockLocations.siteId,
  holderWorkerId: stockLocations.holderWorkerId,
  isDefault: stockLocations.isDefault,
  status: stockLocations.status,
  createdBy: stockLocations.createdBy,
  position: positionOf(stockLocations.createdAt),
};

const locations = (uow: UnitOfWork) => uow.tx.select(columns).from(stockLocations);

function toLocation(row: Awaited<ReturnType<typeof locations>>[number]): LocationRecord {
  return { ...row, type: row.type as LocationType, status: row.status as LocationStatus };
}

const byId = (uow: UnitOfWork, locationId: string) =>
  tenantWhere(stockLocations, uow.context, eq(stockLocations.locationId, locationId));

async function change(uow: UnitOfWork, locationId: string, set: Partial<typeof stockLocations.$inferInsert>) {
  onlyRow(
    await uow.tx
      .update(stockLocations)
      .set({ ...set, updatedAt: sql`clock_timestamp()` })
      .where(byId(uow, locationId))
      .returning({ locationId: stockLocations.locationId }),
  );
}

const afterPair = (column: AnyPgColumn, position: PairPosition | null) =>
  position === null
    ? undefined
    : sql`(${column}, ${stockLocations.locationId}) > (${position.first}::uuid, ${position.second}::uuid)`;

export const locationRepository: LocationRepository<UnitOfWork> = {
  async insert(uow, location) {
    const row = tenantValues(stockLocations, uow.context, {
      locationId: location.locationId,
      locationType: location.type,
      name: location.name,
      siteId: location.siteId,
      holderWorkerId: location.holderWorkerId,
      isDefault: location.isDefault,
      createdBy: location.createdBy,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${stockLocations} (company_id, location_id, location_type, name, site_id, holder_worker_id,
            is_default, created_by)
          VALUES (${row.companyId}, ${row.locationId}, ${row.locationType}, ${row.name}, ${row.siteId},
            ${row.holderWorkerId}, ${row.isDefault}, ${row.createdBy})
          ON CONFLICT DO NOTHING RETURNING location_id`,
    );
    return result.rows.length === 1;
  },

  async lock(uow, locationId, strength) {
    const rows = await uow.tx
      .select({ locationId: stockLocations.locationId })
      .from(stockLocations)
      .where(byId(uow, locationId))
      .for(LOCK_STRENGTH[strength]);
    return rows.length === 1;
  },

  async find(uow, locationId) {
    const [row] = await locations(uow).where(byId(uow, locationId));
    return row === undefined ? null : toLocation(row);
  },

  async readByIds(uow, locationIds) {
    if (locationIds.length === 0) return [];
    const rows = await locations(uow).where(
      tenantWhere(stockLocations, uow.context, anyOf(stockLocations.locationId, locationIds)),
    );
    return rows.map(toLocation);
  },

  update: (uow, locationId, { name, holderWorkerId }) => change(uow, locationId, { name, holderWorkerId }),
  setStatus: (uow, locationId, status, holderWorkerId) => change(uow, locationId, { status, holderWorkerId }),
  setDefault: (uow, locationId, isDefault) => change(uow, locationId, { isDefault }),

  async hasDefault(uow) {
    return (await this.findDefault(uow)) !== null;
  },

  async findDefault(uow) {
    const [row] = await locations(uow).where(
      tenantWhere(stockLocations, uow.context, sql`${stockLocations.isDefault}`),
    );
    return row === undefined ? null : toLocation(row);
  },

  async lockDepots(uow, namedId) {
    await uow.tx
      .select({ locationId: stockLocations.locationId })
      .from(stockLocations)
      .where(
        tenantWhere(
          stockLocations,
          uow.context,
          or(
            and(eq(stockLocations.locationType, "depot"), eq(stockLocations.status, "active")),
            eq(stockLocations.locationId, namedId),
          ),
        ),
      )
      .orderBy(asc(stockLocations.locationId))
      .for("no key update");
  },

  async hasOtherActiveStore(uow, siteId, locationId) {
    const rows = await uow.tx
      .select({ locationId: stockLocations.locationId })
      .from(stockLocations)
      .where(
        tenantWhere(
          stockLocations,
          uow.context,
          eq(stockLocations.siteId, siteId),
          eq(stockLocations.status, "active"),
          ne(stockLocations.locationId, locationId),
        ),
      )
      .limit(1);
    return rows.length === 1;
  },

  async hasOtherActiveVan(uow, holderWorkerId, locationId) {
    const rows = await uow.tx
      .select({ locationId: stockLocations.locationId })
      .from(stockLocations)
      .where(
        tenantWhere(
          stockLocations,
          uow.context,
          eq(stockLocations.holderWorkerId, holderWorkerId),
          eq(stockLocations.status, "active"),
          ne(stockLocations.locationId, locationId),
        ),
      )
      .limit(1);
    return rows.length === 1;
  },

  async list(uow, { type, status }, after, limit) {
    const rows = await locations(uow)
      .where(
        tenantWhere(
          stockLocations,
          uow.context,
          type === undefined ? undefined : eq(stockLocations.locationType, type),
          status === undefined ? undefined : eq(stockLocations.status, status),
          after === null
            ? undefined
            : sql`(${stockLocations.createdAt}, ${stockLocations.locationId}) > (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(asc(stockLocations.createdAt), asc(stockLocations.locationId))
      .limit(limit);
    return rows.map(toLocation);
  },

  async listUsagePlaces(uow, siteId, workerId) {
    const rows = await locations(uow)
      .where(
        tenantWhere(
          stockLocations,
          uow.context,
          eq(stockLocations.status, "active"),
          or(
            siteId === null ? undefined : eq(stockLocations.siteId, siteId),
            eq(stockLocations.holderWorkerId, workerId),
            sql`${stockLocations.isDefault}`,
          ),
        ),
      )
      .orderBy(asc(stockLocations.locationId));
    return rows.map(toLocation);
  },

  async listSiteIds(uow) {
    const rows = await uow.tx
      .selectDistinct({ siteId: stockLocations.siteId })
      .from(stockLocations)
      .where(tenantWhere(stockLocations, uow.context, isNotNull(stockLocations.siteId)));
    return rows.map((row) => row.siteId!);
  },

  async listStoresWithStock(uow, after, limit) {
    const holdsStock = sql`EXISTS (SELECT 1 FROM ${stockLevels} WHERE ${and(
      tenantWhere(stockLevels, uow.context),
      eq(stockLevels.locationId, stockLocations.locationId),
      sql`${stockLevels.quantityAvailable} <> 0`,
    )})`;
    const rows = await locations(uow)
      .where(
        tenantWhere(
          stockLocations,
          uow.context,
          isNotNull(stockLocations.siteId),
          holdsStock,
          afterPair(stockLocations.siteId, after),
        ),
      )
      .orderBy(asc(stockLocations.siteId), asc(stockLocations.locationId))
      .limit(limit);
    return rows.map(toLocation);
  },

  async listHeldVans(uow, after, limit) {
    const rows = await locations(uow)
      .where(
        tenantWhere(
          stockLocations,
          uow.context,
          eq(stockLocations.status, "active"),
          isNotNull(stockLocations.holderWorkerId),
          afterPair(stockLocations.holderWorkerId, after),
        ),
      )
      .orderBy(asc(stockLocations.holderWorkerId), asc(stockLocations.locationId))
      .limit(limit);
    return rows.map(toLocation);
  },
};
