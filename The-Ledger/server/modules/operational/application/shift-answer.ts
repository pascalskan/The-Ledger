import type { UnitOfWork } from "../../../platform";
import type { Scope } from "../domain/access-policy";
import type { ShiftId } from "../domain/shift";
import type { OperationalDependencies } from "./context";
import { heldViews, shiftViews, workerShiftView, type HeldRecordView, type ShiftView, type WorkerShiftView } from "./shift-view";

// The record of a command's answer, by its id: the shift, or the held record while it is none
// (§4.6: once accepted it is the shift).

export async function managerAnswer(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  scope: Scope,
  shiftId: ShiftId,
): Promise<ShiftView | HeldRecordView> {
  const shift = await deps.shifts.findShift(uow, scope, shiftId);
  if (shift !== null) return (await shiftViews(deps.users, uow, [shift]))[0]!;
  const held = (await deps.heldShifts.findHeld(uow, scope, shiftId))!;
  return (await heldViews(deps.users, uow, [held]))[0]!;
}

export async function workerAnswer(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  scope: Scope,
  shiftId: ShiftId,
): Promise<WorkerShiftView> {
  const shift = await deps.shifts.findShift(uow, scope, shiftId);
  // A replayed record that was accepted is a shift now and keeps its mark.
  const held = await deps.heldShifts.findHeld(uow, scope, shiftId);
  if (shift === null) {
    const record = held!;
    return workerShiftView({
      ...record,
      status: "ended",
      pmClosed: record.recordedBy !== record.workerId,
      startReceivedAt: record.receivedAt,
      held: record,
    });
  }
  return workerShiftView({ ...shift, held });
}
