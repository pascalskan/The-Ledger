import { sql } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { SubmissionRepository, UnsettledSubmission } from "../domain/repositories";
import { counts } from "./header";
import { submissions } from "./schema";

export const submissionRepository: SubmissionRepository<UnitOfWork> = {
  // Waiting rows, uncorrected rejections and unreplaced withdrawals (§4.9 step 3). A correction is
  // looked up by its reference and not by the job: an expense may be corrected onto another one. An
  // expense has no shift, so no live row ever replaces it: every withdrawn expense is a loss.
  async listUnsettled(uow, jobId) {
    const result = await uow.tx.execute(
      sql`SELECT s.submission_id AS "submissionId", s.submission_type AS "type", s.status = 'pending_review' AS "pending",
                 s.status
            FROM ${submissions} AS s
           WHERE s.company_id = ${uow.context.companyId} AND s.job_id = ${jobId}
             AND (s.status = 'pending_review'
                  OR (s.status IN ('rejected', 'withdrawn')
                      AND NOT (s.status = 'rejected' AND EXISTS (
                            SELECT 1 FROM ${submissions} AS c
                             WHERE c.company_id = s.company_id AND c.rejected_submission_ref = s.submission_id
                               AND ${counts(sql`c.status`)}))
                      AND NOT EXISTS (
                            SELECT 1 FROM ${submissions} AS l
                             WHERE l.company_id = s.company_id AND l.submission_type = s.submission_type
                               AND l.shift_id = s.shift_id AND l.status IN ('pending_review', 'approved'))))
           ORDER BY s.submitted_at, s.submission_id`,
    );
    return result.rows as unknown as UnsettledSubmission[];
  },
};
