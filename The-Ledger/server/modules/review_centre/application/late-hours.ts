import type { UnitOfWork } from "../../../platform";
import type { LateAcceptance, ShiftEndedInput } from "../../operational";
import { RefusedError } from "../domain/errors";
import type { ApprovalEffects } from "./approval-effects";
import { createTimesheetApproval, type TimesheetApprovalDependencies } from "./approval";
import { actorWith, CEO_ONLY, type Jobs, type ReviewDependencies } from "./context";
import { flagsAndToken, gatherTimesheet } from "./submission-facts";

// Late hours (§4.7, D-27): hours of a closed or cancelled job, which Operational held until the CEO
// accepted them. Accepting is the approval, made in Operational's own unit: a failure here, the
// effects port's included, rolls back the whole acceptance.

export interface LateHoursDependencies
  extends Pick<ReviewDependencies, "authority" | "reviews" | "reviewFacts" | "workerTime"> {
  readonly jobs: Pick<Jobs, "getJobContexts">;
  readonly pricing: TimesheetApprovalDependencies["pricing"];
  /** Null without a provider of the port: late hours then stay held. */
  readonly effects: ApprovalEffects | null;
}

/** What approves the timesheet once it has been made. */
export type ApproveAccepted = (submissionId: string) => Promise<void>;

export function createLateAcceptance(deps: LateHoursDependencies) {
  /** Asks who may accept and takes the worker's time, before anything is written. */
  return async function admit(
    uow: UnitOfWork,
    shift: ShiftEndedInput,
    late: LateAcceptance,
  ): Promise<ApproveAccepted> {
    const actor = actorWith(uow.context, CEO_ONLY);
    await deps.authority.lockAndConfirm(uow, CEO_ONLY);
    if (late.acceptedBy.toLowerCase() !== actor.userId) throw new Error("Late hours are accepted in the acceptor's unit");
    if (shift.workerId.toLowerCase() === actor.userId) throw new RefusedError("OWN_SUBMISSION");
    const { effects } = deps;
    if (effects === null) throw new RefusedError("APPROVAL_UNAVAILABLE");
    await deps.workerTime.lockWorkerTime(uow, shift.workerId);

    return async (submissionId) => {
      const header = (await deps.reviews.findHeader(uow, submissionId))!;
      const gathered = await gatherTimesheet(deps, uow, header);
      const { flags } = flagsAndToken(header, actor.userId, gathered);
      // Refused hours that nothing replaced are named too: typing them again must not pay them unseen.
      const refused = gathered.flagFacts.timesheet.overlaps
        .filter((other) => other.status === "rejected" || other.status === "withdrawn")
        .map(({ submissionId: id, jobId, startedAt, endedAt }) => ({ submissionId: id!, jobId, startedAt, endedAt }));
      const own = await deps.workerTime.findEnteredByActor(uow, actor.userId, [submissionId]);
      // No open, no token and no billable reduction: what the CEO saw is the held record.
      await createTimesheetApproval({ ...deps, effects })(
        uow,
        { header, approvedBy: actor.userId, at: late.acceptedAt },
        { flags, onlyCeo: false },
        {
          billableSeconds: null,
          reason: undefined,
          confirmedOverlaps: [...new Set(late.confirmedOverlaps.map((id) => id.toLowerCase()))],
        },
        {
          overlaps: refused,
          entry: {
            heldShiftId: late.heldShiftId,
            acceptedAt: late.acceptedAt.toISOString(),
            acceptedOwnEntry: own.length > 0,
          },
        },
      );
    };
  };
}
