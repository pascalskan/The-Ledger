import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { ObservationType } from "../domain/codes";
import type { ReportRepository } from "../domain/repositories";
import { insertFiles } from "./file-repository";
import { insertHeader } from "./header";
import { reportEquipmentLines, reportQaObservations, reportStockLines, reportSubmissions } from "./schema";

// T4-4 to T4-7 with their header and files: all written in the header's transaction.

export const reportRepository: ReportRepository<UnitOfWork> = {
  async insertReport(uow, r) {
    if (!(await insertHeader(uow, "report", r.shiftId, r))) return "id_taken";
    const { companyId } = uow.context;
    const insert = async (into: SQL, rows: readonly SQL[]) => {
      if (rows.length > 0) await uow.tx.execute(sql`INSERT INTO ${into} VALUES ${sql.join([...rows], sql`, `)}`);
    };
    await uow.tx.execute(
      sql`INSERT INTO ${reportSubmissions} (company_id, submission_id, work_summary)
          VALUES (${companyId}, ${r.submissionId}, ${r.workSummary})`,
    );
    await insert(
      sql`${reportStockLines} (company_id, submission_id, line_no, stock_item_id, quantity, unit, notes)`,
      r.stockLines.map(
        (l, i) =>
          sql`(${companyId}, ${r.submissionId}, ${i + 1}, ${l.stockItemId}, ${l.quantity}, ${l.unit}, ${l.notes})`,
      ),
    );
    await insert(
      sql`${reportEquipmentLines} (company_id, submission_id, line_no, asset_id, duration_minutes, notes)`,
      r.equipmentLines.map(
        (l, i) =>
          sql`(${companyId}, ${r.submissionId}, ${i + 1}, ${l.assetId}, ${l.durationMinutes}, ${l.notes})`,
      ),
    );
    await insert(
      sql`${reportQaObservations} (company_id, submission_id, observation_no, observation_type, description)`,
      r.observations.map(
        (o, i) => sql`(${companyId}, ${r.submissionId}, ${i + 1}, ${o.observationType}, ${o.description})`,
      ),
    );
    // After the observations: a photo of one names it.
    const owner = { submissionId: r.submissionId, issueId: null, uploadedBy: r.submitterId };
    return (await insertFiles(uow, owner, r.files)) ? "inserted" : "file_id_taken";
  },

  async findReport(uow, submissionId) {
    const { companyId } = uow.context;
    const [report] = await uow.tx
      .select({ workSummary: reportSubmissions.workSummary })
      .from(reportSubmissions)
      .where(and(eq(reportSubmissions.companyId, companyId), eq(reportSubmissions.submissionId, submissionId)));
    if (report === undefined) return null;
    const stockLines = await uow.tx
      .select({
        stockItemId: reportStockLines.stockItemId,
        quantity: reportStockLines.quantity,
        unit: reportStockLines.unit,
        notes: reportStockLines.notes,
      })
      .from(reportStockLines)
      .where(and(eq(reportStockLines.companyId, companyId), eq(reportStockLines.submissionId, submissionId)))
      .orderBy(asc(reportStockLines.lineNo));
    const equipmentLines = await uow.tx
      .select({
        assetId: reportEquipmentLines.assetId,
        durationMinutes: reportEquipmentLines.durationMinutes,
        notes: reportEquipmentLines.notes,
      })
      .from(reportEquipmentLines)
      .where(and(eq(reportEquipmentLines.companyId, companyId), eq(reportEquipmentLines.submissionId, submissionId)))
      .orderBy(asc(reportEquipmentLines.lineNo));
    const observations = await uow.tx
      .select({
        observationType: reportQaObservations.observationType,
        description: reportQaObservations.description,
      })
      .from(reportQaObservations)
      .where(and(eq(reportQaObservations.companyId, companyId), eq(reportQaObservations.submissionId, submissionId)))
      .orderBy(asc(reportQaObservations.observationNo));
    return {
      workSummary: report.workSummary,
      stockLines,
      equipmentLines,
      observations: observations.map((o) => ({ ...o, observationType: o.observationType as ObservationType })),
    };
  },
};
