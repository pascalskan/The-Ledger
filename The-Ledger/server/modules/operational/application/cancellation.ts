import type { UnitOfWork } from "../../../platform";
import { AUDIT_TYPES, EVENT_TYPES } from "../domain/catalogue";
import { planCancellation, type CancellationReason } from "../domain/job";
import type { JobViewRecord } from "../domain/job-records";
import { appendAcknowledgedEntry } from "./acknowledged-entry";
import type { Actor, OperationalDependencies } from "./context";
import { entityOf } from "./job-common";
import { shiftInProgress } from "./open-shifts";

export interface Cancellation {
  readonly reason: CancellationReason | null;
  /** In lower case. */
  readonly acknowledgedLosses: readonly string[];
  /** The cancellation request being approved. */
  readonly requestId?: string;
}

/**
 * UC3-23 on a job this unit has locked `NKU` and may change; also what approving a cancellation
 * request runs (§4.13). False when the job is cancelled already.
 */
export async function cancelLockedJob(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  actor: Actor,
  job: JobViewRecord,
  { reason, acknowledgedLosses, requestId }: Cancellation,
): Promise<boolean> {
  const facts = {
    shiftInProgress: await shiftInProgress(deps.shifts, uow, actor.scope, job.jobId),
    reasonGiven: reason !== null,
    pending: { timesheet: 0, report: 0, expense: 0 },
    unacknowledgedIssues: [],
    losses: [],
    acknowledgedLosses,
  };
  // What the job itself refuses comes before the Review Centre is asked.
  if (!planCancellation(actor.role, job.status, facts).changed) return false;
  const pending = await deps.pendingSubmissions.countForJob(uow, job.jobId);
  const unacknowledgedIssues = await deps.pendingSubmissions.unacknowledgedSeriousIssues(uow, job.jobId);
  const losses = await deps.pendingSubmissions.lossesForJob(uow, job.jobId);
  planCancellation(actor.role, job.status, { ...facts, pending, unacknowledgedIssues, losses });

  await deps.jobs.setJobStatus(uow, actor.scope, job.jobId, {
    status: "cancelled",
    cancelledBy: actor.userId,
    reason,
  });
  const about = entityOf(job);
  await appendAcknowledgedEntry(
    uow,
    job,
    {
      entryType: AUDIT_TYPES.jobCancelled,
      previousValue: { status: job.status },
      newValue: {
        status: "cancelled",
        // The one free text an entry may hold (§8.1).
        ...(job.status === "active" ? { reason: reason!.value } : {}),
      },
      ...(requestId === undefined ? {} : { metadata: { cancellationRequestId: requestId } }),
    },
    // Every present loss was named: an id that is none is not recorded.
    losses.map((loss) => loss.submissionId),
  );
  await uow.events.record({
    eventType: EVENT_TYPES.jobCancelled,
    sourceObjectType: about.sourceObjectType,
    sourceObjectId: job.jobId,
    jobId: job.jobId,
    payload: { jobId: job.jobId, previousStatus: job.status },
  });
  return true;
}
