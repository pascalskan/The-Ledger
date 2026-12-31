import { sql, type SQL } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { ObservationType } from "../domain/codes";
import type { ItemChange } from "../domain/item-correction";
import type { ReportPhoto, SharedReportRepository } from "../domain/shared-reports";
import { files, itemCorrections, reportQaObservations, reportSubmissions, submissions } from "./schema";
import { date, epoch, micros, optionalDate } from "./sql-time";

// The reads for sharing approved reports (Phase 6a §4.1). Each names its columns, and each holds the
// one condition on the header, `approvedReport`, so that nothing else is ever answered.

const approvedReport = (companyId: string): SQL =>
  sql`s.company_id = ${companyId} AND s.submission_type = 'report' AND s.status = 'approved'`;

/** A photo of the report, arrived and not erased. `f` is the file. */
const arrivedPhoto = sql`f.purpose IN ('report_photo', 'qa_photo') AND f.uploaded_at IS NOT NULL AND f.erased_at IS NULL`;

const photosOf = sql`(SELECT coalesce(json_agg(json_build_object(
      'fileId', f.file_id, 'contentType', f.content_type, 'byteSize', f.byte_size) ORDER BY f.position, f.file_id), '[]')
    FROM ${files} AS f
   WHERE f.company_id = s.company_id AND f.submission_id = s.submission_id AND ${arrivedPhoto})`;

const lastCorrectionOf = sql`(SELECT coalesce(max(c.correction_no), 0) FROM ${itemCorrections} AS c
   WHERE c.company_id = s.company_id AND c.submission_id = s.submission_id)`;

interface SummaryRow extends Record<string, unknown> {
  submissionId: string;
  submittedAt: number;
  capturedAt: number | null;
  photos: ReportPhoto[];
  position: string;
}

interface ReportRow extends Record<string, unknown> {
  submissionId: string;
  internalJobId: string;
  submittedAt: number;
  capturedAt: number | null;
  correctionNo: number;
  workSummary: string;
  observations: { lineNo: number; type: ObservationType; description: string }[];
  photos: ReportPhoto[];
  changes: ItemChange[][];
}

interface PhotoRow extends Record<string, unknown> {
  fileId: string;
  contentType: ReportPhoto["contentType"];
  byteSize: number;
  submissionId: string;
  internalJobId: string;
  internalStorageKey: string;
}

/** The objects `json_agg` built, with their keys in one order. */
const photo = ({ fileId, contentType, byteSize }: ReportPhoto): ReportPhoto => ({ fileId, contentType, byteSize });

export const sharedReportRepository: SharedReportRepository<UnitOfWork> = {
  async listOfJob(uow, jobId, after, limit) {
    const from =
      after === null
        ? sql``
        : sql`AND (s.submitted_at, s.submission_id) < (${after.position}::timestamptz, ${after.submissionId}::uuid)`;
    const result = await uow.tx.execute<SummaryRow>(
      sql`SELECT s.submission_id AS "submissionId", ${epoch(sql`s.submitted_at`)} AS "submittedAt",
                 ${epoch(sql`s.captured_at`)} AS "capturedAt", ${photosOf} AS "photos",
                 ${micros(sql`s.submitted_at`)} AS "position"
            FROM ${submissions} AS s
           WHERE ${approvedReport(uow.context.companyId)} AND s.job_id = ${jobId} ${from}
           ORDER BY s.submitted_at DESC, s.submission_id DESC
           LIMIT ${limit}`,
    );
    return result.rows.map((row) => ({
      submissionId: row.submissionId,
      submittedAt: date(row.submittedAt),
      capturedAt: optionalDate(row.capturedAt),
      photos: row.photos.map(photo),
      position: row.position,
    }));
  },

  // One statement: the text and the number of the last correction cannot disagree.
  async find(uow, submissionId) {
    const result = await uow.tx.execute<ReportRow>(
      sql`SELECT s.submission_id AS "submissionId", s.job_id AS "internalJobId", ${epoch(sql`s.submitted_at`)} AS "submittedAt",
                 ${epoch(sql`s.captured_at`)} AS "capturedAt", ${lastCorrectionOf} AS "correctionNo",
                 r.work_summary AS "workSummary",
                 (SELECT coalesce(json_agg(json_build_object(
                           'lineNo', o.observation_no, 'type', o.observation_type, 'description', o.description)
                           ORDER BY o.observation_no), '[]')
                    FROM ${reportQaObservations} AS o
                   WHERE o.company_id = s.company_id AND o.submission_id = s.submission_id) AS "observations",
                 ${photosOf} AS "photos",
                 (SELECT coalesce(json_agg(c.changes ORDER BY c.correction_no), '[]')
                    FROM ${itemCorrections} AS c
                   WHERE c.company_id = s.company_id AND c.submission_id = s.submission_id) AS "changes"
            FROM ${submissions} AS s
            JOIN ${reportSubmissions} AS r ON r.company_id = s.company_id AND r.submission_id = s.submission_id
           WHERE ${approvedReport(uow.context.companyId)} AND s.submission_id = ${submissionId}`,
    );
    const row = result.rows[0];
    if (row === undefined) return null;
    return {
      submissionId: row.submissionId,
      internalJobId: row.internalJobId,
      submittedAt: date(row.submittedAt),
      capturedAt: optionalDate(row.capturedAt),
      correctionNo: row.correctionNo,
      workSummary: row.workSummary,
      observations: row.observations.map(({ lineNo, type, description }) => ({ lineNo, type, description })),
      photos: row.photos.map(photo),
      changes: row.changes.flat(),
    };
  },

  async findPhoto(uow, fileId) {
    const result = await uow.tx.execute<PhotoRow>(
      sql`SELECT f.file_id AS "fileId", f.content_type AS "contentType", f.byte_size AS "byteSize",
                 s.submission_id AS "submissionId", s.job_id AS "internalJobId", f.storage_key AS "internalStorageKey"
            FROM ${files} AS f
            JOIN ${submissions} AS s ON s.company_id = f.company_id AND s.submission_id = f.submission_id
           WHERE f.company_id = ${uow.context.companyId} AND f.file_id = ${fileId} AND ${arrivedPhoto}
             AND ${approvedReport(uow.context.companyId)}`,
    );
    const row = result.rows[0];
    return row === undefined ? null : { ...row };
  },

  async lastCorrectionNumbers(uow, submissionIds) {
    const result = await uow.tx.execute<{ submissionId: string; correctionNo: number }>(
      sql`SELECT s.submission_id AS "submissionId", ${lastCorrectionOf} AS "correctionNo"
            FROM ${submissions} AS s
           WHERE ${approvedReport(uow.context.companyId)}
             AND s.submission_id = ANY(${sql.param([...submissionIds])}::uuid[])`,
    );
    return result.rows.map(({ submissionId, correctionNo }) => ({ submissionId, correctionNo }));
  },
};
