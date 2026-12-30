import type { ExecutionContext, UnitOfWork } from "../../../platform";
import { directCostCountsAtOnce, directCostRoles, mayAddDirectCost } from "../domain/access-policy";
import { RefusedError } from "../domain/errors";
import { assertDateIncurred, expenseFingerprint, intakeJobState } from "../domain/intake";
import { requiresCeo } from "../domain/requires-ceo";
import type { NewExpense, StoredHeader, SubmissionHeader } from "../domain/repositories";
import { needsReceipt } from "../domain/review-flags";
import { createExpenseApproval } from "./approval";
import type { ApprovalEffects } from "./approval-effects";
import { actorWith, command, type ReviewDependencies } from "./context";
import { keyReused, overLimit, type IntakeResult } from "./intake-common";
import { parseDirectCost } from "./intake-inputs";
import type { ReviewActor } from "./review-context";
import type { ReviewReads, SubmissionDetail } from "./review-reads";
import { flagsAndToken, gatherExpense } from "./submission-facts";
import { record } from "./submit-expense";

// UC4-18 (§4.5a, D-48): a cost a manager adds to a job without a worker. Who may do what with one is
// asked of `domain/access-policy.ts` and nowhere else (D-43).

// For the route's role list: `api/` asks the application, never the domain.
export { directCostRoles };

type Input = ReturnType<typeof parseDirectCost>;

/** The whole detail, to its sender; a sender whose scope has left the job is given no token. */
export type DirectCostView = Omit<Extract<SubmissionDetail, { readonly openRequired: false }>, "reviewToken"> & {
  readonly reviewToken: string | null;
};

export interface DirectCostDependencies extends ReviewDependencies {
  readonly reads: Pick<ReviewReads, "detailOf">;
  /** Null without a provider of the port: nothing can then count at once. */
  readonly effects: ApprovalEffects | null;
}

/** The sender's own exact repeat: a direct cost of theirs with this very content (step 3). */
async function isRepeat(
  deps: DirectCostDependencies,
  uow: UnitOfWork,
  actor: ReviewActor,
  known: StoredHeader,
  input: Input,
): Promise<boolean> {
  if (known.submitterId !== actor.userId || known.type !== "expense" || !known.isDirect) return false;
  const content = (await deps.expenses.findExpense(uow, known.submissionId))!;
  const files = await deps.files.listForSubmission(uow, known.submissionId);
  const stored = { ...content, jobId: known.jobId, rejectedSubmissionRef: known.rejectedSubmissionRef, files };
  const sent = {
    ...input,
    amount: input.amount.amount,
    currency: input.amount.currency,
    rejectedSubmissionRef: null,
    sourceIssueId: null,
  };
  return content.directReason === input.reason && expenseFingerprint(stored) === expenseFingerprint(sent);
}

/** The row as it stands. Out of scope, nothing that speaks of other people or their items (§6.3). */
async function answer(
  deps: DirectCostDependencies,
  uow: UnitOfWork,
  actor: ReviewActor,
  header: SubmissionHeader,
  inScope: boolean,
): Promise<DirectCostView> {
  const detail = await deps.reads.detailOf(uow, actor, header, { whole: true });
  // Whole was asked for, so this is never the summary alone.
  if (detail.openRequired) throw new Error("A direct cost's sender was given its summary alone");
  if (inScope) return detail;
  const { submissionId, status, submittedAt } = header;
  return {
    ...detail,
    flags: [],
    corrections: [],
    correctionCount: 0,
    chain: [{ submissionId, status, submittedAt, correctionCount: 0 }],
    chainHasHidden: false,
    canDecide: false,
    canApprove: false,
    openedBy: null,
    decidedBy: null,
    decidedAt: null,
    reviewToken: null,
    ...{ receiptOverrideReason: null },
  };
}

