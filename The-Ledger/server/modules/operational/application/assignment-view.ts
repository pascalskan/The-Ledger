import type { UnitOfWork } from "../../../platform";
import type { AssignmentRecord } from "../domain/assignment";
import type { UserId } from "../domain/ids";
import type { JobId } from "../domain/job-ids";
import { BASE_RATE_WORKERS_MAX, type RateRepository } from "../domain/rate-repository";
import { latestSpecialRate, type SpecialRate } from "../domain/special-rate";
import type { Actor, OperationalDependencies } from "./context";
import { personRefs, type PersonRef } from "./people";

// The `Assignment` view (§6.3), one of the files that may name the pay rates (§4.4). A CEO's view
// carries the special rate of the job and worker; a PM's path reads no rate and its view has no key
// for one.

export interface AssignmentView {
  readonly assignmentId: string;
  readonly jobId: string;
  readonly worker: PersonRef;
  readonly assignedAt: Date;
  readonly removedAt: Date | null;
  /** The end of the grace period; null while the assignment is current (D-34). */
  readonly itemsUntil: Date | null;
  /** A CEO's only, both of them. Null when the job and worker have no special rate. */
  readonly overrideRate?: string | null;
  readonly rateCurrency?: string | null;
}

async function specialRates(
  rates: RateRepository<UnitOfWork>,
  uow: UnitOfWork,
  jobId: JobId,
  workerIds: readonly UserId[],
): Promise<(workerId: string) => SpecialRate | null> {
  const byWorker = new Map<string, SpecialRate[]>();
  const ids = [...new Set(workerIds)];
  for (let start = 0; start < ids.length; start += BASE_RATE_WORKERS_MAX) {
    const block = ids.slice(start, start + BASE_RATE_WORKERS_MAX);
    for (const row of await rates.listSpecialRates(uow, jobId, block)) {
      const rows = byWorker.get(row.workerId);
      if (rows === undefined) byWorker.set(row.workerId, [row]);
      else rows.push(row);
    }
  }
  return (workerId) => latestSpecialRate(byWorker.get(workerId) ?? []);
}

/** For at most one page of assignments of one job. */
export function createAssignmentViews(deps: OperationalDependencies, rates: RateRepository<UnitOfWork>) {
  return async (
    uow: UnitOfWork,
    actor: Actor,
    jobId: JobId,
    assignments: readonly AssignmentRecord[],
  ): Promise<AssignmentView[]> => {
    const workerIds = assignments.map((assignment) => assignment.workerId);
    const person = await personRefs(deps.users, uow, workerIds);
    const special = actor.role === "ceo" ? await specialRates(rates, uow, jobId, workerIds) : null;
    return assignments.map((assignment) => {
      const view = {
        assignmentId: assignment.assignmentId,
        jobId: assignment.jobId,
        worker: person(assignment.workerId),
        assignedAt: assignment.assignedAt,
        removedAt: assignment.removedAt,
        itemsUntil: assignment.itemsUntil,
      };
      if (special === null) return view;
      const row = special(assignment.workerId);
      const rate = row?.rate ?? null;
      return { ...view, overrideRate: rate?.value ?? null, rateCurrency: rate === null ? null : row!.currency };
    });
  };
}

export type AssignmentViews = ReturnType<typeof createAssignmentViews>;
