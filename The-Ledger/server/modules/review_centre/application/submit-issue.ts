import type { ExecutionContext, UnitOfWork } from "../../../platform";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import { intakeJobState, issueFingerprint } from "../domain/intake";
import type { NewIssue, StoredIssue } from "../domain/repositories";
import { actorWith, ANYONE, command, type Actor, type ReviewDependencies } from "./context";
import { admitted, keyReused, overLimit, type IntakeResult } from "./intake-common";
import { parseIssue } from "./intake-inputs";
import { readMyIssue, type MyIssueView } from "./my-items";

// UC4-05: a problem, in the order of §4.5. Its site is the job's.

type Input = ReturnType<typeof parseIssue>;

export async function submitIssue(
  deps: ReviewDependencies,
  context: ExecutionContext,
  body: unknown,
): Promise<IntakeResult<MyIssueView>> {
  const actor = actorWith(context, ANYONE);
  const input = parseIssue(body);
  const { issueId, jobId } = input;
  return command(deps, context, ANYONE, async (uow): Promise<IntakeResult<MyIssueView>> => {
    // The job's lock, and the status it answers: else a problem could be stored on a job being cancelled.
    const status = await deps.jobs.lockJobForSubmission(uow, jobId);
    if (status === null || !(await deps.jobs.wasEverAssigned(uow, jobId, actor.userId))) {
      throw new RefusedError("NOT_FOUND");
    }
    const stored = async (created: boolean): Promise<IntakeResult<MyIssueView>> => ({
      kind: "stored",
      created,
      view: await readMyIssue(deps, uow, actor.userId, issueId),
    });
    const known = await deps.issues.findIssue(uow, issueId);
    if (known !== null) {
      await assertSame(deps, uow, actor, known, input);
      return stored(false);
    }

    const { removedAt } = await admitted(deps, uow, jobId, actor);
    intakeJobState("issue", status);
    // A problem corrects nothing, so it has no row to carry a file from: for good, not until M3b.
    if (input.files.some((file) => file.copiedFromFileId !== null)) throw new RefusedError("NOT_FOUND");
    const details = await overLimit(deps, uow, actor.userId, jobId, input.files);
    if (details !== null) return { kind: "limited", details };

    const job = (await deps.jobs.getJobContext(uow, jobId))!;
    const issue: NewIssue = {
      issueId,
      jobId,
      siteId: job.siteId,
      reportedBy: actor.userId,
      issueType: input.issueType,
      severity: input.severity,
      title: input.title,
      description: input.description,
      costRequest: input.costRequest,
      capturedAt: input.capturedAt,
      offlineQueued: input.offlineQueued,
      deviceId: input.deviceId,
      assignmentRemovedAt: removedAt,
      files: input.files,
    };
    const inserted = await deps.issues.insertIssue(uow, issue);
    if (inserted === "file_id_taken") throw new RefusedError("FILE_ID_IN_USE");
    if (inserted === "id_taken") {
      const row = await deps.issues.findIssue(uow, issueId);
      if (row === null) throw new Error("A problem was refused by no uniqueness rule");
      await assertSame(deps, uow, actor, row, input);
      return stored(false);
    }
    await record(uow, issue);
    return stored(true);
  });
}

async function assertSame(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  actor: Actor,
  row: StoredIssue,
  input: Input,
): Promise<void> {
  if (row.reportedBy !== actor.userId) throw keyReused();
  const files = await deps.files.listForIssue(uow, row.issueId);
  if (issueFingerprint({ ...row, files }) !== issueFingerprint(input)) throw keyReused();
}

/** The entry and the event of a new problem (§7, §8). No title, description or file reaches either. */
async function record(uow: UnitOfWork, i: NewIssue): Promise<void> {
  await uow.audit.append({
    sourceObjectType: "Issue",
    sourceObjectId: i.issueId,
    jobId: i.jobId,
    externalReference: i.jobId,
    siteId: i.siteId,
    entryType: AUDIT_CATALOGUE.issueSubmitted.type,
    newValue: {
      status: "open",
      issueType: i.issueType,
      severity: i.severity,
      costRequest: i.costRequest,
      assignmentRemovedAt: i.assignmentRemovedAt?.toISOString() ?? null,
    },
  });
  await uow.events.record({
    eventType: EVENT_CATALOGUE.issueSubmitted.type,
    sourceObjectType: "Issue",
    sourceObjectId: i.issueId,
    jobId: i.jobId,
    payload: {
      issueId: i.issueId,
      jobId: i.jobId,
      siteId: i.siteId,
      reporterId: i.reportedBy,
      issueType: i.issueType,
      severity: i.severity,
      costRequest: i.costRequest,
    },
  });
}
