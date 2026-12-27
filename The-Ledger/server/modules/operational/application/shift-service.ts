import {
  buildPage,
  decodeCursor,
  NotFoundError,
  parsePageQuery,
  type ExecutionContext,
  type Page,
} from "../../../platform";
import { parseUserId } from "../domain/ids";
import { parseJobId } from "../domain/job-ids";
import { parseBreakMinutes, parseInstant, parseShiftId, ShiftNotes, ShiftReason } from "../domain/shift";
import { planPmClose } from "../domain/shift-repeat";
import { actorWith, command, MANAGERS, type OperationalDependencies } from "./context";
import { fieldsOf } from "./inputs";
import { lockedJob, readJob } from "./job-common";
import { managerAnswer } from "./shift-answer";
import { shiftCursor } from "./shift-cursor";
import { closeShiftBody, handEntryBody, shiftListQuery } from "./shift-inputs";
import { endOpenShift, takeRecord, type Intake, type SentRecord } from "./shift-intake";
import { shiftViews, type HeldRecordView, type ShiftView } from "./shift-view";

// UC3-32, 33 and Q3-12: the shifts of a job, for those who run it.

export async function listJobShifts(
  deps: OperationalDependencies,
  context: ExecutionContext,
  id: unknown,
  query: Readonly<Record<string, unknown>>,
): Promise<Page<ShiftView>> {
  const actor = actorWith(context, MANAGERS);
  const jobId = parseJobId(id);
  const { status } = fieldsOf(shiftListQuery, query);
  const { limit, cursor } = parsePageQuery(query);
  const after = cursor === undefined ? null : decodeCursor(cursor, shiftCursor);
  return deps.run(context, async (uow) => {
    await readJob(deps, uow, actor.scope, jobId);
    const rows = await deps.shifts.listJobShifts(uow, actor.scope, jobId, { status }, after, limit + 1);
    const page = buildPage(rows, limit, ({ position, shiftId }) => ({ startedAt: position, shiftId }));
    return { data: await shiftViews(deps.users, uow, page.data), pagination: page.pagination };
  });
}

export function createShiftUseCases(intake: Intake) {
  const { deps } = intake;
  return Object.freeze({
    async enterShift(
      context: ExecutionContext,
      id: unknown,
      input: unknown,
    ): Promise<{ readonly record: ShiftView | HeldRecordView; readonly created: boolean }> {
      const actor = actorWith(context, MANAGERS);
      const jobId = parseJobId(id);
      const fields = fieldsOf(handEntryBody, input);
      const sent: SentRecord = {
        kind: "hand",
        shiftId: parseShiftId(fields.shiftId),
        jobId,
        workerId: parseUserId("workerId", fields.workerId),
        startedAt: parseInstant("startedAt", fields.startedAt),
        end: {
          endedAt: parseInstant("endedAt", fields.endedAt),
          breakMinutes: parseBreakMinutes(fields.breakMinutes),
        },
        notes: fields.notes == null ? null : new ShiftNotes(fields.notes),
        deviceId: null,
        offlineQueued: false,
        reason: new ShiftReason(fields.reason),
      };
      return command(deps, context, MANAGERS, async (uow) => {
        const created = await takeRecord(intake, uow, actor, sent);
        return { record: await managerAnswer(deps, uow, actor.scope, sent.shiftId), created };
      });
    },

    async closeShift(context: ExecutionContext, id: unknown, child: unknown, input: unknown): Promise<ShiftView> {
      const actor = actorWith(context, MANAGERS);
      const jobId = parseJobId(id);
      const shiftId = parseShiftId(child);
      const fields = fieldsOf(closeShiftBody, input);
      const end = {
        endedAt: parseInstant("endedAt", fields.endedAt),
        breakMinutes: parseBreakMinutes(fields.breakMinutes),
      };
      const reason = new ShiftReason(fields.reason);
      return command(deps, context, MANAGERS, async (uow) => {
        const job = await lockedJob(deps, uow, actor, jobId, "share");
        // Read without a lock for the worker, whose profile is locked before the shift (§4.10).
        const shift = await deps.shifts.findShift(uow, actor.scope, shiftId);
        if (shift === null || shift.jobId !== jobId) throw new NotFoundError();
        if (!(await deps.workers.lockWorkerProfile(uow, shift.workerId, "share"))) throw new NotFoundError();
        await endOpenShift(
          intake,
          uow,
          actor,
          shiftId,
          (row, now) => planPmClose(actor.userId, row, { end, reason: reason.value }, now),
          { end, notes: null, deviceId: null, offlineQueued: false, pmClose: { by: actor.userId, reason } },
          job,
        );
        return (await shiftViews(deps.users, uow, [(await deps.shifts.findShift(uow, actor.scope, shiftId))!]))[0]!;
      });
    },
  });
}

export type ShiftUseCases = ReturnType<typeof createShiftUseCases>;
