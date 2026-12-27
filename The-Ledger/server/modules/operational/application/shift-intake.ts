import { NotFoundError, ForbiddenError, type UnitOfWork } from "../../../platform";
import { mayChangeJob, scopeForPublicFunction } from "../domain/access-policy";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import type { UserId } from "../domain/ids";
import type { JobId } from "../domain/job-ids";
import { overLimit, WEEK_MS } from "../domain/record-limit";
import {
  jobLockForRecord,
  planNewRecord,
  requireEverAssigned,
  requireNotOwnEntry,
  shiftLimitsFor,
  type AssignmentSpan,
  type DeviceId,
  type ShiftEnd,
  type ShiftId,
  type ShiftNotes,
  type ShiftReason,
} from "../domain/shift";
import {
  repeatOfCompleted,
  repeatOfHandEntry,
  repeatOfStart,
  type StoredRecord,
} from "../domain/shift-repeat";
import type { HeldRecord, ShiftRecord } from "../domain/shift-records";
import type { EndOfShift } from "../domain/shift-repositories";
import type { Actor, OperationalDependencies } from "./context";
import type { JobRefs } from "./job-common";
import type { LimitLog } from "./limit-log";
import { entityOfShift } from "./shift-common";
import type { FinishShift } from "./shift-end";

// A new shift record under a caller-made id, or its repeat (§4.6, UC3-29, 31, 33).

interface Hours {
  readonly shiftId: ShiftId;
  readonly jobId: JobId;
  readonly workerId: UserId;
  readonly startedAt: Date;
  readonly notes: ShiftNotes | null;
  readonly deviceId: DeviceId | null;
  readonly offlineQueued: boolean;
}

export type SentRecord =
  | (Hours & { readonly kind: "start" })
  | (Hours & { readonly kind: "completed"; readonly end: ShiftEnd })
  | (Hours & { readonly kind: "hand"; readonly end: ShiftEnd; readonly reason: ShiftReason });

export const storedShift = (shift: ShiftRecord): StoredRecord => ({
  workerId: shift.workerId,
  jobId: shift.jobId,
  recordedBy: shift.recordedBy,
  startedAt: shift.startedAt,
  end: shift.endedAt === null ? null : { endedAt: shift.endedAt, breakMinutes: shift.breakMinutes },
  notes: shift.notes,
  pmClosed: shift.pmClosed,
  pmCloseReason: shift.pmCloseReason,
});

/** A held record answers as an ended shift, whatever was decided. */
export const storedHeld = (record: HeldRecord): StoredRecord => ({
  workerId: record.workerId,
  jobId: record.jobId,
  recordedBy: record.recordedBy,
  startedAt: record.startedAt,
  end: { endedAt: record.endedAt, breakMinutes: record.breakMinutes },
  notes: record.notes,
  pmClosed: record.recordedBy !== record.workerId,
  pmCloseReason: record.entryReason,
});

export interface Intake {
  readonly deps: OperationalDependencies;
  readonly finish: FinishShift;
  readonly limitLog: LimitLog;
}

/**
 * The end of a shift of this id that is in progress, under the locks of §4.10: the caller holds the
 * job's and the worker's. `plan` is asked again of the row read after its lock.
 */
export async function endOpenShift(
  { deps, finish }: Pick<Intake, "deps" | "finish">,
  uow: UnitOfWork,
  actor: Actor,
  shiftId: ShiftId,
  plan: (stored: StoredRecord, now: Date) => "stored" | "end" | "close",
  change: EndOfShift,
  /** The shift's job, if the caller has read it. */
  lockedJob?: JobRefs,
): Promise<void> {
  if (!(await deps.shifts.lockShift(uow, shiftId))) throw new NotFoundError();
  const shift = (await deps.shifts.findShift(uow, actor.scope, shiftId))!;
  const { at } = await deps.heldShifts.readClock(uow);
  if (plan(storedShift(shift), at) === "stored") return;
  await deps.shifts.endShift(uow, actor.scope, shiftId, change);
  let job = lockedJob;
  if (change.pmClose !== null) {
    job ??= (await deps.jobs.findJob(uow, scopeForPublicFunction(uow.context.companyId), shift.jobId))!;
    await uow.audit.append({
      ...entityOfShift(job, shiftId),
      entryType: AUDIT_TYPES.shiftPmClosed,
      newValue: { endedAt: change.end.endedAt.toISOString(), breakMinutes: change.end.breakMinutes },
    });
  }
  await finish(uow, shiftId, null, job === undefined ? {} : { job });
}

