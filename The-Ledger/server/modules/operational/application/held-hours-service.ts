import {
  buildPage,
  decodeCursor,
  NotFoundError,
  parsePageQuery,
  type ExecutionContext,
  type Page,
  type UnitOfWork,
} from "../../../platform";
import { scopeForPublicFunction } from "../domain/access-policy";
import { AUDIT_TYPES } from "../domain/catalogue";
import { acceptedClose, planHeldDecision, type HeldDecision } from "../domain/held-hours";
import { parseJobId } from "../domain/job-ids";
import { parseShiftId, ShiftReason, type ShiftId } from "../domain/shift";
import type { HeldDetailRecord } from "../domain/shift-records";
import { actorWith, CEO_ONLY, command, MANAGERS, type Actor, type OperationalDependencies } from "./context";
import type { HeldDetail, HeldRecordDetailView } from "./held-hours-view";
import { fieldsOf, parseSentIds } from "./inputs";
import { heldCursor } from "./shift-cursor";
import { entityOfShift } from "./shift-common";
import type { FinishShift } from "./shift-end";
import { acceptHeldBody, declineHeldBody, heldListQuery } from "./shift-inputs";
import { heldViews, type HeldRecordView } from "./shift-view";

// UC3-44, 45 and Q3-23, 24 (§4.14). Every PM reads held hours, without a rate or a decision's reason;
// only the CEO decides them.

