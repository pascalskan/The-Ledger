import type { UnitOfWork } from "../../../platform";
import { scopeForPublicFunction } from "../domain/access-policy";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import type { UserId } from "../domain/ids";
import type { JobId } from "../domain/job-ids";
import type { RateRepository } from "../domain/rate-repository";
import { pricingMoment, type ShiftId } from "../domain/shift";
import { resolveRate, type ResolvedRate } from "../domain/special-rate";
import type { OperationalDependencies } from "./context";
import type { JobRefs } from "./job-common";
import { entityOfShift } from "./shift-common";
import type { LateAcceptance, ShiftEnded } from "./ports";

// The one path every ended shift takes (§4.2, §4.4, §4.9): the rate at the pricing moment goes into
// the port's argument and nowhere else, so what ends a shift is handed a function and never a rate.

/** The rate of a job and worker at a moment, in microseconds since 1970 (§4.6). */
export async function rateAt(
  rates: RateRepository<UnitOfWork>,
  uow: UnitOfWork,
  jobId: JobId,
  workerId: UserId,
  atMicros: bigint,
): Promise<ResolvedRate> {
  const resolved = resolveRate(
    await rates.listBaseRates(uow, [workerId]),
    await rates.listSpecialRates(uow, jobId, [workerId]),
    atMicros,
  );
  if (resolved === null) throw new Error("A worker profile has no rate");
  return resolved;
}

/**
 * For a shift whose row this unit has just written as `ended`: calls the port, then writes
 * `shift_ended_timesheet_created` and `ShiftEnded`. The caller holds the job's and worker's locks.
 */
export type FinishShift = (
  uow: UnitOfWork,
  shiftId: ShiftId,
  lateAcceptance: LateAcceptance | null,
  alreadyRead?: AlreadyRead,
) => Promise<void>;

/** What the caller has read under its locks, which is then not read again. */
export interface AlreadyRead {
  readonly job?: JobRefs;
  /** Of the shift's assignment. */
  readonly removedAt?: Date | null;
}

export function createShiftEnd(
  deps: OperationalDependencies,
  rates: RateRepository<UnitOfWork>,
  hook: ShiftEnded,
): FinishShift {
  return async (uow, shiftId, lateAcceptance, alreadyRead = {}) => {
    const scope = scopeForPublicFunction(uow.context.companyId);
    const shift = (await deps.shifts.findShift(uow, scope, shiftId))!;
    const { endedAt, endReceivedAt, endedAtMicros, endReceivedAtMicros } = shift;
    if (endedAt === null || endReceivedAt === null || endedAtMicros === null || endReceivedAtMicros === null) {
      throw new Error("Only an ended shift is finished");
    }
    const removedAt =
      alreadyRead.removedAt !== undefined
        ? alreadyRead.removedAt
        : (await deps.assignments.findAssignment(uow, scope, shift.assignmentId))!.removedAt;
    const price = await rateAt(
      rates,
      uow,
      shift.jobId,
      shift.workerId,
      pricingMoment(endedAtMicros, endReceivedAtMicros),
    );
    const timesheetId = await hook.onShiftEnded(uow, {
      shiftId: shift.shiftId,
      jobId: shift.jobId,
      assignmentId: shift.assignmentId,
      assignedAt: shift.assignedAt,
      workerId: shift.workerId,
      startedAt: shift.startedAt,
      endedAt,
      breakMinutes: shift.breakMinutes,
      notes: shift.notes,
      deviceId: shift.deviceId,
      offlineQueued: shift.offlineQueued,
      startReceivedAt: shift.startReceivedAt,
      endReceivedAt,
      pmClosed: shift.pmClosed,
      pmClosedBy: shift.pmClosedBy,
      pmCloseReason: shift.pmCloseReason,
      recordedBy: shift.recordedBy,
      removedAt,
      rate: price.rate.value,
      rateCurrency: price.currency,
      rateSource: price.source,
      rateSetBy: price.setBy,
      lateAcceptance,
    });
    // Hours are never accepted without their pay: the unit rolls back.
    if (lateAcceptance !== null && timesheetId === null) {
      throw new Error("A late acceptance has a timesheet");
    }

    const job = alreadyRead.job ?? (await deps.jobs.findJob(uow, scope, shift.jobId))!;
    await uow.audit.append({
      ...entityOfShift(job, shiftId),
      entryType: AUDIT_TYPES.shiftEndedTimesheetCreated,
      newValue: { endedAt: endedAt.toISOString(), breakMinutes: shift.breakMinutes, pmClosed: shift.pmClosed },
      ...(timesheetId === null
        ? { metadata: { timesheet: "not_created_before_phase_4" } }
        : { destinationObjectType: "Timesheet", destinationObjectId: timesheetId }),
      ...(lateAcceptance === null ? {} : { metadata: { recordedBy: shift.recordedBy } }),
    });
    await uow.events.record({
      eventType: EVENT_TYPES.shiftEnded,
      sourceObjectType: "Shift",
      sourceObjectId: shiftId,
      jobId: shift.jobId,
      payload: {
        shiftId,
        jobId: shift.jobId,
        workerId: shift.workerId,
        startedAt: shift.startedAt.toISOString(),
        endedAt: endedAt.toISOString(),
        pmClosed: shift.pmClosed,
      },
    });
  };
}