/** Whether the id is known, and if it is, the end it may still owe. False for a new id. */
async function repeated(intake: Intake, uow: UnitOfWork, actor: Actor, sent: SentRecord): Promise<boolean> {
  const { deps } = intake;
  const shift = await deps.shifts.findShift(uow, actor.scope, sent.shiftId);
  const held = shift === null ? await deps.heldShifts.findHeld(uow, actor.scope, sent.shiftId) : null;
  const stored = shift !== null ? storedShift(shift) : held !== null ? storedHeld(held) : null;
  if (stored === null) {
    // Used and not the sender's to see: another person's.
    if (await deps.shifts.isShiftKeyUsed(uow, sent.shiftId)) throw new RefusedError("SHIFT_KEY_REUSED");
    return false;
  }
  if (sent.kind === "start") repeatOfStart(stored, sent);
  else if (sent.kind === "hand") repeatOfHandEntry(stored, { ...sent, recordedBy: actor.userId });
  else {
    const compared = { ...sent, notes: sent.notes?.value ?? null };
    const { at } = await deps.heldShifts.readClock(uow);
    if (repeatOfCompleted(stored, compared, at) === "end") {
      await endOpenShift(intake, uow, actor, sent.shiftId, (row, now) => repeatOfCompleted(row, compared, now), {
        end: sent.end,
        notes: sent.notes,
        deviceId: sent.deviceId,
        offlineQueued: sent.offlineQueued,
        pmClose: null,
      });
    }
  }
  return true;
}

/** For a new id, after every other check, in a statement after the locks (§4.6). */
async function requireWithinLimit(intake: Intake, uow: UnitOfWork, actor: Actor, workerId: UserId): Promise<void> {
  const kind = actor.userId === workerId ? "own" : "hand";
  const { times, now } = await intake.deps.shifts.listRecordTimes(
    uow,
    actor.scope,
    { kind, userId: actor.userId },
    WEEK_MS,
  );
  const over = overLimit(times, now, shiftLimitsFor(actor.userId, workerId));
  if (over === null) return;
  intake.limitLog(actor.userId, over.exceeded);
  throw new RefusedError("SHIFT_LIMIT", { retryAfterSeconds: over.retryAfterSeconds });
}

