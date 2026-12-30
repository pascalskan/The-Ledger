import { sql, type SQL } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import { lineageOf, type ShiftSubmission } from "../domain/correction";
import { LIMIT_HISTORY_DAYS } from "../domain/limits";
import type { IntakeRepository, StoredHeader } from "../domain/repositories";
import { counts } from "./header";
import { files, issueLogs, submissions } from "./schema";
import { date, epoch } from "./sql-time";

// What intake reads before it writes (§4.5, §4.15). Each read is a new statement after the locks, so
// it sees what the request that held them before has committed.

export const intakeRepository: IntakeRepository<UnitOfWork> = {
  async now(uow) {
    const result = await uow.tx.execute(sql`SELECT ${epoch(sql`clock_timestamp()`)} AS "now"`);
    return date((result.rows[0] as { now: unknown }).now);
  },

  async findHeader(uow, submissionId) {
    const result = await uow.tx.execute(
      sql`SELECT submission_id AS "submissionId", submission_type AS "type", job_id AS "jobId",
                 submitter_id AS "submitterId", shift_id AS "shiftId",
                 rejected_submission_ref AS "rejectedSubmissionRef", is_direct AS "isDirect"
            FROM ${submissions}
           WHERE company_id = ${uow.context.companyId} AND submission_id = ${submissionId}`,
    );
    return (result.rows[0] as unknown as StoredHeader | undefined) ?? null;
  },

  async lineageOfShift(uow, shiftId, type) {
    const result = await uow.tx.execute(
      sql`SELECT submission_id AS "submissionId", status
            FROM ${submissions}
           WHERE company_id = ${uow.context.companyId} AND shift_id = ${shiftId} AND submission_type = ${type}
           ORDER BY submitted_at DESC, submission_id DESC`,
    );
    return lineageOf(result.rows as unknown as ShiftSubmission[]);
  },

  async hasCorrection(uow, submissionId) {
    const result = await uow.tx.execute(
      sql`SELECT 1 FROM ${submissions}
           WHERE company_id = ${uow.context.companyId} AND rejected_submission_ref = ${submissionId}
             AND ${counts(sql`status`)}
           LIMIT 1`,
    );
    return result.rows.length > 0;
  },

  async countedFor(uow, accountId, liftedAt) {
    const { companyId } = uow.context;
    // `statement_timestamp()`, unlike `clock_timestamp()`, can bound an index. This statement runs after
    // the locks, so it is later than every row it has to count.
    const since = (column: SQL) =>
      sql`${column} > statement_timestamp() - make_interval(days => ${LIMIT_HISTORY_DAYS})
          AND ${column} > coalesce(${liftedAt?.toISOString() ?? null}::timestamptz, '-infinity')`;
    const items = await uow.tx.execute(
      sql`SELECT ${epoch(sql`s.submitted_at`)} AS "at", s.job_id AS "jobId"
            FROM ${submissions} AS s
           WHERE s.company_id = ${companyId} AND s.submitter_id = ${accountId} AND ${since(sql`s.submitted_at`)}
             AND (s.submission_type <> 'timesheet'
                  OR EXISTS (SELECT 1 FROM ${submissions} AS earlier
                              WHERE earlier.company_id = s.company_id AND earlier.shift_id = s.shift_id
                                AND earlier.submission_type = 'timesheet'
                                AND (earlier.submitted_at, earlier.submission_id) < (s.submitted_at, s.submission_id)))
           UNION ALL
          SELECT ${epoch(sql`i.created_at`)}, i.job_id
            FROM ${issueLogs} AS i
           WHERE i.company_id = ${companyId} AND i.reported_by = ${accountId} AND ${since(sql`i.created_at`)}`,
    );
    // A carried file adds no object and no bytes (§4.15).
    const declared = await uow.tx.execute(
      sql`SELECT ${epoch(sql`f.created_at`)} AS "at", f.byte_size AS "bytes"
            FROM ${files} AS f
           WHERE f.company_id = ${companyId} AND f.uploaded_by = ${accountId} AND ${since(sql`f.created_at`)}
             AND f.copied_from_file_id IS NULL`,
    );
    return {
      items: (items.rows as unknown as { at: unknown; jobId: string }[]).map((r) => ({ at: date(r.at), jobId: r.jobId })),
      files: (declared.rows as unknown as { at: unknown; bytes: unknown }[]).map((r) => ({
        at: date(r.at),
        bytes: Number(r.bytes),
      })),
    };
  },
};
