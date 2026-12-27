import type { z } from "zod";
import { NotFoundError, type ExecutionContext } from "../../../platform";
import type { UserId } from "../domain/ids";
import { parseJobId } from "../domain/job-ids";
import { DeviceId, parseBreakMinutes, parseInstant, parseShiftId, ShiftNotes } from "../domain/shift";
import { planEnd } from "../domain/shift-repeat";
import { actorWith, command, type OperationalDependencies } from "./context";
import { fieldsOf } from "./inputs";
import { workerAnswer } from "./shift-answer";
import { endOpenShift, storedHeld, takeRecord, type Intake, type SentRecord } from "./shift-intake";
import { completedRecordBody, endShiftBody, isCompletedRecord, startShiftBody } from "./shift-inputs";
import type { WorkerShiftView } from "./shift-view";

// UC3-29 to 31: a worker's own shift commands. They are handed what ends a shift and never a rate
// (§4.4).

const WORKERS = ["worker"] as const;

/** The body of `POST /me/shifts`: with `endedAt` a completed record, else a start. */
function sentRecord(input: unknown, workerId: UserId): SentRecord {
  const hoursOf = (fields: z.output<typeof startShiftBody>) => ({
    shiftId: parseShiftId(fields.shiftId),
    jobId: parseJobId(fields.jobId),
    workerId,
    startedAt: parseInstant("startedAt", fields.startedAt),
    deviceId: fields.deviceId == null ? null : new DeviceId(fields.deviceId),
    offlineQueued: fields.offlineQueued,
  });
  if (!isCompletedRecord(input)) return { ...hoursOf(fieldsOf(startShiftBody, input)), kind: "start", notes: null };
  const sent = fieldsOf(completedRecordBody, input);
  return {
    ...hoursOf(sent),
    kind: "completed",
    notes: sent.notes == null ? null : new ShiftNotes(sent.notes),
    end: { endedAt: parseInstant("endedAt", sent.endedAt), breakMinutes: parseBreakMinutes(sent.breakMinutes ?? 0) },
  };
}

export function createWorkerShiftUseCases(intake: Intake) {
  const { deps } = intake;
  return Object.freeze({
    /** A start, or with `endedAt` a completed record. */
    async recordShift(
      context: ExecutionContext,
      input: unknown,
    ): Promise<{ readonly shift: WorkerShiftView; readonly created: boolean }> {
      const actor = actorWith(context, WORKERS);
      const sent = sentRecord(input, actor.userId);
      return command(deps, context, WORKERS, async (uow) => {
        const created = await takeRecord(intake, uow, actor, sent);
        return { shift: await workerAnswer(deps, uow, actor.scope, sent.shiftId), created };
      });
    },

    async endShift(context: ExecutionContext, id: unknown, input: unknown): Promise<WorkerShiftView> {
      const actor = actorWith(context, WORKERS);
      const shiftId = parseShiftId(id);
      const fields = fieldsOf(endShiftBody, input);
      const sent = {
        end: {
          endedAt: parseInstant("endedAt", fields.endedAt),
          breakMinutes: parseBreakMinutes(fields.breakMinutes),
        },
        notes: fields.notes == null ? null : new ShiftNotes(fields.notes),
        deviceId: fields.deviceId == null ? null : new DeviceId(fields.deviceId),
        offlineQueued: fields.offlineQueued,
      };
      return command(deps, context, WORKERS, async (uow) => {
        const compared = { end: sent.end, notes: sent.notes?.value ?? null };
        // Read without a lock for the job, among the sender's own (§4.10).
        const shift = await deps.shifts.findShift(uow, actor.scope, shiftId);
        if (shift === null) {
          const held = await deps.heldShifts.findHeld(uow, actor.scope, shiftId);
          if (held === null) throw new NotFoundError();
          planEnd(storedHeld(held), compared, (await deps.heldShifts.readClock(uow)).at);
        } else {
          if (!(await deps.jobs.lockJob(uow, shift.jobId, "share"))) throw new NotFoundError();
          if (!(await deps.workers.lockWorkerProfile(uow, actor.userId, "share"))) throw new NotFoundError();
          await endOpenShift(intake, uow, actor, shiftId, (row, now) => planEnd(row, compared, now), {
            ...sent,
            pmClose: null,
          });
        }
        return workerAnswer(deps, uow, actor.scope, shiftId);
      });
    },
  });
}

export type WorkerShiftUseCases = ReturnType<typeof createWorkerShiftUseCases>;
