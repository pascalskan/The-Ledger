import { sql } from "drizzle-orm";
import { tenantValues, type UnitOfWork } from "../../../platform";
import type { NewHeader } from "../domain/repositories";
import { submissions } from "./schema";

/**
 * The header of a report or an expense, named column by column as the grants are. False when the id
 * or another uniqueness rule refused it: nothing is written then, and no error is raised (§4.5). A
 * timesheet's header is made with its price, in timesheet-repository.ts.
 */
export async function insertHeader(
  uow: UnitOfWork,
  submissionType: "report" | "expense",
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
  });
  const result = await uow.tx.execute(
    sql`INSERT INTO ${submissions}
          (company_id, submission_id, submission_type, job_id, submitter_id, shift_id, requires_ceo,
           rejected_submission_ref, captured_at, offline_queued, device_id, arrived_late, work_of)
        VALUES (${row.companyId}, ${row.submissionId}, ${row.submissionType}, ${row.jobId}, ${row.submitterId},
                ${row.shiftId}, ${row.requiresCeo}, ${row.rejectedSubmissionRef},
                ${h.capturedAt?.toISOString() ?? null}, ${row.offlineQueued}, ${row.deviceId},
                ${row.arrivedLate}, ${row.workOf})
        ON CONFLICT DO NOTHING`,
  );
  return result.rowCount === 1;
}
