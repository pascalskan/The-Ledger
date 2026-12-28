import type { UnitOfWork } from "../../../platform";
import type { ApprovedHere, ReviewRepository } from "../domain/repositories";

/**
 * What Phase 5 asks before it makes a record: that this unit of work approved the submission, by its
 * own user. Anything else is a fault of ours, so a plain error and never a refusal.
 */
export function createReadApprovalForEffects(reviews: Pick<ReviewRepository<UnitOfWork>, "findApprovedHere">) {
  return async function readApprovalForEffects(uow: UnitOfWork, submissionId: string): Promise<ApprovedHere> {
    const { actor } = uow.context;
    const found = actor.kind === "user" ? await reviews.findApprovedHere(uow, submissionId, actor.userId) : null;
    if (found === null) throw new Error("This unit of work has not approved that submission");
    return found;
  };
}