export function createHeldHoursUseCases(deps: OperationalDependencies, detail: HeldDetail, finish: FinishShift) {
  async function heldRow(uow: UnitOfWork, actor: Actor, shiftId: ShiftId): Promise<HeldDetailRecord> {
    const record = await deps.heldShifts.findHeld(uow, actor.scope, shiftId);
    if (record === null) throw new NotFoundError();
    return record;
  }

  /** The order of §4.14 under the locks of §4.10: what the decision is to change, or nothing. */
  async function lockedDecision(
    uow: UnitOfWork,
    actor: Actor,
    shiftId: ShiftId,
    decision: HeldDecision,
  ): Promise<{ readonly record: HeldDetailRecord; readonly changed: boolean }> {
    // Read without a lock for the job and worker, which never change.
    const { jobId, workerId } = await heldRow(uow, actor, shiftId);
    if (decision === "accepted" && !(await deps.jobs.lockJob(uow, jobId, "share"))) throw new NotFoundError();
    if (!(await deps.workers.lockWorkerProfile(uow, workerId, "no_key_update"))) throw new NotFoundError();
    if (!(await deps.heldShifts.lockHeld(uow, shiftId))) throw new NotFoundError();
    const record = await heldRow(uow, actor, shiftId);
    return { record, ...planHeldDecision(actor.role, actor.userId, decision, record) };
  }

  const entryValues = (record: HeldDetailRecord, status: string) => ({
    workerId: record.workerId,
    startedAt: record.startedAt.toISOString(),
    endedAt: record.endedAt.toISOString(),
    breakMinutes: record.breakMinutes,
    status,
  });

  async function decisionEntry(uow: UnitOfWork, record: HeldDetailRecord, entryType: string, status: string) {
    const job = (await deps.jobs.findJob(uow, scopeForPublicFunction(uow.context.companyId), record.jobId))!;
    const about = entityOfShift(job, record.shiftId);
    await uow.audit.append({
      ...about,
      entryType,
      previousValue: { status: "held" },
      newValue: entryValues(record, status),
      metadata: { recordedBy: record.recordedBy },
    });
    return { job, about };
  }

  return Object.freeze({
    async listHeldHours(
      context: ExecutionContext,
      query: Readonly<Record<string, unknown>>,
    ): Promise<Page<HeldRecordView>> {
      const actor = actorWith(context, MANAGERS);
      const fields = fieldsOf(heldListQuery, query);
      const jobId = fields.jobId === undefined ? undefined : parseJobId(fields.jobId);
      const { limit, cursor } = parsePageQuery(query);
      const after = cursor === undefined ? null : decodeCursor(cursor, heldCursor);
      return deps.run(context, async (uow) => {
        const filter = { status: fields.status, jobId };
        const rows = await deps.heldShifts.listHeld(uow, actor.scope, filter, after, limit + 1);
        const page = buildPage(rows, limit, ({ position, shiftId }) => ({ receivedAt: position, shiftId }));
        return { data: await heldViews(deps.users, uow, page.data), pagination: page.pagination };
      });
    },

    /** The CEO's answer carries the rate, value and reason; a PM's none of them. */
    async getHeldHours(context: ExecutionContext, id: unknown): Promise<HeldRecordView | HeldRecordDetailView> {
      const actor = actorWith(context, MANAGERS);
      const shiftId = parseShiftId(id);
      return deps.run(context, async (uow) => {
        const record = await heldRow(uow, actor, shiftId);
        if (actor.role === "ceo") return detail(uow, actor.scope, record);
        return (await heldViews(deps.users, uow, [record]))[0]!;
      });
    },

    async acceptHeldHours(context: ExecutionContext, id: unknown, input: unknown): Promise<HeldRecordDetailView> {
      const actor = actorWith(context, CEO_ONLY);
      const shiftId = parseShiftId(id);
      const fields = fieldsOf(acceptHeldBody, input);
      const reason = new ShiftReason(fields.reason);
      const confirmedOverlaps = parseSentIds("confirmedOverlaps", fields.confirmedOverlaps ?? []);
      return command(deps, context, CEO_ONLY, async (uow) => {
        const { record, changed } = await lockedDecision(uow, actor, shiftId, "accepted");
        if (!changed) return detail(uow, actor.scope, record);
        // One moment, for `acceptedAt` and `decided_at`.
        const moment = await deps.heldShifts.readClock(uow);
        await deps.heldShifts.insertAcceptedShift(uow, actor.scope, shiftId, acceptedClose(record));
        const { job, about } = await decisionEntry(uow, record, AUDIT_TYPES.lateHoursAccepted, "accepted");
        // Every entry of an acceptance says who typed the hours.
        const typed = { ...about, metadata: { recordedBy: record.recordedBy } };
        if (record.recordedBy === record.workerId) {
          await uow.audit.append({
            ...typed,
            entryType: AUDIT_TYPES.shiftStarted,
            newValue: { startedAt: record.startedAt.toISOString(), offlineQueued: record.offlineQueued },
          });
        } else {
          const { workerId: _worker, status: _status, ...hours } = entryValues(record, "accepted");
          await uow.audit.append({ ...typed, entryType: AUDIT_TYPES.shiftRecordedManually, newValue: hours });
        }
        // A refusal of the port's rolls all of this back: hours are never accepted without their pay.
        const acceptance = {
          heldShiftId: shiftId,
          acceptedBy: actor.userId,
          acceptedAt: moment.at,
          confirmedOverlaps,
        };
        await finish(uow, shiftId, acceptance, { job });
        await deps.heldShifts.decideHeld(uow, actor.scope, shiftId, {
          status: "accepted",
          decidedBy: actor.userId,
          reason,
          decidedAt: moment.text,
        });
        // The record as this unit has just left it, under its lock.
        const decided: HeldDetailRecord = {
          ...record,
          status: "accepted",
          decidedBy: actor.userId,
          decidedAt: moment.at,
          decisionReason: reason.value,
        };
        return detail(uow, actor.scope, decided, job);
      });
    },

    async declineHeldHours(context: ExecutionContext, id: unknown, input: unknown): Promise<HeldRecordDetailView> {
      const actor = actorWith(context, CEO_ONLY);
      const shiftId = parseShiftId(id);
      const reason = new ShiftReason(fieldsOf(declineHeldBody, input).reason);
      return command(deps, context, CEO_ONLY, async (uow) => {
        const { record, changed } = await lockedDecision(uow, actor, shiftId, "declined");
        if (!changed) return detail(uow, actor.scope, record);
        await deps.heldShifts.decideHeld(uow, actor.scope, shiftId, {
          status: "declined",
          decidedBy: actor.userId,
          reason,
        });
        await decisionEntry(uow, record, AUDIT_TYPES.lateHoursDeclined, "declined");
        return detail(uow, actor.scope, await heldRow(uow, actor, shiftId));
      });
    },
  });
}

export type HeldHoursUseCases = ReturnType<typeof createHeldHoursUseCases>;
