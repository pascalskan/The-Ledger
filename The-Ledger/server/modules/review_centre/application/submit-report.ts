import type { ExecutionContext, UnitOfWork } from "../../../platform";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import { fillCarried } from "../domain/files";
import { intakeJobState, reportFingerprint } from "../domain/intake";
import { requiresCeo } from "../domain/requires-ceo";
import type { NewFile, NewReport, StockLine, StoredHeader } from "../domain/repositories";
import { actorWith, ANYONE, command, type Actor, type ReviewDependencies } from "./context";
import { appendResubmitted } from "./correction-entries";
import { keyReused, overLimit, type IntakeResult } from "./intake-common";
import { parseReport } from "./intake-inputs";
import { readMySubmission, type MySubmissionView } from "./my-items";

// UC4-03: the report of a shift of the sender, in the order of §5.1. It needs no assignment and no
// grace period: the ended shift is the proof.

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
    const own = async () => {
      const shift = await deps.jobs.getShiftRecord(uow, shiftId);
      if (shift === null || shift.workerId !== actor.userId) throw new RefusedError("SHIFT_NOT_FOUND");
      return shift;
    };
    // Read for the job to lock. An ended shift stays ended on its job, so that read stands; one still
    // open may have ended since, and is read again under the lock.
    const first = await own();
    const { jobId } = first;
    const status = await deps.jobs.lockJobForSubmission(uow, jobId);
    if (status === null) throw new RefusedError("SHIFT_NOT_FOUND");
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

    intakeJobState("report", status);
    if (shift.endedAt === null) throw new RefusedError("SHIFT_NOT_ENDED");
    let reports = await deps.intake.lineageOfShift(uow, shiftId, "report");
    const ref = input.rejectedSubmissionRef;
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
    const files = await carriedFiles(deps, uow, ref, input.files);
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
      workOf: null,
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

/** The files to store: a carried one is filled from the row being corrected, else 404. */
async function carriedFiles(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  ref: string | null,
  declared: readonly NewFile[],
): Promise<readonly NewFile[]> {
  const carries = declared.some((file) => file.copiedFromFileId !== null);
  const sources = carries && ref !== null ? await deps.files.listForSubmission(uow, ref) : [];
  const files = fillCarried(declared, sources);
  if (files === null) throw new RefusedError("NOT_FOUND");
  return files;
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
    await appendResubmitted(uow, { ...source, sourceObjectType: "Report" }, "report", ref, submitted);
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
