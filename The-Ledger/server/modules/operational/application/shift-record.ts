import type { UnitOfWork } from "../../../platform";
import { scopeForPublicFunction } from "../domain/access-policy";
import { isUuid } from "../domain/ids";
import type { RateRepository } from "../domain/rate-repository";
import { parseShiftId, pricingMoment } from "../domain/shift";
import type { RateSource } from "../domain/special-rate";
import type { OperationalDependencies } from "./context";
import type { ShiftEndedInput } from "./ports";
import { rateAt } from "./shift-end";

// `getShiftRecord` (§4.9): the port's fields with no amount. The rate's source and setter are those
// at the pricing moment; an open shift has none yet.

export type ShiftRecordAnswer = Omit<
  ShiftEndedInput,
  "rate" | "rateCurrency" | "endedAt" | "endReceivedAt" | "rateSource" | "rateSetBy" | "lateAcceptance"
> & {
  readonly endedAt: Date | null;
  readonly endReceivedAt: Date | null;
  readonly rateSource: RateSource | null;
  readonly rateSetBy: string | null;
  readonly lateAcceptance: { readonly heldShiftId: string; readonly acceptedBy: string; readonly acceptedAt: Date } | null;
};

export function createShiftRecordReader(
  deps: Pick<OperationalDependencies, "shifts" | "heldShifts" | "assignments">,
  rates: RateRepository<UnitOfWork>) {
  /** Null for an unknown id or another company's. */
  return async (uow: UnitOfWork, id: string): Promise<ShiftRecordAnswer | null> => {
    if (!isUuid(id)) return null;
    const scope = scopeForPublicFunction(uow.context.companyId);
    const shiftId = parseShiftId(id);
    const shift = await deps.shifts.findShift(uow, scope, shiftId);
    if (shift === null) return null;
    const assignment = (await deps.assignments.findAssignment(uow, scope, shift.assignmentId))!;
    const held = await deps.heldShifts.findHeld(uow, scope, shiftId);
    const price =
      shift.endedAtMicros === null || shift.endReceivedAtMicros === null
        ? null
        : await rateAt(
            rates,
            uow,
            shift.jobId,
            shift.workerId,
            pricingMoment(shift.endedAtMicros, shift.endReceivedAtMicros),
          );
    return {
      shiftId: shift.shiftId,
      jobId: shift.jobId,
      assignmentId: shift.assignmentId,
      assignedAt: shift.assignedAt,
      workerId: shift.workerId,
      startedAt: shift.startedAt,
      endedAt: shift.endedAt,
      breakMinutes: shift.breakMinutes,
      notes: shift.notes,
      deviceId: shift.deviceId,
      offlineQueued: shift.offlineQueued,
      startReceivedAt: shift.startReceivedAt,
      endReceivedAt: shift.endReceivedAt,
      pmClosed: shift.pmClosed,
      pmClosedBy: shift.pmClosedBy,
      pmCloseReason: shift.pmCloseReason,
      recordedBy: shift.recordedBy,
      removedAt: assignment.removedAt,
      rateSource: price?.source ?? null,
      rateSetBy: price?.setBy ?? null,
      lateAcceptance:
        held === null || held.status !== "accepted"
          ? null
          : { heldShiftId: shiftId, acceptedBy: held.decidedBy!, acceptedAt: held.decidedAt! },
    };
  };
}
