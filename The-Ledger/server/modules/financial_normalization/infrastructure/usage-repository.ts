import { asc, and, eq, sql } from "drizzle-orm";
import { tenantWhere, type UnitOfWork } from "../../../platform";
import type {
  EquipmentRecord,
  StockRecord,
  UsageRecordRepository,
  UsageRecords,
} from "../domain/repositories";
import type { CostModel } from "../domain/values";
import { headerColumns, insertRows } from "./record-repository";
import { equipmentUsageRecords, inventoryMutations, records } from "./schema";

// T5-1, 4 and 5 at an approval. The headers of all lines go in one insert and each kind's rows in one
// more, each `INSERT … SELECT` from the report's frozen lines (§3.9); only the price is given.

const byLine = <T extends { readonly lineNo: number }>(rows: T[]): T[] => rows.sort((a, b) => a.lineNo - b.lineNo);

export const usageRecordRepository: UsageRecordRepository<UnitOfWork> = {
  async listUsage(uow, submissionId) {
    const ofSubmission = tenantWhere(records, uow.context, eq(records.submissionId, submissionId));
    const header = { recordId: records.recordId, lineNo: records.lineNo, currency: records.currency, amount: records.amount };
    const stock = await uow.tx
      .select({
        ...header,
        stockItemId: inventoryMutations.stockItemId,
        quantity: inventoryMutations.quantity,
        locationId: inventoryMutations.locationId,
        unitCost: inventoryMutations.unitCost,
      })
      .from(records)
      .innerJoin(
        inventoryMutations,
        and(eq(inventoryMutations.companyId, records.companyId), eq(inventoryMutations.recordId, records.recordId)),
      )
      .where(ofSubmission)
      .orderBy(asc(records.lineNo));
    const equipment = await uow.tx
      .select({
        ...header,
        assetId: equipmentUsageRecords.assetId,
        durationMinutes: equipmentUsageRecords.durationMinutes,
        costModel: equipmentUsageRecords.costModel,
        costRate: equipmentUsageRecords.costRate,
      })
      .from(records)
      .innerJoin(
        equipmentUsageRecords,
        and(
          eq(equipmentUsageRecords.companyId, records.companyId),
          eq(equipmentUsageRecords.recordId, records.recordId),
        ),
      )
      .where(ofSubmission)
      .orderBy(asc(records.lineNo));
    return { stock, equipment: equipment.map((row) => ({ ...row, costModel: row.costModel as CostModel })) };
  },

  async readReport(uow, submissionId) {
    const { companyId } = uow.context;
    const result = await uow.tx.execute(
      sql`SELECT 'recorded' AS line FROM ${records}
           WHERE company_id = ${companyId} AND submission_id = ${submissionId}
          UNION ALL
          SELECT 'stock ' || line_no || ' ' || stock_item_id AS line FROM review.report_stock_lines
           WHERE company_id = ${companyId} AND submission_id = ${submissionId}
          UNION ALL
          SELECT 'equipment ' || line_no || ' ' || asset_id FROM review.report_equipment_lines
           WHERE company_id = ${companyId} AND submission_id = ${submissionId}`,
    );
    const found = result.rows.map((row) => String(row.line));
    return { recorded: found.includes("recorded"), lines: found.filter((line) => line !== "recorded") };
  },

  async insertUsage(uow, made, stock, equipment): Promise<UsageRecords> {
    const { companyId } = uow.context;
    const priced = [
      ...stock.map(
        (line) =>
          sql`(${line.recordId}::uuid, 'inventory_mutation', ${line.lineNo}::int, ${line.unitCost}::numeric,
               NULL::text, ${line.currency}::text)`,
      ),
      ...equipment.map(
        (line) =>
          sql`(${line.recordId}::uuid, 'equipment_usage_record', ${line.lineNo}::int, ${line.costRate}::numeric,
               ${line.costModel}::text, ${line.currency}::text)`,
      ),
    ];
    const headers = await insertRows(
      uow,
      sql`INSERT INTO ${records} ${headerColumns}
          SELECT s.company_id, v.record_id, v.record_type, s.job_id, s.submission_id, v.line_no,
                 ${made.workerId}::uuid,
                 CASE WHEN v.record_type = 'inventory_mutation' THEN round(l.quantity * v.price, 2)
                      WHEN v.cost_model = 'per_hour' THEN round(e.duration_minutes * v.price / 60, 2)
                      WHEN v.cost_model = 'per_use' THEN round(v.price, 2) END,
                 v.currency, s.decided_by, s.decided_at
            FROM review.submissions AS s
           CROSS JOIN (VALUES ${sql.join(priced, sql`, `)})
                   AS v (record_id, record_type, line_no, price, cost_model, currency)
            LEFT JOIN review.report_stock_lines AS l ON l.company_id = s.company_id
                  AND l.submission_id = s.submission_id AND l.line_no = v.line_no
                  AND v.record_type = 'inventory_mutation'
            LEFT JOIN review.report_equipment_lines AS e ON e.company_id = s.company_id
                  AND e.submission_id = s.submission_id AND e.line_no = v.line_no
                  AND v.record_type = 'equipment_usage_record'
           WHERE s.company_id = ${companyId} AND s.submission_id = ${made.submissionId}
          RETURNING record_id, amount::text AS amount`,
      priced.length,
    );
    const amounts = new Map(headers.map((row) => [String(row.record_id), String(row.amount)]));

    let stockRecords: StockRecord[] = [];
    if (stock.length > 0) {
      const values = stock.map(
        (line) =>
          sql`(${line.lineNo}::int, ${line.recordId}::uuid, ${line.locationId}::uuid, ${line.unitCost}::numeric)`,
      );
      const rows = await insertRows(
        uow,
        sql`INSERT INTO ${inventoryMutations} (company_id, record_id, stock_item_id, quantity, unit, location_id,
              unit_cost)
            SELECT l.company_id, v.record_id, l.stock_item_id, l.quantity, l.unit, v.location_id, v.unit_cost
              FROM review.report_stock_lines AS l
              JOIN (VALUES ${sql.join(values, sql`, `)}) AS v (line_no, record_id, location_id, unit_cost)
                ON v.line_no = l.line_no
             WHERE l.company_id = ${companyId} AND l.submission_id = ${made.submissionId}
            RETURNING record_id, stock_item_id, quantity::text AS quantity, location_id,
              unit_cost::text AS unit_cost`,
        stock.length,
      );
      const written = new Map(rows.map((row) => [String(row.record_id), row]));
      stockRecords = stock.map((line) => {
        const row = written.get(line.recordId)!;
        return {
          ...line,
          stockItemId: String(row.stock_item_id),
          quantity: String(row.quantity),
          locationId: String(row.location_id),
          unitCost: String(row.unit_cost),
          amount: amounts.get(line.recordId)!,
        };
      });
    }

    let equipmentRecords: EquipmentRecord[] = [];
    if (equipment.length > 0) {
      const values = equipment.map(
        (line) => sql`(${line.lineNo}::int, ${line.recordId}::uuid, ${line.costModel}::text, ${line.costRate}::numeric)`,
      );
      const rows = await insertRows(
        uow,
        sql`INSERT INTO ${equipmentUsageRecords} (company_id, record_id, asset_id, duration_minutes, cost_model,
              cost_rate)
            SELECT l.company_id, v.record_id, l.asset_id, l.duration_minutes, v.cost_model, v.cost_rate
              FROM review.report_equipment_lines AS l
              JOIN (VALUES ${sql.join(values, sql`, `)}) AS v (line_no, record_id, cost_model, cost_rate)
                ON v.line_no = l.line_no
             WHERE l.company_id = ${companyId} AND l.submission_id = ${made.submissionId}
            RETURNING record_id, asset_id, duration_minutes::int AS duration_minutes, cost_rate::text AS cost_rate`,
        equipment.length,
      );
      const written = new Map(rows.map((row) => [String(row.record_id), row]));
      equipmentRecords = equipment.map((line) => {
        const row = written.get(line.recordId)!;
        return {
          ...line,
          assetId: String(row.asset_id),
          durationMinutes: Number(row.duration_minutes),
          costRate: String(row.cost_rate),
          amount: amounts.get(line.recordId)!,
        };
      });
    }
    return { stock: byLine(stockRecords), equipment: byLine(equipmentRecords) };
  },
};
