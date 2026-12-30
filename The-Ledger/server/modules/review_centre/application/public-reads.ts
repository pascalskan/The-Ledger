import type { UnitOfWork } from "../../../platform";
import type { WorkerTimeRepository } from "../domain/repositories";
import { reviewerOf } from "./review-context";

// The module's public functions for Phase 5 (§4.7): the worker's time, with the one lock key and the
// one definition of an overlap that approval uses. Each is for a CEO or a PM in person. None carries money.

export interface PublicReadDependencies {
  readonly workerTime: WorkerTimeRepository<UnitOfWork>;
}

export function createPublicReads(deps: PublicReadDependencies) {
  const manager = (uow: UnitOfWork) => reviewerOf(uow.context);
  return Object.freeze({
    /** Held to the end of the unit. After the job's lock and before any submission's or record's. */
    async lockWorkerTime(uow: UnitOfWork, workerId: string) {
      manager(uow);
      await deps.workerTime.lockWorkerTime(uow, workerId);
    },

    /** Of that timesheet's worker, on any job, by start. Throws for what is no timesheet. */
    async findApprovedOverlaps(uow: UnitOfWork, submissionId: string) {
      manager(uow);
      return deps.workerTime.findApprovedOverlaps(uow, submissionId);
    },

    /** Those of the timesheets whose hours the unit's user typed or closed. Throws for an unknown one. */
    async findEnteredByActor(uow: UnitOfWork, submissionIds: readonly string[]) {
      return deps.workerTime.findEnteredByActor(uow, manager(uow).userId, submissionIds);
    },
  });
}
