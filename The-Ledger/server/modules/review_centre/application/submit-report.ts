import type { ExecutionContext, UnitOfWork } from "../../../platform";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import { intakeJobState, reportFingerprint } from "../domain/intake";
import { requiresCeo } from "../domain/requires-ceo";
import type { NewReport, StockLine, StoredHeader } from "../domain/repositories";
import { actorWith, ANYONE, command, type Actor, type ReviewDependencies } from "./context";
import { appendResubmitted } from "./correction-entries";
import { assertMayBeEntered, mayReenter } from "./re-entry";
import { carriedFiles, keyReused, overLimit, type IntakeResult } from "./intake-common";
import { parseReport } from "./intake-inputs";
import { readMySubmission, type MySubmissionView } from "./my-items";

// UC4-03: the report of a shift of the sender, or a manager's entry again of a departed worker's
// rejected one (§4.16), in the order of §5.1. It needs no assignment and no grace period: the ended
// shift is the proof.

type Input = ReturnType<typeof parseReport>;

export async function submitReport(
  deps: ReviewDependencies,
  context: ExecutionContext,
  body: unknown,
): Promise<IntakeResult<MySubmissionView>> {
  const actor = actorWith(context, ANYONE);
  const input = parseReport(body);
  const { submissionId, shiftId } = input;
  return command(deps, context, ANYONE, async (uow): Promise<IntakeResult<MySubmissionView>> => {
    const ref = input.rejectedSubmissionRef;
    // The sender's own shift, or that of a report a manager may be entering again (§4.16).
    const own = async () => {
      const shift = await deps.jobs.getShiftRecord(uow, shiftId);
      if (shift === null || (shift.workerId !== actor.userId && !(await reenters(deps, uow, actor, ref, shiftId)))) {
        throw new RefusedError("SHIFT_NOT_FOUND");
      }
      return shift;
    };
    // Read for the job to lock. An ended shift stays ended on its job, so that read stands; one still
    // open may have ended since, and is read again under the lock.
    const first = await own();
    const { jobId } = first;
    const status = await deps.jobs.lockJobForSubmission(uow, jobId);
    if (status === null) throw new RefusedError("SHIFT_NOT_FOUND");
    const workOf = first.workerId === actor.userId ? null : first.workerId;
    if (workOf !== null && !(await mayReenter(deps, uow, actor, [jobId]))) throw new RefusedError("SHIFT_NOT_FOUND");
    const shift = first.endedAt !== null ? first : await own();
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

    if (workOf !== null) await assertMayBeEntered(deps, uow, (await deps.reviews.lockHeader(uow, ref!))!);
    intakeJobState("report", status);
    if (shift.endedAt === null) throw new RefusedError("SHIFT_NOT_ENDED");
    let reports = await deps.intake.lineageOfShift(uow, shiftId, "report");
    if (ref !== null && ref === reports.latestRejected) {
      // The predecessor's lock (§4.12), and the shift's rows read again under it.
      await deps.reviews.lockHeader(uow, ref);
      reports = await deps.intake.lineageOfShift(uow, shiftId, "report");
    }
    if (reports.live) throw new RefusedError("REPORT_EXISTS");
    if (input.rejectedSubmissionRef !== reports.latestRejected) {
      throw new RefusedError("CORRECTION_REQUIRED", { rejectedSubmissionId: reports.latestRejected });
    }
    const stockLines = await knownLines(deps, uow, input);
    const files = await carriedFiles(deps, uow, actor.userId, ref, input.files);
    const details = await overLimit(deps, uow, actor.userId, jobId, input.files);
    if (details !== null) return { kind: "limited", details };

    const report: NewReport = {
      submissionId,
      jobId,
      shiftId,
      submitterId: actor.userId,
      requiresCeo: requiresCeo({ type: "report" }),
      rejectedSubmissionRef: input.rejectedSubmissionRef,
      capturedAt: input.capturedAt,
      offlineQueued: input.offlineQueued,
      deviceId: input.deviceId,
      arrivedLate: false,
      workOf,
      isDirect: false,
      workSummary: input.workSummary,
      stockLines,
      equipmentLines: input.equipmentLines,
      observations: input.observations,
      files,
    };
    const inserted = await deps.reports.insertReport(uow, report);
    if (inserted === "file_id_taken") throw new RefusedError("FILE_ID_IN_USE");
    if (inserted === "id_taken") {
      // The id, or the shift's one live report (§4.5 step 8).
      const row = await deps.intake.findHeader(uow, submissionId);
      if (row === null) throw new RefusedError("REPORT_EXISTS");
      await assertSame(deps, uow, actor, row, input);
      return stored(false);
    }
    await record(uow, report);
    return stored(true);
  });
}

