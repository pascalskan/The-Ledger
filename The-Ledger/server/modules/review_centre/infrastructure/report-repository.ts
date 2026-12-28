import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { ObservationType } from "../domain/codes";
import type { ReportContent, ReportRepository } from "../domain/repositories";
import { insertFiles } from "./file-repository";
import { insertHeader } from "./header";
import { reportEquipmentLines, reportQaObservations, reportStockLines, reportSubmissions } from "./schema";

// T4-4 to T4-7 with their header and files: all written in the header's transaction.

/** The content of these reports, one statement for each table. An id that is no report is absent. */
export async function reportsByIds(uow: UnitOfWork, ids: readonly string[]): Promise<Map<string, ReportContent>> {
  if (ids.length === 0) return new Map();
  const { companyId } = uow.context;
  const of = [...ids];
  const reports = await uow.tx
    .select({ submissionId: reportSubmissions.submissionId, workSummary: reportSubmissions.workSummary })
    .from(reportSubmissions)
    .where(and(eq(reportSubmissions.companyId, companyId), inArray(reportSubmissions.submissionId, of)));
  const stock = await uow.tx
    .select()
    .from(reportStockLines)
    .where(and(eq(reportStockLines.companyId, companyId), inArray(reportStockLines.submissionId, of)))
    .orderBy(asc(reportStockLines.lineNo));
  const equipment = await uow.tx
    .select()
    .from(reportEquipmentLines)
    .where(and(eq(reportEquipmentLines.companyId, companyId), inArray(reportEquipmentLines.submissionId, of)))
    .orderBy(asc(reportEquipmentLines.lineNo));
  const observations = await uow.tx
    .select()
    .from(reportQaObservations)
    .where(and(eq(reportQaObservations.companyId, companyId), inArray(reportQaObservations.submissionId, of)))
    .orderBy(asc(reportQaObservations.observationNo));
  return new Map(
    reports.map((r) => [
      r.submissionId,
      {
        workSummary: r.workSummary,
        stockLines: stock
          .filter((l) => l.submissionId === r.submissionId)
          .map((l) => ({ stockItemId: l.stockItemId, quantity: l.quantity, unit: l.unit, notes: l.notes })),
        equipmentLines: equipment
          .filter((l) => l.submissionId === r.submissionId)
          .map((l) => ({ assetId: l.assetId, durationMinutes: l.durationMinutes, notes: l.notes })),
        observations: observations
          .filter((o) => o.submissionId === r.submissionId)
          .map((o) => ({ observationType: o.observationType as ObservationType, description: o.description })),
      },
    ]),
  );
}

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
    return (await reportsByIds(uow, [submissionId])).get(submissionId) ?? null;
  },
};
