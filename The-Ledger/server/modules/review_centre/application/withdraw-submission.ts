import type { ExecutionContext } from "../../../platform";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";
import { RefusedError } from "../domain/errors";
import { planSubmissionChange } from "../domain/submission";
import { actorWith, ANYONE, command, type ReviewDependencies } from "./context";
import { knownId, readMySubmission, type MySubmissionView } from "./my-items";
import { lockSubmission, sourceOf } from "./submission-lock";

/** UC4-06: one's own, before a review starts. Answered as the sender reads it (§6.3). */
export async function withdrawSubmission(
  deps: ReviewDependencies,
  context: ExecutionContext,
  id: unknown,
): Promise<MySubmissionView> {
  const actor = actorWith(context, ANYONE);
  const submissionId = knownId("submissionId", id);
  return command(deps, context, ANYONE, async (uow) => {
    const { header } = await lockSubmission(deps, uow, submissionId);
    if (header.submitterId !== actor.userId) throw new RefusedError("NOT_FOUND");
    if (planSubmissionChange("withdraw", header).kind === "already") {
      return readMySubmission(deps, uow, actor.userId, submissionId);
    }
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
      payload: {
        submissionId,
        jobId: header.jobId,
        submitterId: header.submitterId,
        ...(header.isDirect ? { isDirect: true } : {}),
      },
    });
    return readMySubmission(deps, uow, actor.userId, submissionId);
  });
}
