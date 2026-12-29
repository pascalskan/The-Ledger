import { randomUUID } from "node:crypto";
import type { UnitOfWork } from "../../../platform";
import type { ShiftEnded, ShiftEndedInput } from "../../operational";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import { requiresCeo } from "../domain/requires-ceo";
import type { NewTimesheet, TimesheetRepository } from "../domain/repositories";
import { originalWorkedTime, storedFlags } from "../domain/shift-timesheet";
import { isFinished } from "../domain/submission";
import type { createLateAcceptance } from "./late-hours";

// UC4-01: the timesheet of a shift, made in the shift end's own unit and under its locks. With no late
// acceptance it takes no lock and refuses nothing for a business reason (§4.8); with one it also
// approves (§4.7).

export interface ShiftTimesheetDependencies {
  readonly admitLate: ReturnType<typeof createLateAcceptance>;
  readonly timesheets: Pick<TimesheetRepository<UnitOfWork>, "insertTimesheet">;
  readonly jobs: {
    getJobContext(
      uow: UnitOfWork,
      jobId: string,
    ): Promise<{ readonly status: string; readonly completedAt: Date | null } | null>;
  };
}

export function createShiftEnded(deps: ShiftTimesheetDependencies): ShiftEnded {
  return {
    async onShiftEnded(uow: UnitOfWork, shift: ShiftEndedInput): Promise<string> {
      const late = shift.lateAcceptance;
      const approve = late === null ? null : await deps.admitLate(uow, shift, late);
      const job = await deps.jobs.getJobContext(uow, shift.jobId);
      if (job === null) throw new Error("A shift belongs to a job");
      // Such a job's hours are held and end only by a late acceptance, and no other job's do (§4.7).
      if (isFinished(job.status) !== (late !== null)) {
        throw new Error("Late hours are those of a closed or cancelled job, and no others are");
      }

      const timesheet: NewTimesheet = {
        submissionId: randomUUID(),
        heldShiftId: late?.heldShiftId ?? null,
        jobId: shift.jobId,
        workerId: shift.workerId,
        shiftId: shift.shiftId,
        offlineQueued: shift.offlineQueued,
        deviceId: shift.deviceId,
        assignmentId: shift.assignmentId,
        startedAt: shift.startedAt,
        endedAt: shift.endedAt,
        breakMinutes: shift.breakMinutes,
        workedSeconds: originalWorkedTime(shift.startedAt, shift.endedAt, shift.breakMinutes).seconds,
        notes: shift.notes,
        pmClosed: shift.pmClosed,
        pmClosedBy: shift.pmClosedBy,
        pmCloseReason: shift.pmCloseReason,
        recordedBy: shift.recordedBy,
        startReceivedAt: shift.startReceivedAt,
        endReceivedAt: shift.endReceivedAt,
        removedAt: shift.removedAt,
        rejectedSubmissionRef: null,
        capturedAt: null,
        rate: shift.rate,
        rateCurrency: shift.rateCurrency,
        rateSource: shift.rateSource,
        rateSetBy: shift.rateSetBy,
        requiresCeo: requiresCeo({ type: "timesheet" }),
        ...storedFlags({ ...shift, completedAt: job.completedAt }),
      };
      if (!(await deps.timesheets.insertTimesheet(uow, timesheet))) {
        throw new Error("A shift end's timesheet was refused by a uniqueness rule");
      }
      await record(uow, timesheet);
      if (approve !== null) await approve(timesheet.submissionId);
      return timesheet.submissionId;
    },
  };
}

const sourceOfTimesheet = (t: NewTimesheet) => ({
  sourceObjectType: "Timesheet" as const,
  sourceObjectId: t.submissionId,
  jobId: t.jobId,
  externalReference: t.jobId,
});

/** The two entries of a timesheet that waits for review (§8). Neither carries a note or a reason. */
export async function appendPendingReview(uow: UnitOfWork, t: NewTimesheet): Promise<void> {
  const source = sourceOfTimesheet(t);
  await uow.audit.append({
    ...source,
    entryType: AUDIT_CATALOGUE.timesheetPendingReview.type,
    newValue: {
      status: "pending_review",
      startedAt: t.startedAt.toISOString(),
      endedAt: t.endedAt.toISOString(),
      breakMinutes: t.breakMinutes,
      workedSeconds: t.workedSeconds,
      rate: t.rate,
      rateCurrency: t.rateCurrency,
      rateSource: t.rateSource,
      pmClosed: t.pmClosed,
      startsBeforeAssignment: t.startsBeforeAssignment,
      endsAfterRemoval: t.endsAfterRemoval,
      endsAfterCompletion: t.endsAfterCompletion,
    },
  });
  await uow.audit.append({
    ...source,
    entryType: AUDIT_CATALOGUE.submissionPendingReview.type,
    newValue: { status: "pending_review", submissionType: "timesheet", requiresCeo: t.requiresCeo },
  });
}

/** The entries and the event of a new timesheet (§7, §8). */
async function record(uow: UnitOfWork, t: NewTimesheet): Promise<void> {
  await appendPendingReview(uow, t);
  await uow.events.record({
    eventType: EVENT_CATALOGUE.timesheetSubmitted.type,
    sourceObjectType: "Timesheet",
    sourceObjectId: t.submissionId,
    jobId: t.jobId,
    payload: { submissionId: t.submissionId, jobId: t.jobId, submitterId: t.workerId, requiresCeo: t.requiresCeo },
  });
}