/**
 * Whether the reference makes this a manager's entry of another's shift: a report of that shift, sent
 * by a CEO or PM. Who the PM must be is asked under the job's lock.
 */
async function reenters(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  actor: Actor,
  ref: string | null,
  shiftId: string,
): Promise<boolean> {
  if (actor.role === "worker" || ref === null) return false;
  const row = await deps.reviews.findHeader(uow, ref);
  return row?.type === "report" && row.shiftId === shiftId;
}

/**
 * Every line's item or asset is known to the catalogue, in use or not (§4.6, C4-30). Answers the stock
 * lines with the catalogue's unit: the sender states none.
 */
async function knownLines(deps: ReviewDependencies, uow: UnitOfWork, input: Input): Promise<readonly StockLine[]> {
  const itemIds = [...new Set(input.stockLines.map((line) => line.stockItemId))];
  const assetIds = [...new Set(input.equipmentLines.map((line) => line.assetId))];
  const items = itemIds.length === 0 ? [] : await deps.usageCatalogue.resolveStock(uow, itemIds);
  const assets = assetIds.length === 0 ? [] : await deps.usageCatalogue.resolveAssets(uow, assetIds);
  const units = new Map(items.map((item) => [item.id.toLowerCase(), item.unit]));
  const knownAssets = new Set(assets.map((asset) => asset.id.toLowerCase()));
  if (!itemIds.every((id) => units.has(id)) || !assetIds.every((id) => knownAssets.has(id))) {
    throw new RefusedError("USAGE_NOT_AVAILABLE");
  }
  return input.stockLines.map((line) => ({ ...line, unit: units.get(line.stockItemId)! }));
}

async function assertSame(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  actor: Actor,
  row: StoredHeader,
  input: Input,
): Promise<void> {
  if (row.submitterId !== actor.userId || row.type !== "report") throw keyReused();
  const content = (await deps.reports.findReport(uow, row.submissionId))!;
  const files = await deps.files.listForSubmission(uow, row.submissionId);
  const { jobId, shiftId, rejectedSubmissionRef } = row;
  // The job is the shift's, so it is not the sender's to state.
  const sent = { ...input, jobId };
  if (reportFingerprint({ ...content, jobId, shiftId, rejectedSubmissionRef, files }) !== reportFingerprint(sent)) {
    throw keyReused();
  }
}

/** The entries and the event of a new report (§7, §8). No summary, note or file reaches either. */
async function record(uow: UnitOfWork, r: NewReport): Promise<void> {
  const source = {
    sourceObjectType: "Report",
    sourceObjectId: r.submissionId,
    jobId: r.jobId,
    externalReference: r.jobId,
  };
  const submitted = {
    shiftId: r.shiftId,
    stockLines: r.stockLines.length,
    equipmentLines: r.equipmentLines.length,
    observations: r.observations.length,
  };
  const ref = r.rejectedSubmissionRef;
  if (ref === null) {
    await uow.audit.append({ ...source, entryType: AUDIT_CATALOGUE.reportSubmitted.type, newValue: submitted });
  } else {
    const entry: Record<string, string> = r.workOf === null ? {} : { workOf: r.workOf };
    await appendResubmitted(uow, { ...source, sourceObjectType: "Report" }, "report", ref, { ...submitted, ...entry });
  }
  await uow.audit.append({
    ...source,
    entryType: AUDIT_CATALOGUE.reportPendingReview.type,
    newValue: { status: "pending_review" },
  });
  await uow.audit.append({
    ...source,
    entryType: AUDIT_CATALOGUE.submissionPendingReview.type,
    newValue: { status: "pending_review", submissionType: "report", requiresCeo: r.requiresCeo },
  });
  const payload = {
    submissionId: r.submissionId,
    jobId: r.jobId,
    submitterId: r.submitterId,
    requiresCeo: r.requiresCeo,
  };
  await uow.events.record({
    eventType: EVENT_CATALOGUE[ref === null ? "reportSubmitted" : "reportResubmitted"].type,
    sourceObjectType: "Report",
    sourceObjectId: r.submissionId,
    jobId: r.jobId,
    payload: ref === null ? payload : { ...payload, rejectedSubmissionRef: ref, workOf: r.workOf },
  });
}
