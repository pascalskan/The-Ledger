import { desc, eq, isNull, sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { MaintenanceRecord, MaintenanceRepository, UsageRepository } from "../domain/asset-repositories";
import { anyOf, onlyRow, positionOf } from "./common";
import { assetMaintenance as records, assetUsage as usage } from "./schema";

// T4a-11 and T4a-12: the history of an asset.

const columns = {
  maintenanceId: records.maintenanceId,
  assetId: records.assetId,
  startedAt: records.startedAt,
  startedBy: records.startedBy,
  endedAssignmentId: records.endedAssignmentId,
  notes: records.notes,
  completedAt: records.completedAt,
  completedBy: records.completedBy,
  completionNotes: records.completionNotes,
  position: positionOf(records.startedAt),
};

const select = (uow: UnitOfWork) => uow.tx.select(columns).from(records);

export const maintenanceRepository: MaintenanceRepository<UnitOfWork> = {
  async insert(uow, record) {
    const row = tenantValues(records, uow.context, { ...record });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${records} (company_id, maintenance_id, asset_id, started_by, ended_assignment_id, notes)
          VALUES (${row.companyId}, ${row.maintenanceId}, ${row.assetId}, ${row.startedBy},
            ${row.endedAssignmentId}, ${row.notes})
          ON CONFLICT DO NOTHING RETURNING maintenance_id`,
    );
    return result.rows.length === 1;
  },

  async find(uow, maintenanceId): Promise<MaintenanceRecord | null> {
    const [row] = await select(uow).where(tenantWhere(records, uow.context, eq(records.maintenanceId, maintenanceId)));
    return row ?? null;
  },

  async openOf(uow, assetIds) {
    if (assetIds.length === 0) return new Map();
    const rows = await select(uow).where(
      tenantWhere(records, uow.context, anyOf(records.assetId, assetIds), isNull(records.completedAt)),
    );
    return new Map(rows.map((row) => [row.assetId, row]));
  },

  async complete(uow, maintenanceId, by, notes) {
    onlyRow(
      await uow.tx
        .update(records)
        .set({ completedAt: sql`clock_timestamp()`, completedBy: by, completionNotes: notes })
        .where(tenantWhere(records, uow.context, eq(records.maintenanceId, maintenanceId)))
        .returning({ maintenanceId: records.maintenanceId }),
    );
  },

  async history(uow, assetId, after, limit) {
    return select(uow)
      .where(
        tenantWhere(
          records,
          uow.context,
          eq(records.assetId, assetId),
          after === null
            ? undefined
            : sql`(${records.startedAt}, ${records.maintenanceId}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(desc(records.startedAt), desc(records.maintenanceId))
      .limit(limit);
  },
};

export const usageRepository: UsageRepository<UnitOfWork> = {
  async history(uow, assetId, after, limit) {
    return uow.tx
      .select({
        equipmentRecordId: usage.equipmentRecordId,
        jobId: usage.jobId,
        workerId: usage.workerId,
        submissionId: usage.submissionId,
        durationMinutes: usage.durationMinutes,
        recordedAt: usage.recordedAt,
        position: positionOf(usage.recordedAt),
      })
      .from(usage)
      .where(
        tenantWhere(
          usage,
          uow.context,
          eq(usage.assetId, assetId),
          after === null
            ? undefined
            : sql`(${usage.recordedAt}, ${usage.equipmentRecordId}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(desc(usage.recordedAt), desc(usage.equipmentRecordId))
      .limit(limit);
  },
};
