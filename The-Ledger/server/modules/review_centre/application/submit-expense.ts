import type { ExecutionContext, UnitOfWork } from "../../../platform";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import { assertDateIncurred, expenseFingerprint, intakeJobState } from "../domain/intake";
import { authorOf } from "../domain/re-entry";
import { requiresCeo } from "../domain/requires-ceo";
import type { NewExpense, StoredHeader, SubmissionHeader } from "../domain/repositories";
import { actorWith, ANYONE, command, type Actor, type ReviewDependencies } from "./context";
import { appendResubmitted } from "./correction-entries";
import { assertMayBeEntered, mayReenter } from "./re-entry";
import { carriedFiles, admitted, keyReused, overLimit, type IntakeResult } from "./intake-common";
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
    // Read without a lock: it names the other job to lock, and whose a row is never changes.
    const ref = input.rejectedSubmissionRef;
    const previous = ref === null ? null : await referencedCost(deps, uow, actor, ref);
    // Another's work entered again by a manager (§4.16).
    const workOf = previous === null || authorOf(previous) === actor.userId ? null : authorOf(previous);
    const author = workOf ?? actor.userId;
    const status = await lockJobs(deps, uow, jobId, previous?.jobId ?? jobId);
    if (status === null) throw new RefusedError("NOT_FOUND");
    if (workOf !== null && !(await mayReenter(deps, uow, actor, [previous!.jobId, jobId]))) {
      throw new RefusedError("NOT_FOUND");
    }
    // A direct cost is never corrected or entered again (§4.5a), whoever asks of one they may know
    // of, assigned or not.
    if (previous?.isDirect === true) throw new RefusedError("CORRECTION_NOT_ALLOWED");
    if (!(await deps.jobs.wasEverAssigned(uow, jobId, author))) throw new RefusedError("NOT_FOUND");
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

    // Neither a correction that stays on its job nor a re-entry is first-time: no grace period.
    const firstTime = workOf === null && previous?.jobId !== jobId;
    // The chain's entries are listed oldest first, so the first is its root.
    const chainBegan =
      firstTime && previous !== null ? (await deps.reviews.listChain(uow, ref!))[0]!.submittedAt : null;
    const { now, removedAt } = await admitted(deps, uow, jobId, author, firstTime, chainBegan);
    // A re-entry's row is judged before the job's state (§4.16), a correction's after it.
    const entered = workOf === null ? null : await enterable(deps, uow, ref!);
    const arrivedLate = intakeJobState("expense", status);
    const corrected = entered ?? (ref === null ? null : await correctable(deps, uow, previous, ref));
    if (input.sourceIssueId !== null) {
      const issue = await deps.issues.findIssue(uow, input.sourceIssueId);
      if (issue === null || issue.jobId !== jobId || issue.reportedBy !== author) {
        throw new RefusedError("ISSUE_NOT_FOUND");
      }
    }
    assertDateIncurred(input.dateIncurred, now);
    const files = await carriedFiles(deps, uow, actor.userId, ref, input.files);
    const details = await overLimit(deps, uow, actor.userId, jobId, files);
    if (details !== null) return { kind: "limited", details };

    const expense: NewExpense = {
      submissionId,
      jobId,
      submitterId: actor.userId,
      requiresCeo: requiresCeo({
        type: "expense",
        amount: input.amount,
        billable: input.billableToClient,
        isDirect: false,
        predecessorRequiredCeo: corrected?.requiresCeo ?? false,
      }),
      rejectedSubmissionRef: input.rejectedSubmissionRef,
      capturedAt: input.capturedAt,
      offlineQueued: input.offlineQueued,
      deviceId: input.deviceId,
      arrivedLate,
      workOf,
      isDirect: false,
      directReason: null,
      amount: input.amount.amount,
      currency: input.amount.currency,
      category: input.category,
      dateIncurred: input.dateIncurred,
      description: input.description,
      billableToClient: input.billableToClient,
      sourceIssueId: input.sourceIssueId,
      assignmentRemovedAt: removedAt,
      files,
    };
    const inserted = await deps.expenses.insertExpense(uow, expense);
    if (inserted === "file_id_taken") throw new RefusedError("FILE_ID_IN_USE");
    if (inserted === "id_taken") {
      // Stored by another request since the read above: the replay rule answers (§4.5 step 8).
      const row = await deps.intake.findHeader(uow, submissionId);
      // The id, or the one counting correction of a rejection.
      if (row === null && ref !== null) throw new RefusedError("CORRECTION_EXISTS");
      if (row === null) throw new Error("An expense was refused by no uniqueness rule");
      await assertSame(deps, uow, actor, row, input);
      return stored(false);
    }
    await record(deps, uow, expense, corrected?.jobId ?? null);
    return stored(true);
  });
}

