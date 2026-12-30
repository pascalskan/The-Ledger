import { and, asc, eq, isNull, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { AssetStatus, AssetType, TargetType } from "../domain/asset";
import type { AssetRecord, AssetRepository } from "../domain/asset-repositories";
import type { TimePosition } from "../domain/repositories";
import { anyOf, LOCK_STRENGTH, onlyRow, positionOf } from "./common";
import { assetAssignments, assets } from "./schema";

// T4a-7.

const columns = {
  assetId: assets.assetId,
  name: assets.name,
  type: assets.assetType,
  description: assets.description,
  serialNumber: assets.serialNumber,
  purchaseDate: assets.purchaseDate,
  locationId: assets.locationId,
  status: assets.status,
  createdBy: assets.createdBy,
  position: positionOf(assets.createdAt),
};

const select = (uow: UnitOfWork) => uow.tx.select(columns).from(assets);

const toAsset = (row: Awaited<ReturnType<typeof select>>[number]): AssetRecord => ({
  ...row,
  type: row.type as AssetType,
  status: row.status as AssetStatus,
});

const byId = (uow: UnitOfWork, assetId: string) => tenantWhere(assets, uow.context, eq(assets.assetId, assetId));

type Changes = { [Column in keyof typeof assets.$inferInsert]?: (typeof assets.$inferInsert)[Column] | SQL };

async function change(uow: UnitOfWork, assetId: string, set: Changes) {
  onlyRow(
    await uow.tx
      .update(assets)
      .set({ ...set, updatedAt: sql`clock_timestamp()` })
      .where(byId(uow, assetId))
      .returning({ assetId: assets.assetId }),
  );
}

const afterTime = (after: TimePosition | null) =>
  after === null ? undefined : sql`(${assets.createdAt}, ${assets.assetId}) > (${after.at}::timestamptz, ${after.id}::uuid)`;

const TARGET_COLUMN = {
  job: assetAssignments.jobId,
  worker: assetAssignments.workerId,
  site: assetAssignments.siteId,
} as const satisfies Record<TargetType, AnyPgColumn>;

export const assetRepository: AssetRepository<UnitOfWork> = {
  async insert(uow, asset) {
    const row = tenantValues(assets, uow.context, {
      assetId: asset.assetId,
      name: asset.name,
      assetType: asset.type,
      description: asset.description,
      serialNumber: asset.serialNumber,
      purchaseDate: asset.purchaseDate,
      locationId: asset.locationId,
      createdBy: asset.createdBy,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${assets} (company_id, asset_id, name, asset_type, description, serial_number, purchase_date,
            location_id, created_by)
          VALUES (${row.companyId}, ${row.assetId}, ${row.name}, ${row.assetType}, ${row.description},
            ${row.serialNumber}, ${row.purchaseDate}, ${row.locationId}, ${row.createdBy})
          ON CONFLICT DO NOTHING RETURNING asset_id`,
    );
    return result.rows.length === 1;
  },

  async lock(uow, assetId, strength) {
    const rows = await uow.tx
      .select({ assetId: assets.assetId })
      .from(assets)
      .where(byId(uow, assetId))
      .for(LOCK_STRENGTH[strength]);
    return rows.length === 1;
  },

  async find(uow, assetId) {
    const [row] = await select(uow).where(byId(uow, assetId));
    return row === undefined ? null : toAsset(row);
  },

  async readByIds(uow, assetIds) {
    if (assetIds.length === 0) return [];
    const rows = await select(uow).where(tenantWhere(assets, uow.context, anyOf(assets.assetId, assetIds)));
    return rows.map(toAsset);
  },

  async update(uow, assetId, fields) {
    await change(uow, assetId, {
      name: fields.name,
      assetType: fields.type,
      description: fields.description,
      serialNumber: fields.serialNumber,
      purchaseDate: fields.purchaseDate,
      locationId: fields.locationId,
    });
  },

  async setStatus(uow, assetId, status) {
    await change(uow, assetId, { status });
  },

  async retire(uow, assetId, by) {
    await change(uow, assetId, { status: "retired", retiredAt: sql`clock_timestamp()`, retiredBy: by });
  },

  async list(uow, { status }, after, limit) {
    const rows = await select(uow)
      .where(tenantWhere(assets, uow.context, status === undefined ? undefined : eq(assets.status, status), afterTime(after)))
      .orderBy(asc(assets.createdAt), asc(assets.assetId))
      .limit(limit);
    return rows.map(toAsset);
  },

  async listByTarget(uow, target, status, afterAssetId, limit) {
    const rows = await uow.tx
      .select(columns)
      .from(assetAssignments)
      .innerJoin(
        assets,
        and(eq(assets.companyId, assetAssignments.companyId), eq(assets.assetId, assetAssignments.assetId)),
      )
      .where(
        tenantWhere(
          assetAssignments,
          uow.context,
          eq(TARGET_COLUMN[target.type], target.id),
          isNull(assetAssignments.endedAt),
          status === undefined ? undefined : eq(assets.status, status),
          afterAssetId === null ? undefined : sql`${assetAssignments.assetId} > ${afterAssetId}::uuid`,
        ),
      )
      .orderBy(asc(assetAssignments.assetId))
      .limit(limit);
    return rows.map(toAsset);
  },

  async catalogue(uow, userId, ids, after, limit) {
    // No money, place or other holder: what a worker is given has a query of its own (§4.11).
    // Written out: in a selected field the columns lose their table, and `asset_id` would name the inner one.
    const mine = sql<boolean>`EXISTS (SELECT 1 FROM ${assetAssignments} AS held
      WHERE held.company_id = assets.company_id AND held.asset_id = assets.asset_id
        AND held.worker_id = ${userId}::uuid AND held.ended_at IS NULL)`;
    const rows = await uow.tx
      .select({
        assetId: assets.assetId,
        name: assets.name,
        type: assets.assetType,
        serialNumber: assets.serialNumber,
        status: assets.status,
        mine,
        position: positionOf(assets.createdAt),
      })
      .from(assets)
      .where(
        tenantWhere(
          assets,
          uow.context,
          ids === null ? sql`${assets.status} NOT IN ('maintenance','retired')` : anyOf(assets.assetId, ids),
          afterTime(after),
        ),
      )
      .orderBy(asc(assets.createdAt), asc(assets.assetId))
      .limit(limit);
    return rows.map((row) => ({ ...row, type: row.type as AssetType, status: row.status as AssetStatus }));
  },
};
