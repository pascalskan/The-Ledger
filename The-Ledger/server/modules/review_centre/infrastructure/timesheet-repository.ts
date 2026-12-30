import { and, eq, sql, type SQL } from "drizzle-orm";
import type { UnitOfWork } from "../../../platform";
import type { TimesheetRepository } from "../domain/repositories";
import { insertHeader } from "./header";
import { timesheetPricing, timesheetSubmissions } from "./schema";

// T4-1 to T4-3, at shift end and at a correction. Inserts are SQL templates because the grants are column by column.

/** The value of a price, computed where the database's check computes it; never in JavaScript. */
const grossValueOf = (rate: string, billableSeconds: number): SQL =>
  sql`round(${rate}::numeric(10,2) * ${billableSeconds}::bigint / 3600, 2)`;

export const timesheetRepository: TimesheetRepository<UnitOfWork> = {
  async insertTimesheet(uow, t) {
    const stored = await insertHeader(uow, "timesheet", t.shiftId, {
      submissionId: t.submissionId,
      jobId: t.jobId,
      submitterId: t.workerId,
      requiresCeo: t.requiresCeo,
      rejectedSubmissionRef: t.rejectedSubmissionRef,
      capturedAt: t.capturedAt,
      offlineQueued: t.offlineQueued,
      deviceId: t.deviceId,
      arrivedLate: false,
      workOf: null,
      isDirect: false,
    });
    if (!stored) return false;
    const { companyId } = uow.context;
    const at = (moment: Date | null) => moment?.toISOString() ?? null;
    await uow.tx.execute(
      sql`INSERT INTO ${timesheetSubmissions}
            (company_id, submission_id, worker_id, assignment_id, started_at, ended_at, break_minutes, worked_seconds,
             notes, pm_closed, pm_closed_by, pm_close_reason, recorded_by, start_received_at, end_received_at,
             removed_at, held_shift_id, starts_before_assignment, ends_after_removal, ends_after_completion)
          VALUES (${companyId}, ${t.submissionId}, ${t.workerId}, ${t.assignmentId}, ${at(t.startedAt)},
                  ${at(t.endedAt)}, ${t.breakMinutes}, ${t.workedSeconds}, ${t.notes}, ${t.pmClosed}, ${t.pmClosedBy},
                  ${t.pmCloseReason}, ${t.recordedBy}, ${at(t.startReceivedAt)}, ${at(t.endReceivedAt)},
                  ${at(t.removedAt)}, ${t.heldShiftId}, ${t.startsBeforeAssignment}, ${t.endsAfterRemoval},
                  ${t.endsAfterCompletion})`,
    );
    await uow.tx.execute(
      sql`INSERT INTO ${timesheetPricing}
            (company_id, submission_id, worked_seconds, rate, rate_currency, rate_source, rate_set_by,
             billable_seconds, gross_value)
          VALUES (${companyId}, ${t.submissionId}, ${t.workedSeconds}, ${t.rate}, ${t.rateCurrency},
                  ${t.rateSource}, ${t.rateSetBy}, ${t.workedSeconds}, ${grossValueOf(t.rate, t.workedSeconds)})`,
    );
    return true;
  },

  async findShiftFacts(uow, submissionId) {
    const s = timesheetSubmissions;
    const [row] = await uow.tx
      .select({
        assignmentId: s.assignmentId,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        pmClosed: s.pmClosed,
        pmClosedBy: s.pmClosedBy,
        pmCloseReason: s.pmCloseReason,
        recordedBy: s.recordedBy,
        startReceivedAt: s.startReceivedAt,
        endReceivedAt: s.endReceivedAt,
        removedAt: s.removedAt,
        startsBeforeAssignment: s.startsBeforeAssignment,
        endsAfterRemoval: s.endsAfterRemoval,
        endsAfterCompletion: s.endsAfterCompletion,
      })
      .from(s)
      .where(and(eq(s.companyId, uow.context.companyId), eq(s.submissionId, submissionId)));
    return row ?? null;
  },
};