/** Writes the record, or nothing for a repeat; `true` when a shift or held record was made. */
export async function takeRecord(intake: Intake, uow: UnitOfWork, actor: Actor, sent: SentRecord): Promise<boolean> {
  const { deps, finish } = intake;
  const { shiftId, jobId, workerId } = sent;
  const publicScope = scopeForPublicFunction(uow.context.companyId);

  // The job's lock follows its status, read without one and again under it (§4.10).
  const unlocked = await deps.shifts.findRecordJob(uow, publicScope, jobId);
  if (unlocked === null) throw new NotFoundError();
  if (!(await deps.jobs.lockJob(uow, jobId, jobLockForRecord(unlocked.status)))) throw new NotFoundError();
  const job = (await deps.shifts.findRecordJob(uow, publicScope, jobId))!;
  if (sent.kind === "hand") {
    if (!mayChangeJob(actor.scope, job)) throw new ForbiddenError();
    requireNotOwnEntry(actor.userId, workerId);
  }
  const profiled = await deps.workers.lockWorkerProfile(uow, workerId, "no_key_update");
  // A user id named in a body that is nobody's is not found.
  if (!profiled && (await deps.users.getUserContext(uow, workerId)) === null) throw new NotFoundError();
  const spans: AssignmentSpan[] = await deps.shifts.listAssignmentSpans(uow, actor.scope, jobId, workerId);
  if (sent.kind !== "hand") requireEverAssigned(spans);

  if (await repeated(intake, uow, actor, sent)) return false;

  const end = sent.kind === "start" ? null : sent.end;
  const hasOpenShift =
    sent.kind === "start" && (await deps.shifts.findOpenShift(uow, actor.scope, workerId)) !== null;
  const { at } = await deps.heldShifts.readClock(uow);
  const plan = planNewRecord(
    sent.kind,
    { jobStatus: job.status, completedAt: job.completedAt, spans, startedAt: sent.startedAt, end, hasOpenShift },
    at,
  );
  await requireWithinLimit(intake, uow, actor, workerId);
  if (!(await deps.shifts.insertShiftKey(uow, shiftId))) {
    // The same id arrived while this unit was on its way: now it is known.
    if (!(await repeated(intake, uow, actor, sent))) throw new Error("A used shift id names no record");
    return false;
  }

  const about = entityOfShift(job, shiftId);
  const row = {
    shiftId,
    jobId,
    workerId,
    assignmentId: plan.assignmentId,
    recordedBy: actor.userId,
    startedAt: sent.startedAt,
    notes: sent.notes,
    deviceId: sent.deviceId,
    offlineQueued: sent.offlineQueued,
  };
  const hours = (endOf: ShiftEnd) => ({
    startedAt: sent.startedAt.toISOString(),
    endedAt: endOf.endedAt.toISOString(),
    breakMinutes: endOf.breakMinutes,
  });

  if (plan.stored === "held") {
    if (sent.kind === "start") throw new Error("A start is never held");
    await deps.heldShifts.insertHeld(uow, {
      ...row,
      end: sent.end,
      entryReason: sent.kind === "hand" ? sent.reason : null,
    });
    await uow.audit.append({
      ...about,
      entryType: AUDIT_TYPES.lateHoursHeld,
      newValue: { workerId, ...hours(sent.end), status: "held" },
      metadata: { recordedBy: actor.userId },
    });
    return true;
  }

  if (plan.activatesJob) {
    // The job as a whole, which the worker's own scope may no longer reach (§4.6).
    await deps.jobs.setJobStatus(uow, publicScope, jobId, { status: "active" });
    await uow.audit.append({
      ...about,
      entryType: AUDIT_TYPES.jobActivated,
      sourceObjectType: "Job",
      sourceObjectId: jobId,
      previousValue: { status: job.status },
      newValue: { status: "active" },
    });
    await uow.events.record({
      eventType: EVENT_TYPES.jobActivated,
      sourceObjectType: "Job",
      sourceObjectId: jobId,
      jobId,
      payload: { jobId, shiftId },
    });
  }
  await deps.shifts.insertShift(uow, {
    ...row,
    end,
    pmClose: sent.kind === "hand" ? { by: actor.userId, reason: sent.reason } : null,
  });

  if (sent.kind === "hand") {
    await uow.audit.append({ ...about, entryType: AUDIT_TYPES.shiftRecordedManually, newValue: hours(sent.end) });
  } else {
    await uow.audit.append({
      ...about,
      entryType: AUDIT_TYPES.shiftStarted,
      newValue: { startedAt: sent.startedAt.toISOString(), offlineQueued: sent.offlineQueued },
    });
  }
  if (sent.kind === "start") {
    await uow.events.record({
      eventType: EVENT_TYPES.shiftStarted,
      sourceObjectType: "Shift",
      sourceObjectId: shiftId,
      jobId,
      payload: { shiftId, jobId, workerId, startedAt: sent.startedAt.toISOString() },
    });
  } else {
    const { removedAt } = spans.find((span) => span.assignmentId === plan.assignmentId)!;
    await finish(uow, shiftId, null, { job, removedAt });
  }
  return true;
}
