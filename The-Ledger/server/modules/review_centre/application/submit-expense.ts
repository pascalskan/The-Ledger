import type { ExecutionContext, UnitOfWork } from "../../../platform";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import { assertDateIncurred, expenseFingerprint, intakeJobState } from "../domain/intake";
import { requiresCeo } from "../domain/requires-ceo";
import type { NewExpense, StoredHeader } from "../domain/repositories";
import { actorWith, ANYONE, command, type Actor, type ReviewDependencies } from "./context";
import { refuseCorrectionUntilM3b } from "./corrections";
import { admitted, keyReused, overLimit, type IntakeResult } from "./intake-common";
import { parseExpense } from "./intake-inputs";
import { readMySubmission, type MySubmissionView } from "./my-items";

// UC4-04: a cost, in the order of §4.5.

type Input = ReturnType<typeof parseExpense>;

export async function submitExpense(
  deps: ReviewDependencies,
  context: ExecutionContext,
  body: unknown,
): Promise<IntakeResult<MySubmissionView>> {
  const actor = actorWith(context, ANYONE);
  const input = parseExpense(body);
  const { submissionId, jobId } = input;
  return command(deps, context, ANYONE, async (uow): Promise<IntakeResult<MySubmissionView>> => {
    const status = await deps.jobs.lockJobForSubmission(uow, jobId);
    if (status === null || !(await deps.jobs.wasEverAssigned(uow, jobId, actor.userId))) {
      throw new RefusedError("NOT_FOUND");
    }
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

    const { now, removedAt } = await admitted(deps, uow, jobId, actor);
    const arrivedLate = intakeJobState("expense", status);
    refuseCorrectionUntilM3b(input);
    if (input.sourceIssueId !== null) {
      const issue = await deps.issues.findIssue(uow, input.sourceIssueId);
      if (issue === null || issue.jobId !== jobId || issue.reportedBy !== actor.userId) {
        throw new RefusedError("ISSUE_NOT_FOUND");
      }
    }
    assertDateIncurred(input.dateIncurred, now);
    const details = await overLimit(deps, uow, actor.userId, jobId, input.files);
    if (details !== null) return { kind: "limited", details };

    const expense: NewExpense = {
      submissionId,
      jobId,
      submitterId: actor.userId,
      requiresCeo: requiresCeo({
        type: "expense",
        amount: input.amount,
        billable: input.billableToClient,
        predecessorRequiredCeo: false,
      }),
      rejectedSubmissionRef: input.rejectedSubmissionRef,
      capturedAt: input.capturedAt,
      offlineQueued: input.offlineQueued,
      deviceId: input.deviceId,
      arrivedLate,
      workOf: null,
      amount: input.amount.amount,
      currency: input.amount.currency,
      category: input.category,
      dateIncurred: input.dateIncurred,
      description: input.description,
      billableToClient: input.billableToClient,
      sourceIssueId: input.sourceIssueId,
      assignmentRemovedAt: removedAt,
      files: input.files,
    };
    const inserted = await deps.expenses.insertExpense(uow, expense);
    if (inserted === "file_id_taken") throw new RefusedError("FILE_ID_IN_USE");
    if (inserted === "id_taken") {
      // Stored by another request since the read above: the replay rule answers (§4.5 step 8).
      const row = await deps.intake.findHeader(uow, submissionId);
      if (row === null) throw new Error("An expense was refused by no uniqueness rule");
      await assertSame(deps, uow, actor, row, input);
      return stored(false);
    }
    await record(deps, uow, expense);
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
  if (row.submitterId !== actor.userId || row.type !== "expense") throw keyReused();
  const content = (await deps.expenses.findExpense(uow, row.submissionId))!;
  const files = await deps.files.listForSubmission(uow, row.submissionId);
  const sent = { ...input, amount: input.amount.amount, currency: input.amount.currency };
  if (expenseFingerprint({ ...content, jobId: row.jobId, rejectedSubmissionRef: row.rejectedSubmissionRef, files }) !== expenseFingerprint(sent)) {
    throw keyReused();
  }
}

/** The entries and the event of a new expense (§7, §8). No description or file reaches either. */
async function record(deps: ReviewDependencies, uow: UnitOfWork, e: NewExpense): Promise<void> {
  const about = { jobId: e.jobId, externalReference: e.jobId };
  const source = { ...about, sourceObjectType: "Expense", sourceObjectId: e.submissionId };
  await uow.audit.append({
    ...source,
    entryType: AUDIT_CATALOGUE.expenseSubmitted.type,
    newValue: {
      amount: e.amount,
      currency: e.currency,
      category: e.category,
      dateIncurred: e.dateIncurred,
      billableToClient: e.billableToClient,
      assignmentRemovedAt: e.assignmentRemovedAt?.toISOString() ?? null,
      arrivedLate: e.arrivedLate,
    },
  });
  await uow.audit.append({
    ...source,
    entryType: AUDIT_CATALOGUE.expensePendingReview.type,
    newValue: { status: "pending_review" },
  });
  await uow.audit.append({
    ...source,
    entryType: AUDIT_CATALOGUE.submissionPendingReview.type,
    newValue: { status: "pending_review", submissionType: "expense", requiresCeo: e.requiresCeo },
  });
  if (e.sourceIssueId !== null) {
    const job = (await deps.jobs.getJobContext(uow, e.jobId))!;
    await uow.audit.append({
      ...about,
      entryType: AUDIT_CATALOGUE.issueExpenseLinked.type,
      sourceObjectType: "Issue",
      sourceObjectId: e.sourceIssueId,
      destinationObjectType: "Expense",
      destinationObjectId: e.submissionId,
      siteId: job.siteId,
    });
  }
  await uow.events.record({
    eventType: EVENT_CATALOGUE.expenseSubmitted.type,
    sourceObjectType: "Expense",
    sourceObjectId: e.submissionId,
    jobId: e.jobId,
    payload: { submissionId: e.submissionId, jobId: e.jobId, submitterId: e.submitterId, requiresCeo: e.requiresCeo },
  });
}
