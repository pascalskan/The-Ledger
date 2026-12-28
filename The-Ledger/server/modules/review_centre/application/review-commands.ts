import type { ExecutionContext, UnitOfWork } from "../../../platform";
import type { lockJobForSubmission } from "../../operational";
import { assertApproverAuthority, isOnlyCeoException, type SubmissionToDecide } from "../domain/approval-policy";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import type { SubmissionType } from "../domain/codes";
import { RefusedError } from "../domain/errors";
import { RejectionReason } from "../domain/reason";
import type { SubmissionHeader } from "../domain/repositories";
import { planSubmissionChange } from "../domain/submission";
import { actorWith, ANYONE, command, MANAGERS, type ReviewDependencies } from "./context";
import { reviewerOf, rowsToDecide, type ReviewActor } from "./review-context";
import type { ReviewReads, SubmissionDetail } from "./review-reads";

// UC4-06, 07 and 09: withdraw, open and reject. The acting user is confirmed, then the job is locked
// `FOR SHARE` and the submission `FOR NO KEY UPDATE`, and the rules read what those locks hold
// (§4.12).

/** No price is among them: open and reject answer with the reader's detail. */
export interface ReviewCommandDependencies extends ReviewDependencies {
  readonly lockJobForSubmission: typeof lockJobForSubmission;
  readonly reads: Pick<ReviewReads, "detailOf" | "inScope">;
}

const OBJECT: Readonly<Record<SubmissionType, "Timesheet" | "Report" | "Expense">> = {
  timesheet: "Timesheet",
  report: "Report",
  expense: "Expense",
};

const sourceOf = (header: SubmissionHeader) => ({
  sourceObjectType: OBJECT[header.type],
  sourceObjectId: header.submissionId,
  jobId: header.jobId,
  externalReference: header.jobId,
});

export function createReviewCommands(deps: ReviewCommandDependencies) {
  /** The submission under its locks, with the status of its job as the lock holds it; or 404. */
  async function lock(uow: UnitOfWork, submissionId: string) {
    const found = await deps.reviews.findHeader(uow, submissionId);
    if (found === null) throw new RefusedError("NOT_FOUND");
    const jobStatus = await deps.lockJobForSubmission(uow, found.jobId);
    const header = await deps.reviews.lockHeader(uow, submissionId);
    if (header === null || jobStatus === null) throw new RefusedError("NOT_FOUND");
    return { header, jobStatus };
  }

  /** The row in the actor's scope as the rules of §4.3 take it. */
  async function ruled(
    uow: UnitOfWork,
    actor: ReviewActor,
    type: SubmissionType,
    header: SubmissionHeader,
  ): Promise<SubmissionToDecide> {
    const job = await deps.reads.inScope(uow, actor, header, type);
    const [row] = await rowsToDecide(deps.users, uow, actor, [{ header, managerId: job.assignedPmId }]);
    return row!;
  }

  /** The answer of open and reject: the detail of the row as it now is. */
  async function answer(uow: UnitOfWork, actor: ReviewActor, submissionId: string): Promise<SubmissionDetail> {
    return deps.reads.detailOf(uow, actor, (await deps.reviews.findHeader(uow, submissionId))!);
  }

  return Object.freeze({
    /** UC4-07. A row opened or decided already is answered as it is. */
    open(context: ExecutionContext, type: SubmissionType, submissionId: string): Promise<SubmissionDetail> {
      const actor = reviewerOf(context);
      return command(deps, context, MANAGERS, async (uow) => {
        const { header } = await lock(uow, submissionId);
        if (assertApproverAuthority("open", actor, await ruled(uow, actor, type, header)) === "proceed") {
          await deps.reviews.markOpened(uow, submissionId, actor.userId);
        }
        return answer(uow, actor, submissionId);
      });
    },

    /** UC4-09. A rejected row is answered as it is: the stored reason stands. */
    reject(
      context: ExecutionContext,
      type: SubmissionType,
      submissionId: string,
      rawReason: unknown,
    ): Promise<SubmissionDetail> {
      const actor = reviewerOf(context);
      const reason = new RejectionReason(rawReason).value;
      return command(deps, context, MANAGERS, async (uow) => {
        const { header, jobStatus } = await lock(uow, submissionId);
        const row = await ruled(uow, actor, type, header);
        if (assertApproverAuthority("reject", actor, row) === "already") return answer(uow, actor, submissionId);
        if ((jobStatus === "closed" || jobStatus === "cancelled") && !header.arrivedLate) {
          throw new RefusedError("JOB_NOT_OPEN");
        }
        const onlyCeo = isOnlyCeoException(actor, row);
        await deps.reviews.markRejected(uow, submissionId, actor.userId, reason);
        const source = sourceOf(header);
        const own = AUDIT_CATALOGUE[`${header.type}Rejected`];
        for (const entry of [own, AUDIT_CATALOGUE.submissionRejected]) {
          await uow.audit.append({
            ...source,
            entryType: entry.type,
            previousValue: { status: "pending_review" },
            newValue: { status: "rejected", reason, ...(onlyCeo ? { onlyCeo: true } : {}) },
          });
        }
        await uow.events.record({
          eventType: EVENT_CATALOGUE[`${header.type}Rejected`].type,
          sourceObjectType: source.sourceObjectType,
          sourceObjectId: submissionId,
          jobId: header.jobId,
          payload: {
            submissionId,
            jobId: header.jobId,
            submitterId: header.submitterId,
            requiresCeo: header.requiresCeo,
            rejectedBy: actor.userId,
          },
        });
        return answer(uow, actor, submissionId);
      });
    },

    /** UC4-06: one's own, before a review starts. */
    withdraw(context: ExecutionContext, submissionId: string): Promise<SubmissionHeader> {
      const actor = actorWith(context, ANYONE);
      return command(deps, context, ANYONE, async (uow) => {
        const { header } = await lock(uow, submissionId);
        if (header.submitterId !== actor.userId) throw new RefusedError("NOT_FOUND");
        if (planSubmissionChange("withdraw", header).kind === "already") return header;
        await deps.reviews.markWithdrawn(uow, submissionId);
        const source = sourceOf(header);
        await uow.audit.append({
          ...source,
          entryType: AUDIT_CATALOGUE.submissionWithdrawn.type,
          previousValue: { status: "pending_review" },
          newValue: { status: "withdrawn" },
        });
        await uow.events.record({
          eventType: EVENT_CATALOGUE[`${header.type}Withdrawn`].type,
          sourceObjectType: source.sourceObjectType,
          sourceObjectId: submissionId,
          jobId: header.jobId,
          payload: { submissionId, jobId: header.jobId, submitterId: header.submitterId },
        });
        return (await deps.reviews.findHeader(uow, submissionId))!;
      });
    },
  });
}

export type ReviewCommands = ReturnType<typeof createReviewCommands>;