/**
 * The cost the reference names: one whose work is the actor's, or another's that they may be
 * entering again, a CEO any and a PM one of a job they manage. Any other answers as an unknown one,
 * so that the answers tell nothing of it.
 */
async function referencedCost(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  actor: Actor,
  ref: string,
): Promise<SubmissionHeader | null> {
  const header = await deps.reviews.findHeader(uow, ref);
  if (header?.type !== "expense") return null;
  return authorOf(header) === actor.userId || (await mayReenter(deps, uow, actor, [header.jobId])) ? header : null;
}

/** The row being entered again, under its lock, with §4.16's checks of it. */
async function enterable(deps: ReviewDependencies, uow: UnitOfWork, ref: string): Promise<SubmissionHeader> {
  const header = (await deps.reviews.lockHeader(uow, ref))!;
  await assertMayBeEntered(deps, uow, header);
  return header;
}

/** The job of the new row and of the one it corrects, locked in id order (§4.12). The new one's status. */
async function lockJobs(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  jobId: string,
  previousJobId: string,
): Promise<string | null> {
  let status: string | null = null;
  for (const id of [...new Set([jobId, previousJobId])].sort()) {
    const locked = await deps.jobs.lockJobForSubmission(uow, id);
    if (id === jobId) status = locked;
  }
  return status;
}

/** The predecessor under its lock: rejected, and with no correction that counts (§4.5). */
async function correctable(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  previous: SubmissionHeader | null,
  ref: string,
): Promise<SubmissionHeader> {
  if (previous === null) throw new RefusedError("NOT_FOUND");
  const header = (await deps.reviews.lockHeader(uow, ref))!;
  if (header.status !== "rejected") throw new RefusedError("CORRECTION_NOT_ALLOWED");
  if (await deps.intake.hasCorrection(uow, ref)) throw new RefusedError("CORRECTION_EXISTS");
  return header;
}

/** A repeat: the same sender and the same content, or 409 (§4.5). */
async function assertSame(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  actor: Actor,
  row: StoredHeader,
  input: Input,
): Promise<void> {
  if (row.submitterId !== actor.userId || row.type !== "expense" || row.isDirect) throw keyReused();
  const content = (await deps.expenses.findExpense(uow, row.submissionId))!;
  const files = await deps.files.listForSubmission(uow, row.submissionId);
  const sent = { ...input, amount: input.amount.amount, currency: input.amount.currency };
  if (expenseFingerprint({ ...content, jobId: row.jobId, rejectedSubmissionRef: row.rejectedSubmissionRef, files }) !== expenseFingerprint(sent)) {
    throw keyReused();
  }
}

/** The entries and the event of a new expense (§7, §8). No description or file reaches either. */
export async function record(
  deps: ReviewDependencies,
  uow: UnitOfWork,
  e: NewExpense,
  previousJobId: string | null,
): Promise<void> {
  const about = { jobId: e.jobId, externalReference: e.jobId };
  const source = { ...about, sourceObjectType: "Expense", sourceObjectId: e.submissionId };
  const submitted = {
    amount: e.amount,
    currency: e.currency,
    category: e.category,
    dateIncurred: e.dateIncurred,
    billableToClient: e.billableToClient,
    assignmentRemovedAt: e.assignmentRemovedAt?.toISOString() ?? null,
    arrivedLate: e.arrivedLate,
  };
  const ref = e.rejectedSubmissionRef;
  if (ref === null) {
    await uow.audit.append({ ...source, entryType: AUDIT_CATALOGUE.expenseSubmitted.type, newValue: submitted });
  } else {
    const moved: Record<string, string> =
      previousJobId === null || previousJobId === e.jobId ? {} : { previousJobId };
    const entry: Record<string, string> = e.workOf === null ? {} : { workOf: e.workOf };
    await appendResubmitted(uow, { ...source, sourceObjectType: "Expense" }, "expense", ref, {
      ...submitted,
      ...moved,
      ...entry,
    });
  }
  if (e.directReason !== null) {
    await uow.audit.append({
      ...source,
      entryType: AUDIT_CATALOGUE.expenseDirectCostAdded.type,
      newValue: { reason: e.directReason },
    });
  }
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
  const payload = {
    submissionId: e.submissionId,
    jobId: e.jobId,
    submitterId: e.submitterId,
    requiresCeo: e.requiresCeo,
    ...(e.isDirect ? { isDirect: true } : {}),
  };
  await uow.events.record({
    eventType: EVENT_CATALOGUE[ref === null ? "expenseSubmitted" : "expenseResubmitted"].type,
    sourceObjectType: "Expense",
    sourceObjectId: e.submissionId,
    jobId: e.jobId,
    payload: ref === null ? payload : { ...payload, rejectedSubmissionRef: ref, workOf: e.workOf },
  });
}
