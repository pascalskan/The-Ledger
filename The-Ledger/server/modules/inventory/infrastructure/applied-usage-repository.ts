import { sql } from "drizzle-orm";
import { tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import { negate } from "../domain/decimal";
import type { AppliedUsageRepository } from "../domain/applied-usage";
import { anyOf } from "./common";
import { assetUsage, stockMovements } from "./schema";

// What the worker writes (§3.9, §4.7): a usage movement and a row of an asset's history. Each names its
// columns, which are all the worker's role may name. `ON CONFLICT DO NOTHING`, so that the trigger of a
// movement moves a level once however often the event arrives.

export const appliedUsageRepository: AppliedUsageRepository<UnitOfWork> = {
  async insertMovement(uow, { movementId, mutation }) {
    const row = tenantValues(stockMovements, uow.context, {
      movementId,
      kind: "usage",
      stockItemId: mutation.stockItemId,
      locationId: mutation.locationId,
      quantity: negate(mutation.quantity),
      jobId: mutation.jobId,
      workerId: mutation.workerId,
      submissionId: mutation.submissionId,
      sourceMutationId: mutation.mutationId,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${stockMovements} (company_id, movement_id, kind, stock_item_id, location_id, quantity, job_id,
            worker_id, submission_id, source_mutation_id)
          VALUES (${row.companyId}, ${row.movementId}, ${row.kind}, ${row.stockItemId}, ${row.locationId},
            ${row.quantity}, ${row.jobId}, ${row.workerId}, ${row.submissionId}, ${row.sourceMutationId})
          ON CONFLICT DO NOTHING RETURNING movement_id`,
    );
    return result.rows.length === 1;
  },

  async mutations(uow, mutationIds) {
    if (mutationIds.length === 0) return [];
    const rows = await uow.tx
      .select({
        mutationId: stockMovements.sourceMutationId,
        jobId: stockMovements.jobId,
        workerId: stockMovements.workerId,
        submissionId: stockMovements.submissionId,
        stockItemId: stockMovements.stockItemId,
        locationId: stockMovements.locationId,
        quantity: stockMovements.quantity,
      })
      .from(stockMovements)
      .where(tenantWhere(stockMovements, uow.context, anyOf(stockMovements.sourceMutationId, mutationIds)));
    // A usage movement has all four (`stock_movements_usage_check`).
    return rows.map((row) => ({ ...row, mutationId: row.mutationId!, jobId: row.jobId!, workerId: row.workerId!,
      submissionId: row.submissionId! }));
  },

  async insertCorrection(uow, { movementId, correction }) {
    const row = tenantValues(stockMovements, uow.context, {
      movementId,
      kind: "correction",
      stockItemId: correction.stock.stockItemId,
      locationId: correction.stock.locationId,
      quantity: correction.stock.quantity,
      jobId: correction.jobId,
      workerId: correction.workerId,
      submissionId: correction.submissionId,
      sourceCorrectionId: correction.correctionId,
    });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${stockMovements} (company_id, movement_id, kind, stock_item_id, location_id, quantity, job_id,
            worker_id, submission_id, source_correction_id)
          VALUES (${row.companyId}, ${row.movementId}, ${row.kind}, ${row.stockItemId}, ${row.locationId},
            ${row.quantity}, ${row.jobId}, ${row.workerId}, ${row.submissionId}, ${row.sourceCorrectionId})
          ON CONFLICT DO NOTHING RETURNING movement_id`,
    );
    return result.rows.length === 1;
  },

  async corrections(uow, correctionIds) {
    if (correctionIds.length === 0) return [];
    const rows = await uow.tx
      .select({
        correctionId: stockMovements.sourceCorrectionId,
        jobId: stockMovements.jobId,
        workerId: stockMovements.workerId,
        submissionId: stockMovements.submissionId,
        stockItemId: stockMovements.stockItemId,
        locationId: stockMovements.locationId,
        quantity: stockMovements.quantity,
      })
      .from(stockMovements)
      .where(tenantWhere(stockMovements, uow.context, anyOf(stockMovements.sourceCorrectionId, correctionIds)));
    // A correction has all four (`stock_movements_usage_check`, `_correction_check`).
    return rows.map((row) => ({ ...row, correctionId: row.correctionId!, jobId: row.jobId!, workerId: row.workerId!,
      submissionId: row.submissionId! }));
  },

  async insertEquipment(uow, record) {
    const row = tenantValues(assetUsage, uow.context, { ...record });
    const result = await uow.tx.execute(
      sql`INSERT INTO ${assetUsage} (company_id, equipment_record_id, asset_id, job_id, worker_id, submission_id,
            duration_minutes)
          VALUES (${row.companyId}, ${row.equipmentRecordId}, ${row.assetId}, ${row.jobId}, ${row.workerId},
            ${row.submissionId}, ${row.durationMinutes})
          ON CONFLICT DO NOTHING RETURNING equipment_record_id`,
    );
    return result.rows.length === 1;
  },

  async equipmentRecords(uow, equipmentRecordIds) {
    if (equipmentRecordIds.length === 0) return [];
    return uow.tx
      .select({
        equipmentRecordId: assetUsage.equipmentRecordId,
        jobId: assetUsage.jobId,
        workerId: assetUsage.workerId,
        submissionId: assetUsage.submissionId,
        assetId: assetUsage.assetId,
        durationMinutes: assetUsage.durationMinutes,
      })
      .from(assetUsage)
      .where(tenantWhere(assetUsage, uow.context, anyOf(assetUsage.equipmentRecordId, equipmentRecordIds)));
  },
};
