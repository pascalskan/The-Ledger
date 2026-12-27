import type { UnitOfWork } from "../../../platform";
import type { Scope } from "../domain/access-policy";
import type { HoldingRecord } from "../domain/assignment-repositories";
import type { DateRange } from "../domain/calendar-date";
import { JOB_AUDIT_TYPES, JOB_EVENT_TYPES } from "../domain/catalogue";
import { checkOverride, findClashes, type ConflictPair } from "../domain/conflicts";
import { RefusedError } from "../domain/errors";
import type { UserId } from "../domain/ids";
import type { JobId } from "../domain/job-ids";
import type { OperationalDependencies } from "./context";
import { entityOf, type JobRefs } from "./job-common";
import { personRefs, type PersonRef } from "./people";

// Scheduling conflicts in the commands (§4.5): a warning that is shown, then overridden by name.

export interface ClashView {
  readonly workerId: string;
  readonly jobId: string;
  readonly title: string;
  readonly siteName: string;
  readonly scheduledDate: string;
  readonly scheduledEndDate: string | null;
  readonly assignedPm: PersonRef;
}

const order = (a: HoldingRecord, b: HoldingRecord) =>
  a.workerId === b.workerId ? a.jobId.localeCompare(b.jobId) : a.workerId.localeCompare(b.workerId);

/** In a fixed order, with the PM of each named: `person` must know them. */
export const clashViews = (
  clashes: readonly HoldingRecord[],
  person: (userId: string) => PersonRef,
): ClashView[] =>
  [...clashes].sort(order).map((held) => ({
    workerId: held.workerId,
    jobId: held.jobId,
    title: held.title,
    siteName: held.siteName,
    scheduledDate: held.dates.start,
    scheduledEndDate: held.dates.end,
    assignedPm: person(held.assignedPmId),
  }));

/**
 * The present clashes of these workers with a job on these dates, all of them named by the user, or
 * `409 SCHEDULING_CONFLICT` with every one. The caller holds the workers' locks, so this statement
 * sees what any command before it committed.
 */
export async function overriddenClashes(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  scope: Scope,
  target: { readonly jobId: JobId; readonly dates: DateRange },
  workerIds: readonly UserId[],
  named: readonly ConflictPair[],
): Promise<readonly HoldingRecord[]> {
  if (workerIds.length === 0) return [];
  const holdings = await deps.assignments.listHoldings(uow, scope, workerIds, target.dates);
  const { allowed, clashes } = checkOverride(findClashes(target, holdings), named);
  if (!allowed) {
    const person = await personRefs(deps.users, uow, clashes.map((held) => held.assignedPmId));
    throw new RefusedError("SCHEDULING_CONFLICT", { clashes: clashViews(clashes, person) });
  }
  return clashes;
}

/** One audit entry and one pair of events for each clashing worker (§7, §8). */
export async function recordOverride(
  uow: UnitOfWork,
  job: JobRefs,
  clashes: readonly HoldingRecord[],
): Promise<void> {
  const byWorker = new Map<string, string[]>();
  for (const { workerId, jobId } of [...clashes].sort(order)) {
    byWorker.set(workerId, [...(byWorker.get(workerId) ?? []), jobId]);
  }
  const about = entityOf(job);
  for (const [workerId, conflictingJobIds] of byWorker) {
    await uow.audit.append({
      ...about,
      entryType: JOB_AUDIT_TYPES.schedulingConflictOverride,
      newValue: { workerId, conflictingJobIds },
    });
    for (const eventType of [
      JOB_EVENT_TYPES.schedulingConflictDetected,
      JOB_EVENT_TYPES.schedulingConflictOverridden,
    ]) {
      await uow.events.record({
        eventType,
        sourceObjectType: about.sourceObjectType,
        sourceObjectId: about.sourceObjectId,
        jobId: about.jobId,
        payload: { jobId: job.jobId, workerId, conflictingJobIds },
      });
    }
  }
}