export function createDirectCosts(deps: DirectCostDependencies) {
  /** Steps 3 to 5, of an id that is known: the repeat's answer, or the refusal. */
  async function repeated(
    uow: UnitOfWork,
    actor: ReviewActor,
    known: StoredHeader | null,
    input: Input,
    inScope: boolean,
  ): Promise<IntakeResult<DirectCostView> | null> {
    if (known !== null && (await isRepeat(deps, uow, actor, known, input))) {
      const header = (await deps.reviews.findHeader(uow, input.submissionId))!;
      return { kind: "stored", created: false, view: await answer(deps, uow, actor, header, inScope) };
    }
    if (!inScope) throw new RefusedError("NOT_FOUND");
    if (known !== null) throw keyReused();
    return null;
  }

  /** The CEO's own with no receipt: adding it is approving it, in this unit and by the one function. */
  async function approveAtOnce(
    uow: UnitOfWork,
    effects: ApprovalEffects,
    actor: ReviewActor,
    input: Input,
  ): Promise<void> {
    const header = (await deps.reviews.lockHeader(uow, input.submissionId))!;
    const gathered = await gatherExpense(deps, uow, header);
    const { flags } = flagsAndToken(header, actor.userId, gathered);
    await createExpenseApproval({ ...deps, effects })(
      uow,
      { header, approvedBy: actor.userId, at: null },
      { flags, onlyCeo: false },
      gathered,
      // The reason it was added stands for the missing receipt.
      needsReceipt(input.amount.amount) ? input.reason : null,
    );
  }

  return Object.freeze({
    add(context: ExecutionContext, body: unknown): Promise<IntakeResult<DirectCostView>> {
      const roles = directCostRoles();
      const { userId, role } = actorWith(context, roles);
      const actor: ReviewActor = { kind: "user", causationId: null, userId, role: role as ReviewActor["role"] };
      const input = parseDirectCost(body);
      const { submissionId, jobId } = input;
      return command(deps, context, roles, async (uow): Promise<IntakeResult<DirectCostView>> => {
        const jobStatus = await deps.jobs.lockJobForSubmission(uow, jobId);
        if (jobStatus === null) throw new RefusedError("NOT_FOUND");
        const job = (await deps.jobs.getJobContext(uow, jobId))!;
        const inScope = mayAddDirectCost(actor, job.assignedPmId);
        const again = await repeated(uow, actor, await deps.intake.findHeader(uow, submissionId), input, inScope);
        if (again !== null) return again;

        const arrivedLate = intakeJobState("expense", jobStatus);
        assertDateIncurred(input.dateIncurred, await deps.intake.now(uow));
        const atOnce = directCostCountsAtOnce(actor, input.files.length > 0);
        // Before the limits, so that nothing at all is written.
        if (atOnce && deps.effects === null) throw new RefusedError("APPROVAL_UNAVAILABLE");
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
            isDirect: true,
            predecessorRequiredCeo: false,
          }),
          rejectedSubmissionRef: null,
          capturedAt: input.capturedAt,
          offlineQueued: false,
          deviceId: null,
          arrivedLate,
          workOf: null,
          isDirect: true,
          directReason: input.reason,
          amount: input.amount.amount,
          currency: input.amount.currency,
          category: input.category,
          dateIncurred: input.dateIncurred,
          description: input.description,
          billableToClient: input.billableToClient,
          sourceIssueId: null,
          assignmentRemovedAt: null,
          files: input.files,
        };
        const inserted = await deps.expenses.insertExpense(uow, expense);
        if (inserted === "file_id_taken") throw new RefusedError("FILE_ID_IN_USE");
        if (inserted === "id_taken") {
          // Stored by another request since the read above: steps 3 to 5 answer.
          const other = await repeated(uow, actor, await deps.intake.findHeader(uow, submissionId), input, inScope);
          if (other !== null) return other;
          throw new Error("A direct cost was refused by no uniqueness rule");
        }
        await record(deps, uow, expense, null);
        if (atOnce) await approveAtOnce(uow, deps.effects!, actor, input);
        const header = (await deps.reviews.findHeader(uow, submissionId))!;
        return { kind: "stored", created: true, view: await answer(deps, uow, actor, header, true) };
      });
    },
  });
}

export type DirectCosts = ReturnType<typeof createDirectCosts>;
