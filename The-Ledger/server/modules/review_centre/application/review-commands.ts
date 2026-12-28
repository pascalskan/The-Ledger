import type { ExecutionContext, UnitOfWork } from "../../../platform";
import { assertApproverAuthority, isOnlyCeoException, type SubmissionToDecide } from "../domain/approval-policy";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import type { SubmissionType } from "../domain/codes";
import { RefusedError } from "../domain/errors";
import { RejectionReason } from "../domain/reason";
import type { SubmissionHeader } from "../domain/repositories";
import { command, MANAGERS, type ReviewDependencies } from "./context";
import { reviewerOf, rowsToDecide, type ReviewActor } from "./review-context";
import type { ReviewReads, SubmissionDetail } from "./review-reads";
import { lockSubmission, sourceOf } from "./submission-lock";

// UC4-07 and 09: open and reject. The acting user is confirmed, then the job is locked
// `FOR SHARE` and the submission `FOR NO KEY UPDATE`, and the rules read what those locks hold
// (§4.12).

/** No price is among them: open and reject answer with the reader's detail. */
export interface ReviewCommandDependencies extends ReviewDependencies {
  readonly reads: Pick<ReviewReads, "detailOf" | "inScope">;
}

export function createReviewCommands(deps: ReviewCommandDependencies) {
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
        const { header } = await lockSubmission(deps, uow, submissionId);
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
        const { header, jobStatus } = await lockSubmission(deps, uow, submissionId);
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
  });
}

export type ReviewCommands = ReturnType<typeof createReviewCommands>;
