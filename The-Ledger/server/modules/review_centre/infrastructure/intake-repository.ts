import { sql, type SQL } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import { LIMIT_HISTORY_DAYS } from "../domain/limits";
import type { IntakeRepository, StoredHeader } from "../domain/repositories";
import { files, issueLogs, submissions } from "./schema";

// What intake reads before it writes (§4.5, §4.15). Each read is a new statement after the locks, so
// it sees what the request that held them before has committed.

// Times come back as milliseconds since 1970: the driver's own timestamp text is not relied on.
const epoch = (column: SQL) => sql`(extract(epoch FROM ${column}) * 1000)::float8`;
const date = (value: unknown) => new Date(Number(value));

export const intakeRepository: IntakeRepository<UnitOfWork> = {
  async now(uow) {
    const result = await uow.tx.execute(sql`SELECT ${epoch(sql`clock_timestamp()`)} AS "now"`);
    return date((result.rows[0] as { now: unknown }).now);
  },

  async findHeader(uow, submissionId) {
    const result = await uow.tx.execute(
      sql`SELECT submission_id AS "submissionId", submission_type AS "type", job_id AS "jobId",
                 submitter_id AS "submitterId", shift_id AS "shiftId",
                 rejected_submission_ref AS "rejectedSubmissionRef"
            FROM ${submissions}
           WHERE company_id = ${uow.context.companyId} AND submission_id = ${submissionId}`,
    );
    return (result.rows[0] as unknown as StoredHeader | undefined) ?? null;
  },

  async reportsOfShift(uow, shiftId) {
    const result = await uow.tx.execute(
      sql`SELECT submission_id AS "submissionId", status
            FROM ${submissions}
           WHERE company_id = ${uow.context.companyId} AND shift_id = ${shiftId} AND submission_type = 'report'
           ORDER BY submitted_at DESC, submission_id DESC`,
    );
    const reports = result.rows as unknown as { submissionId: string; status: string }[];
    return {
      live: reports.some((r) => r.status === "pending_review" || r.status === "approved"),
      latestRejected: reports.find((r) => r.status === "rejected")?.submissionId ?? null,
    };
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
