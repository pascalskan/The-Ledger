import type { ExecutionContext, UnitOfWork } from "../../../platform";
import { EVENT_CATALOGUE } from "../domain/catalogue";
import { assertBreakWithin, assertWithinCeiling } from "../domain/correction";
import { RefusedError } from "../domain/errors";
import { intakeJobState } from "../domain/intake";
import { requiresCeo } from "../domain/requires-ceo";
import type { NewTimesheet, PricingRepository, StoredHeader, TimesheetRepository } from "../domain/repositories";
import { originalWorkedTime } from "../domain/shift-timesheet";
import { actorWith, ANYONE, command, type Actor, type ReviewDependencies } from "./context";
import { appendResubmitted } from "./correction-entries";
import { keyReused, overLimit, type IntakeResult } from "./intake-common";
import { parseTimesheet } from "./intake-inputs";
import { readMySubmission, type MySubmissionView } from "./my-items";
import { appendPendingReview } from "./shift-timesheet";

// UC4-02: a worker's own hours sent again, after a rejection or a withdrawal. The shift's facts and
// the whole price are copied from the shift's latest submission; only the worked time, the break and
// the notes are the sender's. The price is read and written here and answered nowhere (§4.4).

export interface TimesheetCorrectionDependencies extends ReviewDependencies {
  readonly timesheets: TimesheetRepository<UnitOfWork>;
  /** The read alone: a worker's correction has no way to write a price. */
  readonly pricing: Pick<PricingRepository<UnitOfWork>, "findPrice">;
}

type Input = ReturnType<typeof parseTimesheet>;

export async function submitTimesheet(
  deps: TimesheetCorrectionDependencies,
  context: ExecutionContext,
  body: unknown,
): Promise<IntakeResult<MySubmissionView>> {
  const actor = actorWith(context, ANYONE);
  const input = parseTimesheet(body);
  const { submissionId, shiftId } = input;
  return command(deps, context, ANYONE, async (uow): Promise<IntakeResult<MySubmissionView>> => {
    // Read for the job to lock. A shift never changes its owner or its job, and one that has a
    // timesheet has ended.
    const shift = await deps.jobs.getShiftRecord(uow, shiftId);
    if (shift === null || shift.workerId !== actor.userId) throw new RefusedError("SHIFT_NOT_FOUND");
    const { jobId } = shift;
    const status = await deps.jobs.lockJobForSubmission(uow, jobId);
    if (status === null) throw new RefusedError("SHIFT_NOT_FOUND");
    const stored = async (created: boolean): Promise<IntakeResult<MySubmissionView>> => ({
      kind: "stored",
      created,
      view: await readMySubmission(deps, uow, actor.userId, submissionId),
    });
    const known = await deps.intake.findHeader(uow, submissionId);
    if (known !== null) {
      await assertSame(deps, uow, actor, known, input);
      return stored(false);
    }

    intakeJobState("report", status);
    const found = await deps.intake.lineageOfShift(uow, shiftId, "timesheet");
    if (found.latest === null || shift.endedAt === null) throw new RefusedError("CORRECTION_NOT_ALLOWED");
    // The predecessor's lock (§4.12), and the shift's rows read again under it.
    await deps.reviews.lockHeader(uow, found.latest.submissionId);
    const { live, latest, latestRejected } = await deps.intake.lineageOfShift(uow, shiftId, "timesheet");
    if (latest === null) throw new Error("A submission was removed");
    if (live) throw new RefusedError("TIMESHEET_EXISTS");
    if (input.rejectedSubmissionRef !== latestRejected) {
      throw new RefusedError("CORRECTION_REQUIRED", { rejectedSubmissionId: latestRejected });
    }
    assertWithinCeiling(
      input.workedSeconds,
      originalWorkedTime(shift.startedAt, shift.endedAt, shift.breakMinutes).seconds,
    );
    assertBreakWithin(input.breakMinutes, shift.startedAt, shift.endedAt);
    const details = await overLimit(deps, uow, actor.userId, jobId, []);
    if (details !== null) return { kind: "limited", details };

    const facts = await deps.timesheets.findShiftFacts(uow, latest.submissionId);
    const price = await deps.pricing.findPrice(uow, latest.submissionId);
    if (facts === null || price === null) throw new Error("A timesheet has its facts and its price");
    const timesheet: NewTimesheet = {
      ...facts,
      heldShiftId: null,
      submissionId,
      jobId,
      workerId: actor.userId,
      shiftId,
      rejectedSubmissionRef: input.rejectedSubmissionRef,
      capturedAt: input.capturedAt,
      offlineQueued: input.offlineQueued,
      deviceId: input.deviceId,
      breakMinutes: input.breakMinutes,
      workedSeconds: input.workedSeconds,
      notes: input.notes,
      rate: price.rate,
      rateCurrency: price.rateCurrency,
      rateSource: price.rateSource,
      rateSetBy: price.rateSetBy,
      requiresCeo: requiresCeo({ type: "timesheet" }),
    };
    if (!(await deps.timesheets.insertTimesheet(uow, timesheet))) {
      // The id, or the shift's one live timesheet (§4.5 step 8).
      const row = await deps.intake.findHeader(uow, submissionId);
      if (row === null) throw new RefusedError("TIMESHEET_EXISTS");
      await assertSame(deps, uow, actor, row, input);
      return stored(false);
    }
    await record(uow, timesheet);
    return stored(true);
  });
}

/** A repeat: the same sender and the same content, or 409 (§4.5). */
async function assertSame(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  actor: Actor,
  row: StoredHeader,
  input: Input,
): Promise<void> {
  if (row.submitterId !== actor.userId || row.type !== "timesheet") throw keyReused();
  const content = (await deps.reviewFacts.findTimesheet(uow, row.submissionId))!;
  const same =
    row.shiftId === input.shiftId &&
    row.rejectedSubmissionRef === input.rejectedSubmissionRef &&
    content.workedSeconds === input.workedSeconds &&
    content.breakMinutes === input.breakMinutes &&
    content.notes === input.notes;
  if (!same) throw keyReused();
}

/** The entries and the event (§7, §8). A replacement of a withdrawn row with no reference is a new one. */
async function record(uow: UnitOfWork, t: NewTimesheet): Promise<void> {
  const ref = t.rejectedSubmissionRef;
  const source = {
    sourceObjectType: "Timesheet" as const,
    sourceObjectId: t.submissionId,
    jobId: t.jobId,
    externalReference: t.jobId,
  };
  if (ref !== null) await appendResubmitted(uow, source, "timesheet", ref);
  await appendPendingReview(uow, t);
  const payload = { submissionId: t.submissionId, jobId: t.jobId, submitterId: t.workerId, requiresCeo: t.requiresCeo };
  await uow.events.record({
    eventType: EVENT_CATALOGUE[ref === null ? "timesheetSubmitted" : "timesheetResubmitted"].type,
    sourceObjectType: "Timesheet",
    sourceObjectId: t.submissionId,
    jobId: t.jobId,
    payload: ref === null ? payload : { ...payload, rejectedSubmissionRef: ref },
  });
}
