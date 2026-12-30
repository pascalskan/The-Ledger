import { sql, type SQLWrapper } from "drizzle-orm";
import { tenantValues, type UnitOfWork } from "../../../platform";
import type { NewHeader } from "../domain/repositories";
import { submissions } from "./schema";

/**
 * Whether a correction of this status counts for what it corrects (INV4-03): a withdrawn one does not.
 * The word is literal SQL, as `submissions_correction_key` is partial on it.
 */
export const counts = (status: SQLWrapper) => sql`${status} <> 'withdrawn'`;

/** Takes a submission's header `FOR NO KEY UPDATE`, to the end of the unit. */
export async function lockSubmissionRow(uow: UnitOfWork, submissionId: string): Promise<void> {
  await uow.tx.execute(
    sql`SELECT 1 FROM ${submissions}
         WHERE company_id = ${uow.context.companyId} AND submission_id = ${submissionId}
           FOR NO KEY UPDATE`,
  );
}

/**
 * The header of a submission, named column by column as the grants are. False when the id or another
 * uniqueness rule refused it: nothing is written then, and no error is raised (§4.5).
 */
export async function insertHeader(
  uow: UnitOfWork,
  submissionType: "timesheet" | "report" | "expense",
  shiftId: string | null,
  h: NewHeader,
): Promise<boolean> {
  const row = tenantValues(submissions, uow.context, {
    submissionId: h.submissionId,
    submissionType,
    jobId: h.jobId,
    submitterId: h.submitterId,
    shiftId,
    requiresCeo: h.requiresCeo,
    rejectedSubmissionRef: h.rejectedSubmissionRef,
    offlineQueued: h.offlineQueued,
    deviceId: h.deviceId,
    arrivedLate: h.arrivedLate,
    workOf: h.workOf,
    isDirect: h.isDirect,
  });
  const result = await uow.tx.execute(
    sql`INSERT INTO ${submissions}
          (company_id, submission_id, submission_type, job_id, submitter_id, shift_id, requires_ceo,
           rejected_submission_ref, captured_at, offline_queued, device_id, arrived_late, work_of, is_direct)
        VALUES (${row.companyId}, ${row.submissionId}, ${row.submissionType}, ${row.jobId}, ${row.submitterId},
                ${row.shiftId}, ${row.requiresCeo}, ${row.rejectedSubmissionRef},
                ${h.capturedAt?.toISOString() ?? null}, ${row.offlineQueued}, ${row.deviceId},
                ${row.arrivedLate}, ${row.workOf}, ${row.isDirect})
        ON CONFLICT DO NOTHING`,
  );
  return result.rowCount === 1;
}
